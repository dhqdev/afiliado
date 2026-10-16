import NodeCache from '@cacheable/node-cache'
import makeWASocket, {
  Browsers,
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  normalizeMessageContent,
  proto
} from 'baileys'
import QRCode from 'qrcode'
import { clearAuthState, usePostgresAuthState } from './auth-state.js'
import { config } from './config.js'
import { query } from './db.js'
import { DailyCounter, RateLimiter, SerialQueue, rand, typingDuration } from './humanizer.js'
import { baileysLogger, logger } from './logger.js'
import { fromPlain, messageText, messageType, sleep, summarizeMessage, toDate, toJid, toPlain } from './utils.js'
import { dispatchWebhook } from './webhook.js'

// guarda contadores de retry fora do socket, para não entrar em loop de reenvio entre reconexões
const msgRetryCounterCache = new NodeCache()
const groupCache = new NodeCache({ stdTTL: 5 * 60, useClones: false })
// resultado do onWhatsApp por número: evita consultar o WhatsApp a cada envio (consulta repetida é sinal de robô)
const recipientCache = new NodeCache({ stdTTL: 24 * 3600, useClones: false })

const httpError = (status, message) => Object.assign(new Error(message), { status })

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
export class Instance {
  constructor(manager, row) {
    this.manager = manager
    this.name = row.name
    this.webhookUrl = row.webhook_url || null
    this.webhookEvents = row.webhook_events || null
    // grupos acompanhados: jid -> nome (carregados do banco pelo InstanceManager)
    this.watchedGroups = new Map()
    this.onlyWatchedGroups = !!row.only_watched_groups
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
    // envio: uma mensagem por vez, no ritmo do limitador
    this.sendQueue = new SerialQueue(config.rateLimit.maxQueue)
    this.limiter = new RateLimiter(config.rateLimit)
    this.newContacts = new DailyCounter()
    this.knownChats = new Set()
    // chaves das mensagens recebidas ainda não lidas, por conversa (para marcar como lidas ao responder)
    this.unread = new Map()
    this.subscribed = new Set()
    this.offlineTimer = null
    this.online = false
    // lista de grupos de que o número participa (cache curto: buscar a cada chamada é sinal de robô)
    this.groupList = null
    this.groupListAt = 0
  }

