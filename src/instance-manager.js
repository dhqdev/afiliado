import NodeCache from '@cacheable/node-cache'
import makeWASocket, {
  Browsers,
  DisconnectReason,
  fetchLatestBaileysVersion,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  proto
} from 'baileys'
import QRCode from 'qrcode'
import { clearAuthState, usePostgresAuthState } from './auth-state.js'
import { config } from './config.js'
import { query } from './db.js'
import { baileysLogger, logger } from './logger.js'
import { fromPlain, messageText, messageType, toDate, toPlain } from './utils.js'
import { dispatchWebhook } from './webhook.js'

// guarda contadores de retry fora do socket, para não entrar em loop de reenvio entre reconexões
const msgRetryCounterCache = new NodeCache()
const groupCache = new NodeCache({ stdTTL: 5 * 60, useClones: false })

let waVersion = null
let waVersionAt = 0
async function getWaVersion() {
  // versão do WhatsApp Web que o socket anuncia; renovada a cada 6h
  if (waVersion && Date.now() - waVersionAt < 6 * 3600_000) return waVersion
  try {
    const { version } = await fetchLatestBaileysVersion()
    waVersion = version
    waVersionAt = Date.now()
  } catch (err) {
    logger.warn({ err: err.message }, 'não consegui buscar a versão mais nova do WA Web; usando a padrão do Baileys')
  }
  return waVersion
}

/**
 * Uma conexão WhatsApp (um número). O ciclo de vida é:
 * close -> connecting -> qr (aguardando leitura) -> open
 * e, se o celular desconectar o aparelho, logged_out (credenciais apagadas).
 */
class Instance {
  constructor(manager, row) {
    this.manager = manager
    this.name = row.name
    this.webhookUrl = row.webhook_url || null
    this.webhookEvents = row.webhook_events || null
    this.status = row.status === 'open' ? 'close' : row.status || 'close'
    this.phone = row.phone || null
    this.profileName = row.profile_name || null
    this.createdAt = row.created_at
    this.sock = null
    this.qr = null
    this.pairingCode = null
    this.qrAttempts = 0
    this.reconnectAttempts = 0
    this.reconnectTimer = null
    this.lastError = null
    this.opening = null
  }

  toJSON() {
    return {
      name: this.name,
      status: this.status,
      phone: this.phone,
      profileName: this.profileName,
      webhookUrl: this.webhookUrl,
      webhookEvents: this.webhookEvents,
      hasQr: !!this.qr,
      pairingCode: this.pairingCode,
      lastError: this.lastError,
      createdAt: this.createdAt
    }
  }

  async setStatus(status, extra = {}) {
    this.status = status
    await query('UPDATE instances SET status = $2, phone = $3, profile_name = $4, updated_at = now() WHERE name = $1', [
      this.name,
      status,
      this.phone,
      this.profileName
    ]).catch(err => logger.error({ err, instance: this.name }, 'falha ao salvar status'))
    dispatchWebhook(this, 'connection.update', { status, phone: this.phone, ...extra })
  }

  async qrImage() {
    return this.qr ? QRCode.toDataURL(this.qr, { margin: 1, width: 320 }) : null
  }

  /** Abre (ou reabre) o socket. pairingPhone: pede código de pareamento em vez de QR. */
  async connect(opts = {}) {
    // evita abrir dois sockets se "Conectar" for chamado duas vezes ao mesmo tempo
    if (this.opening) return this.opening
    this.opening = this.openSocket(opts).finally(() => {
      this.opening = null
    })
    return this.opening
  }

  async openSocket({ pairingPhone } = {}) {
    clearTimeout(this.reconnectTimer)
    if (this.sock) {
      if (pairingPhone && this.status === 'qr' && !this.sock.authState.creds.registered) {
        this.pairingCode = await this.sock.requestPairingCode(pairingPhone.replace(/\D/g, ''))
      }
      return
    }

    this.qr = null
    this.pairingCode = null
    this.qrAttempts = 0
    this.lastError = null
    await this.setStatus('connecting')

    const { state, saveCreds } = await usePostgresAuthState(this.name)
    const version = await getWaVersion()
    const log = baileysLogger.child({ instance: this.name })

    const sock = makeWASocket({
      ...(version ? { version } : {}),
      logger: log,
      auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, log) },
      browser: config.syncFullHistory ? Browsers.macOS('Desktop') : Browsers.ubuntu(config.browserName),
      syncFullHistory: config.syncFullHistory,
      markOnlineOnConnect: false,
      msgRetryCounterCache,
      cachedGroupMetadata: async jid => groupCache.get(jid),
      getMessage: key => this.getStoredMessage(key)
    })
    this.sock = sock
    const isCurrent = () => this.sock === sock

    sock.ev.process(async events => {
      // eventos de um socket antigo (já substituído ou parado manualmente) são ignorados
      if (!isCurrent()) return
      try {
        if (events['creds.update']) await saveCreds()
        if (events['connection.update']) await this.onConnectionUpdate(sock, state, events['connection.update'], pairingPhone)
        if (events['messages.upsert']) await this.onMessagesUpsert(events['messages.upsert'])
        if (events['messages.update']) await this.onMessagesUpdate(events['messages.update'])
        if (events['groups.update']) {
          for (const g of events['groups.update']) if (g.id) groupCache.del(g.id)
        }
      } catch (err) {
        logger.error({ err, instance: this.name }, 'erro processando eventos do Baileys')
      }
    })
  }

  async onConnectionUpdate(sock, state, update, pairingPhone) {
    const { connection, lastDisconnect, qr } = update

    if (qr) {
      this.qrAttempts++
      if (this.qrAttempts > config.qrMaxAttempts) {
        logger.info({ instance: this.name }, 'QR não foi lido a tempo; parando a conexão')
        this.lastError = 'QR code expirou sem leitura'
        await this.stop()
        return
      }
      this.qr = qr
      if (pairingPhone && !this.pairingCode && !state.creds.registered) {
        try {
          this.pairingCode = await sock.requestPairingCode(pairingPhone.replace(/\D/g, ''))
        } catch (err) {
          this.lastError = `falha ao gerar código de pareamento: ${err.message}`
        }
      }
      await this.setStatus('qr')
      dispatchWebhook(this, 'qrcode.updated', { qr, image: await this.qrImage(), pairingCode: this.pairingCode, attempt: this.qrAttempts })
    }

    if (connection === 'open') {
      this.qr = null
      this.pairingCode = null
      this.qrAttempts = 0
      this.reconnectAttempts = 0
      this.lastError = null
      this.phone = sock.user?.id ? jidNormalizedUser(sock.user.id).split('@')[0] : null
      this.profileName = sock.user?.name || sock.user?.verifiedName || null
      logger.info({ instance: this.name, phone: this.phone }, 'conectado')
      await this.setStatus('open')
    }

    if (connection === 'close') {
      this.sock = null
      this.qr = null
      const code = lastDisconnect?.error?.output?.statusCode
      const reason = DisconnectReason[code] || lastDisconnect?.error?.message || 'desconhecido'
      this.lastError = `conexão fechada: ${reason}${code ? ` (${code})` : ''}`
      logger.info({ instance: this.name, code, reason }, 'conexão fechada')

      if (code === DisconnectReason.loggedOut) {
        // o aparelho foi removido no celular: as credenciais não servem mais
        await clearAuthState(this.name)
        this.phone = null
        this.profileName = null
        await this.setStatus('logged_out', { reason })
        return
      }

      const loggedIn = !!state.creds.me
      // 515 acontece logo depois de ler o QR: é só reabrir o socket
      const shouldReconnect =
        code === DisconnectReason.restartRequired ||
        (loggedIn && code !== DisconnectReason.connectionReplaced && code !== DisconnectReason.forbidden)

      if (!shouldReconnect) {
        await this.setStatus('close', { reason })
        return
      }

      const delay = code === DisconnectReason.restartRequired ? 0 : Math.min(30_000, 2000 * 2 ** this.reconnectAttempts)
      this.reconnectAttempts++
      await this.setStatus('connecting', { reason })
      this.reconnectTimer = setTimeout(() => {
        this.connect().catch(err => logger.error({ err, instance: this.name }, 'falha ao reconectar'))
      }, delay)
    }
  }

  async onMessagesUpsert({ messages, type }) {
    for (const msg of messages) {
      if (!msg.message || !msg.key?.remoteJid) continue
      if (config.storeMessages) await this.storeMessage(msg)
      if (type === 'notify' || type === 'append') {
        dispatchWebhook(this, 'messages.upsert', { type, text: messageText(msg), messageType: messageType(msg), message: toPlain(msg) })
      }
    }
  }

  async onMessagesUpdate(updates) {
    for (const { key, update } of updates) {
      if (config.storeMessages && typeof update.status === 'number') {
        await query('UPDATE messages SET status = $4 WHERE instance_name = $1 AND remote_jid = $2 AND id = $3', [
          this.name,
          key.remoteJid,
          key.id,
          update.status
        ])
      }
      dispatchWebhook(this, 'messages.update', toPlain({ key, update }))
    }
  }

  async storeMessage(msg) {
    const ts = toDate(msg.messageTimestamp)
    await query(
      `INSERT INTO messages (instance_name, remote_jid, id, from_me, participant, push_name, message_type, text, status, message_timestamp, payload)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (instance_name, remote_jid, id) DO UPDATE SET payload = EXCLUDED.payload, text = EXCLUDED.text, message_type = EXCLUDED.message_type`,
      [
        this.name,
        msg.key.remoteJid,
        msg.key.id,
        !!msg.key.fromMe,
        msg.key.participant || null,
        msg.pushName || null,
        messageType(msg),
        messageText(msg),
        msg.status ?? null,
        ts,
        toPlain(msg)
      ]
    ).catch(err => logger.error({ err, instance: this.name }, 'falha ao gravar mensagem'))
  }

  /** Usado pelo Baileys para reenviar mensagens quando o destinatário pede retry. */
  async getStoredMessage(key) {
    const { rows } = await query('SELECT payload FROM messages WHERE instance_name = $1 AND id = $2 LIMIT 1', [this.name, key.id])
    if (!rows[0]?.payload?.message) return undefined
    return proto.Message.fromObject(fromPlain(rows[0].payload.message))
  }

  /** Fecha o socket sem deslogar (as credenciais continuam salvas). */
  async stop() {
    clearTimeout(this.reconnectTimer)
    const sock = this.sock
    this.sock = null
    this.qr = null
    this.pairingCode = null
    if (sock) sock.end(undefined)
    await this.setStatus('close')
  }

  /** Desconecta o aparelho do WhatsApp e apaga as credenciais. */
  async logout() {
    clearTimeout(this.reconnectTimer)
    const sock = this.sock
    this.sock = null
    this.qr = null
    this.pairingCode = null
    if (sock) {
      try {
        await sock.logout()
      } catch (err) {
        logger.warn({ err: err.message, instance: this.name }, 'logout no WhatsApp falhou; apagando credenciais mesmo assim')
        sock.end(undefined)
      }
    }
    await clearAuthState(this.name)
    this.phone = null
    this.profileName = null
    await this.setStatus('logged_out')
  }

  requireOpen() {
    if (!this.sock || this.status !== 'open') {
      const err = new Error(`a conexão "${this.name}" não está conectada (status: ${this.status})`)
      err.status = 409
      throw err
    }
    return this.sock
  }
}