  toJSON() {
    return {
      name: this.name,
      status: this.status,
      phone: this.phone,
      profileName: this.profileName,
      webhookUrl: this.webhookUrl,
      webhookEvents: this.webhookEvents,
      onlyWatchedGroups: this.onlyWatchedGroups,
      watchedGroups: this.watchedGroups.size,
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
    this.subscribed.clear()
    this.online = false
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
          this.groupList = null
        }
        if (events['group-participants.update']) {
          groupCache.del(events['group-participants.update'].id)
          this.groupList = null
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

      // espera crescente com variação, para não reconectar sempre no mesmo compasso
      const delay =
        code === DisconnectReason.restartRequired ? 0 : Math.min(60_000, 2000 * 2 ** this.reconnectAttempts) + rand(0, 3000)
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
      if (type === 'notify') this.trackIncoming(msg)
      if (type === 'notify' || type === 'append') {
        const summary = summarizeMessage(msg)
        const watched = summary.isGroup && this.watchedGroups.has(summary.chat)
        // conexão que só lê grupos acompanhados: o resto não incomoda o webhook (fica só no banco)
        if (this.onlyWatchedGroups && !watched) continue
        // mídia recebida: o webhook leva o link para baixar o arquivo pela API (precisa de STORE_MESSAGES)
        const mediaUrl =
          summary.hasMedia && config.storeMessages
            ? `${config.publicUrl.replace(/\/$/, '')}/api/instances/${encodeURIComponent(this.name)}/messages/${encodeURIComponent(summary.id)}/media`
            : null
        dispatchWebhook(this, 'messages.upsert', { type, ...summary, watched, mediaUrl, message: toPlain(msg) })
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
      if (this.onlyWatchedGroups && !this.watchedGroups.has(key.remoteJid)) continue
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

  /** Baixa (e descriptografa) a mídia de uma mensagem gravada. Devolve { buffer, mimetype, fileName }. */
  async downloadMedia(id) {
    if (!config.storeMessages) throw httpError(400, 'baixar mídia precisa de STORE_MESSAGES=true')
    const { rows } = await query('SELECT payload FROM messages WHERE instance_name = $1 AND id = $2 LIMIT 1', [this.name, id])
    if (!rows[0]) throw httpError(404, `mensagem ${id} não encontrada`)
    const msg = fromPlain(rows[0].payload)
    const summary = summarizeMessage(msg)
    if (!summary.hasMedia) throw httpError(400, 'essa mensagem não tem mídia')
    const inner = normalizeMessageContent(msg.message)?.[summary.messageType] || {}
    try {
      const buffer = await downloadMediaMessage(
        msg,
        'buffer',
        {},
        // se o link da mídia expirou, o Baileys pede ao celular para reenviar (precisa estar conectado)
        { logger: baileysLogger, reuploadRequest: this.sock ? m => this.sock.updateMediaMessage(m) : undefined }
      )
      return { buffer, mimetype: inner.mimetype || 'application/octet-stream', fileName: inner.fileName || null, mediaType: summary.mediaType }
    } catch (err) {
      throw httpError(410, `não consegui baixar a mídia (o WhatsApp guarda por pouco tempo): ${err.message}`)
    }
  }

  // --- comportamento humano ---

  /** Guarda a mensagem recebida como não lida e, com AUTO_READ, marca como lida depois de um tempo. */
  trackIncoming(msg) {
    const jid = msg.key.remoteJid
    if (msg.key.fromMe || jid === 'status@broadcast') return
    const alt = msg.key.remoteJidAlt ? jidNormalizedUser(msg.key.remoteJidAlt) : null
    for (const chat of [jid, alt]) if (chat) this.knownChats.add(chat)
    const list = this.unread.get(jid) || []
    list.push(msg.key)
    // o WhatsApp Web marca como lido em lote; guardar só as últimas basta
    this.unread.set(jid, list.slice(-50))
    if (alt) this.unread.set(alt, this.unread.get(jid))
    const h = config.humanize
    if (h.autoRead) {
      setTimeout(() => this.markChatRead(jid).catch(() => {}), rand(h.autoReadMinMs, h.autoReadMaxMs))
    }
  }

  /** Marca como lidas (tiques azuis) as mensagens recebidas da conversa. */
  async markChatRead(jid) {
    const keys = this.unread.get(jid)
    if (!keys?.length || !this.sock) return 0
    await this.sock.readMessages(keys)
    for (const [chat, list] of this.unread) if (list === keys) this.unread.delete(chat)
    return keys.length
  }

  /** Fica online (como quem abriu o WhatsApp) e agenda voltar para offline quando parar. */
  async goOnline(sock) {
    clearTimeout(this.offlineTimer)
    if (!this.online) {
      await sock.sendPresenceUpdate('available')
      this.online = true
    }
  }

  scheduleOffline(sock) {
    clearTimeout(this.offlineTimer)
    const ms = config.humanize.offlineAfterMs
    this.offlineTimer = setTimeout(() => {
      if (this.sock !== sock || !this.online) return
      this.online = false
      sock.sendPresenceUpdate('unavailable').catch(() => {})
    }, rand(ms * 0.7, ms * 1.3))
  }

  /** Número -> JID real (corrige o 9º dígito BR) e confere se tem WhatsApp, com cache. */
  async resolveRecipient(number) {
    const sock = this.requireOpen()
    const jid = toJid(number)
    if (!jid) throw httpError(400, 'informe o destinatário em "number"')
    if (!jid.endsWith('@s.whatsapp.net')) return jid
    const user = jid.split('@')[0]
    let result = recipientCache.get(user)
    if (!result) {
      ;[result] = (await sock.onWhatsApp(user)) || []
      result = { exists: !!result?.exists, jid: result?.jid || null }
      recipientCache.set(user, result, result.exists ? 24 * 3600 : 3600)
    }
    if (!result.exists) throw httpError(404, `o número ${number} não tem WhatsApp`)
    return result.jid
  }

  /**
   * Metadados do grupo (participantes), guardados no cache que o Baileys usa ao enviar.
   * Sem isso o Baileys consulta o WhatsApp a cada mensagem enviada ao grupo.
   */
  async groupMetadata(jid) {
    let meta = groupCache.get(jid)
    if (!meta) {
      meta = await this.requireOpen().groupMetadata(jid)
      groupCache.set(jid, meta)
    }
    return meta
  }

  /** O próprio número entre os participantes do grupo (o grupo pode identificar por número ou por LID). */
  selfIn(meta, sock) {
    const me = [sock.user?.id, sock.user?.lid].filter(Boolean).map(jidNormalizedUser)
    return meta.participants?.find(p => [p.id, p.lid, p.phoneNumber].some(id => id && me.includes(jidNormalizedUser(id))))
  }

  /** Grupos de que o número participa, com o essencial para escolher origem e destino das automações. */
  async listGroups({ refresh = false } = {}) {
    const sock = this.requireOpen()
    if (refresh || !this.groupList || Date.now() - this.groupListAt > 10 * 60_000) {
      const all = await sock.groupFetchAllParticipating()
      for (const meta of Object.values(all)) groupCache.set(meta.id, meta)
      this.groupList = Object.values(all)
      this.groupListAt = Date.now()
    }
    return this.groupList
      .map(g => {
        const self = this.selfIn(g, sock)
        return {
          id: g.id,
          subject: g.subject,
          size: g.size ?? g.participants?.length ?? null,
          // announce = só admins mandam mensagem
          announce: !!g.announce,
          isAdmin: !!self?.admin,
          canSend: !g.announce || !!self?.admin,
          isCommunity: !!g.isCommunity,
          watched: this.watchedGroups.has(g.id),
          creation: g.creation ? new Date(g.creation * 1000).toISOString() : null
        }
      })
      .sort((a, b) => String(a.subject).localeCompare(String(b.subject)))
  }

  /** Passa a acompanhar um grupo (ex.: fonte de ofertas). */
  async watchGroup(jid, subject) {
    if (!/^[\d-]+@g\.us$/.test(jid || '')) throw httpError(400, 'informe o id do grupo (termina em @g.us)')
    subject = subject || groupCache.get(jid)?.subject || this.groupList?.find(g => g.id === jid)?.subject || null
    await query(
      `INSERT INTO watched_groups (instance_name, group_jid, subject) VALUES ($1, $2, $3)
       ON CONFLICT (instance_name, group_jid) DO UPDATE SET subject = COALESCE(EXCLUDED.subject, watched_groups.subject)`,
      [this.name, jid, subject]
    )
    this.watchedGroups.set(jid, subject || this.watchedGroups.get(jid) || null)
  }

  async unwatchGroup(jid) {
    await query('DELETE FROM watched_groups WHERE instance_name = $1 AND group_jid = $2', [this.name, jid])
    this.watchedGroups.delete(jid)
  }

  /** Já houve conversa com esse contato (mensagem recebida ou enviada)? */
  async isKnownChat(jid) {
    if (this.knownChats.has(jid) || !jid.endsWith('@s.whatsapp.net')) return true
    if (!config.storeMessages) return true
    const { rows } = await query(
      `SELECT 1 FROM messages WHERE instance_name = $1 AND (remote_jid = $2 OR payload->'key'->>'remoteJidAlt' = $2) LIMIT 1`,
      [this.name, jid]
    )
    if (rows.length) this.knownChats.add(jid)
    return rows.length > 0
  }

  /**
   * Envia como uma pessoa faria: espera a vez na fila e no limite de ritmo, abre a conversa,
   * lê o que chegou, fica online, mostra "digitando..." ou "gravando áudio..." e só então envia.
   * opts: presence (false pula digitando/leitura), delayMs (espera extra), typingMs (duração exata).
   */
  async send(jid, content, opts = {}) {
    this.requireOpen()
    const limit = config.rateLimit.newContactsPerDay
    const cold = limit > 0 && !(await this.isKnownChat(jid))
    if (cold && this.newContacts.today() >= limit) {
      throw httpError(
        429,
        `limite de ${limit} contatos novos por dia atingido nesta conexão; mensagens para quem nunca falou com o número são o principal motivo de banimento`
      )
    }

    return this.sendQueue.run(async () => {
      // confere de novo: outros envios podem ter usado a cota enquanto este esperava na fila
      if (cold && this.newContacts.today() >= limit) throw httpError(429, `limite de ${limit} contatos novos por dia atingido nesta conexão`)
      await this.limiter.acquire()
      const sock = this.requireOpen()
      if (jid.endsWith('@g.us')) {
        const meta = await this.groupMetadata(jid)
        const self = this.selfIn(meta, sock)
        if (meta.announce && self && !self.admin) throw httpError(403, `só admins podem mandar mensagem no grupo "${meta.subject}"`)
      }
      const h = config.humanize
      const humanize = opts.presence ?? h.enabled
      if (humanize) {
        try {
          if (!this.subscribed.has(jid) && !jid.endsWith('@g.us')) {
            await sock.presenceSubscribe(jid)
            this.subscribed.add(jid)
          }
          await this.goOnline(sock)
          await sleep(rand(h.reactionMinMs, h.reactionMaxMs) + (Number(opts.delayMs) || 0))
          if (h.readBeforeReply) await this.markChatRead(jid)
          await this.simulateTyping(sock, jid, content, opts)
        } catch (err) {
          // presença é enfeite: se falhar, a mensagem ainda sai
          logger.debug({ err: err.message, instance: this.name }, 'falha ao simular presença')
        }
      } else if (opts.delayMs) {
        await sleep(Number(opts.delayMs))
      }
      const sent = await this.requireOpen().sendMessage(jid, content)
      if (cold) this.newContacts.add()
      this.knownChats.add(jid)
      if (humanize) this.scheduleOffline(sock)
      return sent
    })
  }

  async simulateTyping(sock, jid, content, opts) {
    const h = config.humanize
    let state = 'composing'
    let ms
    if (content.audio && content.ptt) {
      state = 'recording'
      ms = content.seconds ? content.seconds * 1000 * (0.9 + Math.random() * 0.2) : rand(h.recordingMinMs, h.recordingMaxMs)
    } else {
      const text = content.text ?? content.caption ?? ''
      // mídia sem legenda: só o tempo de escolher o arquivo
      ms = text ? typingDuration(text, h) : rand(1000, 2500)
    }
    if (opts.typingMs !== undefined) ms = Number(opts.typingMs) || 0
    if (ms <= 0) return
    // o "digitando..." some sozinho depois de uns segundos no aparelho do outro lado; renova a cada 10s
    const end = Date.now() + Math.min(ms, 60_000)
    while (Date.now() < end) {
      await sock.sendPresenceUpdate(state, jid)
      await sleep(Math.min(10_000, end - Date.now()))
    }
    await sock.sendPresenceUpdate('paused', jid)
  }

  /** Fecha o socket sem deslogar (as credenciais continuam salvas). */
  async stop() {
    clearTimeout(this.reconnectTimer)
    clearTimeout(this.offlineTimer)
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
    clearTimeout(this.offlineTimer)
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
    const { rows: watched } = await query('SELECT instance_name, group_jid, subject FROM watched_groups')
    for (const row of rows) {
      const inst = new Instance(this, row)
      for (const w of watched) if (w.instance_name === inst.name) inst.watchedGroups.set(w.group_jid, w.subject)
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

  async update(inst, { webhookUrl, webhookEvents, onlyWatchedGroups }) {
    if (webhookUrl !== undefined) inst.webhookUrl = webhookUrl || null
    if (webhookEvents !== undefined) inst.webhookEvents = webhookEvents?.length ? webhookEvents : null
    if (onlyWatchedGroups !== undefined) inst.onlyWatchedGroups = !!onlyWatchedGroups
    await query('UPDATE instances SET webhook_url = $2, webhook_events = $3, only_watched_groups = $4, updated_at = now() WHERE name = $1', [
      inst.name,
      inst.webhookUrl,
      inst.webhookEvents,
      inst.onlyWatchedGroups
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
      clearTimeout(inst.offlineTimer)
      const sock = inst.sock
      inst.sock = null
      if (sock) sock.end(undefined)
    }
  }
}