export class InstanceManager {
  constructor() {
    this.instances = new Map()
  }

  async init() {
    const { rows } = await query('SELECT * FROM instances ORDER BY created_at')
    const { rows: logged } = await query(
      "SELECT instance_name FROM auth_state WHERE type = 'creds' AND (value::jsonb -> 'me') IS NOT NULL"
    )
    const withSession = new Set(logged.map(r => r.instance_name))
    for (const row of rows) {
      const inst = new Instance(this, row)
      this.instances.set(inst.name, inst)
      if (withSession.has(inst.name)) {
        // religa sozinho as conexões que já estavam autenticadas antes do restart
        inst.connect().catch(err => logger.error({ err, instance: inst.name }, 'falha ao restaurar conexão'))
      } else if (inst.status !== 'logged_out' && inst.status !== 'close') {
        await inst.setStatus('close')
      }
    }
    logger.info({ total: rows.length, restoring: withSession.size }, 'conexões carregadas')
  }

  list() {
    return [...this.instances.values()]
  }

  get(name) {
    return this.instances.get(name)
  }

  async create(name, { webhookUrl, webhookEvents } = {}) {
    if (this.instances.has(name)) {
      const err = new Error(`já existe uma conexão chamada "${name}"`)
      err.status = 409
      throw err
    }
    const { rows } = await query('INSERT INTO instances (name, webhook_url, webhook_events) VALUES ($1, $2, $3) RETURNING *', [
      name,
      webhookUrl || null,
      webhookEvents?.length ? webhookEvents : null
    ])
    const inst = new Instance(this, rows[0])
    this.instances.set(name, inst)
    return inst
  }

  async update(inst, { webhookUrl, webhookEvents }) {
    if (webhookUrl !== undefined) inst.webhookUrl = webhookUrl || null
    if (webhookEvents !== undefined) inst.webhookEvents = webhookEvents?.length ? webhookEvents : null
    await query('UPDATE instances SET webhook_url = $2, webhook_events = $3, updated_at = now() WHERE name = $1', [
      inst.name,
      inst.webhookUrl,
      inst.webhookEvents
    ])
    return inst
  }

  async remove(inst) {
    await inst.logout().catch(() => {})
    await query('DELETE FROM instances WHERE name = $1', [inst.name])
    this.instances.delete(inst.name)
  }

  /** No desligamento do container: fecha os sockets sem deslogar. */
  async shutdown() {
    for (const inst of this.instances.values()) {
      clearTimeout(inst.reconnectTimer)
      const sock = inst.sock
      inst.sock = null
      if (sock) sock.end(undefined)
    }
  }
}
