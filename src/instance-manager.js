import { randomBytes, randomUUID } from 'node:crypto'
import NodeCache from '@cacheable/node-cache'
import makeWASocket, {
  DisconnectReason,
  WAMessageStubType,
  downloadContentFromMessage,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  generateMessageIDV2,
  jidNormalizedUser,
  makeCacheableSignalKeyStore,
  extractImageThumb,
  generateWAMessageContent,
  generateWAMessageFromContent,
  normalizeMessageContent,
  prepareWAMessageMedia,
  proto
} from 'baileys'
import QRCode from 'qrcode'
import { clearAuthState, usePostgresAuthState } from './auth-state.js'
import { config } from './config.js'
import { query } from './db.js'
import { DailyCounter, PACE_PRESETS, RateLimiter, SerialQueue, effectiveTiming, normalizeTiming, rand, readingDuration, typingDuration, typingPlan } from './humanizer.js'
import { baileysLogger, logger } from './logger.js'
import { fromPlain, messageText, messageType, pedidoDeEntrada, sleep, summarizeMessage, toDate, toJid, toPlain } from './utils.js'
import { emitEvent, normalizeEvents } from './events.js'
import { proxyAgent } from './proxy.js'
import { mediaSource } from './messages.js'
import { alvoDoCanal, canalInfo } from './canais.js'
import { BLOQUEIO_SEGUIDO_MS, WA_TIMINGS, backoffDelay, escalonamento, esperaBloqueio, isConnectionError, pingSocket, wsOpen } from './connection.js'

/**
 * Aparelho "macOS" (desktop): o WhatsApp só sincroniza as conversas com aparelhos desktop.
 * Não usamos Browsers.macOS('Desktop') ("Mac OS") porque, com syncFullHistory, o Baileys anuncia
 * o sub-tipo DARWIN e o WhatsApp fecha a conexão com 428 antes do QR (Baileys #2677/#2880).
 * Com "macOS" o sub-tipo fica WEB_BROWSER, mas o aparelho continua desktop e com sync completo.
 */
export const MACOS_DESKTOP = ['macOS', 'Desktop', '14.4.1']

export const STATUS_TYPES = ['text', 'image', 'video', 'audio']

/** Configurações de comportamento de cada conexão (aba Configurações do painel, igual à Evolution). */
export const defaultSettings = () => ({
  rejectCall: false,
  msgCall: '',
  groupsIgnore: false,
  alwaysOnline: false,
  readMessages: config.humanize.autoRead,
  readStatus: false,
  syncFullHistory: config.syncFullHistory,
  // postar status (stories): desligado por padrão; cada instância liga se quiser
  statusEnabled: false,
  // ritmo humano: rapido | natural | calmo, mais ajustes finos em "timing"
  pace: 'natural',
  timing: {}
})

const SETTINGS_KEYS = Object.keys(defaultSettings())

export function normalizeSettings(input = {}, base = defaultSettings()) {
  const out = { ...defaultSettings(), ...base }
  for (const k of SETTINGS_KEYS) {
    if (input[k] === undefined) continue
    if (k === 'msgCall') out[k] = String(input[k] || '').slice(0, 1000)
    else if (k === 'pace') out[k] = PACE_PRESETS[input[k]] ? input[k] : 'natural'
    else if (k === 'timing') out[k] = normalizeTiming(input[k])
    else out[k] = !!input[k]
  }
  return out
}

/** Destinos de eventos (webhook e WebSocket) com eventos normalizados para MAIÚSCULAS. */
export function normalizeEventsConfig(input = {}, base = {}) {
  const out = { ...base }
  for (const kind of ['webhook', 'websocket']) {
    const v = input[kind]
    if (!v) continue
    const cur = { enabled: false, events: [], ...(base[kind] || {}) }
    const next = { ...cur, enabled: v.enabled === undefined ? cur.enabled : !!v.enabled }
    if (v.events !== undefined) next.events = normalizeEvents(v.events)
    if (kind === 'webhook') {
      if (v.url !== undefined) next.url = String(v.url || '').trim()
      if (v.byEvents !== undefined) next.byEvents = !!v.byEvents
      if (v.base64 !== undefined) next.base64 = !!v.base64
      if (v.headers !== undefined) next.headers = v.headers && typeof v.headers === 'object' ? v.headers : {}
      if (next.enabled && !/^https?:\/\//i.test(next.url || '')) {
        throw httpError(400, 'a URL do webhook deve começar com http:// ou https://')
      }
    }
    out[kind] = next
  }
  return out
}

// guarda contadores de retry fora do socket, para não entrar em loop de reenvio entre reconexões
const msgRetryCounterCache = new NodeCache()
const groupCache = new NodeCache({ stdTTL: 5 * 60, useClones: false })
// resultado do onWhatsApp por número: evita consultar o WhatsApp a cada envio (consulta repetida é sinal de robô)
const recipientCache = new NodeCache({ stdTTL: 24 * 3600, useClones: false })

const httpError = (status, message) => Object.assign(new Error(message), { status })
/** Como o cartão do link saiu: grande (foto em alta), pequeno (só miniatura, e por quê) ou sem foto. */
const cartaoDoLink = info => (!info ? null : info.highQualityThumbnail ? 'grande' : info.jpegThumbnail ? `pequeno${info.erroFoto ? ` (${info.erroFoto})` : ''}` : 'sem foto')

// tamanho da foto do cartão do link: quadrada e grande, igual à dos grupos de ofertas
// (o WhatsApp encolhe o cartão quando a foto é pequena, comprida ou pesada)
const LADO_CARTAO = 1080
const MAX_BYTES_CARTAO = 580 * 1024

/**
 * Foto pronta para o cartão grande do link: JPEG quadrado de 1080 px (produto centralizado no fundo branco,
 * sem cortar nada) e com menos de ~600 KB. Sem o sharp, vai a foto como veio.
 */
export async function fotoDoCartao(image) {
  let sharp
  try {
    sharp = (await import('sharp')).default
  } catch {
    return { buffer: image }
  }
  const quadrada = await sharp(image, { failOn: 'none' })
    .rotate()
    .resize(LADO_CARTAO, LADO_CARTAO, { fit: 'contain', background: '#ffffff' })
    .flatten({ background: '#ffffff' })
    .toBuffer()
  let buffer
  for (const quality of [85, 75, 65, 55]) {
    buffer = await sharp(quadrada).jpeg({ quality, mozjpeg: true }).toBuffer()
    if (buffer.length <= MAX_BYTES_CARTAO) break
  }
  return { buffer, width: LADO_CARTAO, height: LADO_CARTAO }
}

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
    this.token = row.token
    this.settings = normalizeSettings(row.settings || {})
    this.events = normalizeEventsConfig(row.events || {})
    this.proxy = row.proxy || {}
    this.profilePicUrl = row.profile_pic_url || null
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
    // bloqueio do WhatsApp (403): até quando esperar para tentar de novo, quando foi o último e quantos seguidos
    this.bloqueadoAte = row.bloqueado_ate ? new Date(row.bloqueado_ate).getTime() : null
    // pareado agora (QR ou código): o ritmo de ofertas começa devagar nos primeiros dias (src/afiliados/ritmo.js)
    this.pareadoEm = row.pareado_em ? new Date(row.pareado_em).getTime() : null
    this.bloqueadoEm = row.bloqueado_em ? new Date(row.bloqueado_em).getTime() : null
    this.bloqueios = row.bloqueios || 0
    this.bloqueioTimer = null
    // queremos este número ligado? (Conectar liga; Pausar e Deslogar desligam). Só religa sozinho quando sim.
    this.wanted = false
    // credenciais já pareadas (sem isso, religar não adianta: precisa de QR)
    this.paired = false
    // último tráfego recebido do servidor (inclusive a resposta do ping): o vigia usa para achar socket mudo
    this.lastRecvAt = 0
    this.openTimer = null
    // fila de religar depois de um reinício (um número de cada vez): hora marcada da vez deste; null = fora da fila
    this.religaEm = null
    this.religaTimer = null
    // envio: uma mensagem por vez, no ritmo do limitador
    this.sendQueue = new SerialQueue(config.rateLimit.maxQueue)
    this.limiter = new RateLimiter(config.rateLimit)
    this.newContacts = new DailyCounter()
    this.knownChats = new Set()
    // chaves das mensagens recebidas ainda não lidas, por conversa (para marcar como lidas ao responder)
    this.unread = new Map()
    // letras recebidas e ainda não "lidas" por conversa (tempo de leitura antes de responder)
    this.unreadChars = new Map()
    // última resposta por conversa: em sequência, a pessoa já está com a conversa aberta
    this.lastSentAt = new Map()
    this.subscribed = new Set()
    this.offlineTimer = null
    this.online = false
    // ids das mensagens que saíram pela API/bots: separa do que foi digitado no celular
    this.sentIds = new Set()
    this.counts = { contacts: 0 }
    // lista de grupos de que o número participa (cache curto: buscar a cada chamada é sinal de robô)
    this.groupList = null
    this.groupListAt = 0
  }

  get webhookUrl() {
    return this.events.webhook?.enabled ? this.events.webhook.url || null : null
  }

  /** O que a API devolve. O token só aparece para quem já tem acesso (chave global ou o próprio token). */
  view({ token = false } = {}) {
    return {
      name: this.name,
      status: this.status,
      phone: this.phone,
      profileName: this.profileName,
      profilePicUrl: this.profilePicUrl,
      ...(token ? { token: this.token } : {}),
      webhookUrl: this.webhookUrl,
      onlyWatchedGroups: this.onlyWatchedGroups,
      watchedGroups: this.watchedGroups.size,
      hasQr: !!this.qr,
      pairingCode: this.pairingCode,
      lastError: this.lastError,
      bloqueadoAte: this.bloqueado ? new Date(this.bloqueadoAte).toISOString() : null,
      religaEm: this.religaEm ? new Date(this.religaEm).toISOString() : null,
      counts: this.counts,
      createdAt: this.createdAt
    }
  }

  toJSON() {
    return this.view()
  }

  /** Bloqueado pelo WhatsApp e ainda dentro da espera (não adianta tentar conectar). */
  get bloqueado() {
    return !!this.bloqueadoAte && this.bloqueadoAte > Date.now()
  }

  /**
   * O WhatsApp bloqueou o número (403): guarda a sessão, espera algumas horas (dobra a cada bloqueio seguido) e
   * tenta conectar de novo sozinho. A espera fica no banco, então um restart do servidor não fura o bloqueio.
   */
  async marcaBloqueio({ reason, code }) {
    const agora = Date.now()
    const seguido = this.bloqueadoEm && agora - this.bloqueadoEm < BLOQUEIO_SEGUIDO_MS
    this.bloqueios = seguido ? this.bloqueios + 1 : 1
    const espera = esperaBloqueio(this.bloqueios, config.bloqueioEsperaHoras)
    this.bloqueadoEm = agora
    this.bloqueadoAte = agora + espera
    this.reconnectAttempts = 0
    await this.save({ bloqueado_ate: new Date(this.bloqueadoAte), bloqueado_em: new Date(this.bloqueadoEm), bloqueios: this.bloqueios }).catch(err =>
      logger.error({ err, instance: this.name }, 'falha ao salvar o bloqueio')
    )
    this.lastError = this.textoBloqueio()
    logger.warn({ instance: this.name, code, vezes: this.bloqueios, esperaH: espera / 3600_000 }, 'número bloqueado pelo WhatsApp; esperando para tentar de novo')
    await this.setStatus('close', { reason, code, bloqueadoAte: new Date(this.bloqueadoAte).toISOString() })
    this.agendaDesbloqueio()
  }

  textoBloqueio() {
    const ate = new Date(this.bloqueadoAte)
    const dia = ate.toLocaleDateString('pt-BR', { timeZone: config.tz, day: '2-digit', month: '2-digit' })
    const hora = `${dia} às ${ate.toLocaleTimeString('pt-BR', { timeZone: config.tz, hour: '2-digit', minute: '2-digit' })}`
    const h = Math.round((this.bloqueadoAte - (this.bloqueadoEm || Date.now())) / 3600_000)
    return `o WhatsApp bloqueou o número (403)${this.bloqueios > 1 ? `, ${this.bloqueios}º bloqueio seguido` : ''}. Tenta conectar de novo sozinho em ${hora} (espera de ${h} h).`
  }

  /** Marca a hora de tentar de novo; até lá ninguém (vigia, rodízio, boot) religa o número. */
  agendaDesbloqueio() {
    clearTimeout(this.bloqueioTimer)
    this.bloqueioTimer = setTimeout(() => {
      this.bloqueioTimer = null
      if (!this.wanted || this.sock || this.opening) return
      logger.info({ instance: this.name }, 'fim da espera do bloqueio; tentando conectar de novo')
      this.lastError = 'fim da espera do bloqueio: tentando conectar de novo'
      this.connect().catch(err => {
        logger.warn({ err: err.message, instance: this.name }, 'não deu para conectar depois do bloqueio')
        this.scheduleReconnect(`falha ao reconectar: ${err.message}`)
      })
    }, Math.max(1000, this.bloqueadoAte - Date.now()))
    this.bloqueioTimer.unref?.()
  }

  /** Tempos do comportamento humano desta conexão (ambiente + ritmo + ajustes da aba Comportamento). */
  get timing() {
    return effectiveTiming(config.humanize, this.settings)
  }

  emit(key, data) {
    emitEvent(this, key, data)
    this.notify(key, data)
  }

  /** Avisa os ouvintes internos (métricas e captura de ofertas), inclusive do que não vai para os webhooks. */
  notify(key, data) {
    for (const listener of this.manager.listeners) {
      try {
        listener(this, key, data)
      } catch (err) {
        logger.warn({ err: err.message, instance: this.name, key }, 'falha num ouvinte interno')
      }
    }
  }

  /** Grava colunas JSONB/texto da conexão. */
  async save(fields) {
    const cols = Object.keys(fields)
    const sets = cols.map((c, i) => `${c} = $${i + 2}`).join(', ')
    await query(`UPDATE instances SET ${sets}, updated_at = now() WHERE name = $1`, [this.name, ...cols.map(c => fields[c])])
  }

  async refreshCounts() {
    const { rows } = await query(
      'SELECT (SELECT count(*) FROM contacts WHERE instance_name = $1)::int AS contacts',
      [this.name]
    )
    this.counts = rows[0]
    return this.counts
  }

  async setStatus(status, extra = {}) {
    this.status = status
    await query('UPDATE instances SET status = $2, phone = $3, profile_name = $4, updated_at = now() WHERE name = $1', [
      this.name,
      status,
      this.phone,
      this.profileName
    ]).catch(err => logger.error({ err, instance: this.name }, 'falha ao salvar status'))
    // "state" no formato da Evolution (open | connecting | close) e "status" com o detalhe do Ballys
    const state = status === 'open' ? 'open' : status === 'qr' || status === 'connecting' ? 'connecting' : 'close'
    this.emit('CONNECTION_UPDATE', { instance: this.name, state, status, phone: this.phone, statusReason: extra.code ?? null, ...extra })
  }

  async qrImage() {
    return this.qr ? QRCode.toDataURL(this.qr, { margin: 1, width: 320 }) : null
  }

  /** Abre (ou reabre) o socket. pairingPhone: pede código de pareamento em vez de QR. */
  async connect(opts = {}) {
    this.wanted = true
    this.saiDaFila()
    // evita abrir dois sockets se "Conectar" for chamado duas vezes ao mesmo tempo
    if (this.opening) return this.opening
    this.opening = this.openSocket(opts).finally(() => {
      this.opening = null
    })
    return this.opening
  }

  /**
   * Fila do boot: conecta sozinho daqui a `atrasoMs`. Enquanto espera fica "connecting" (o rodízio não troca por
   * isso) e o vigia não mexe nele. Conectar, Pausar ou Deslogar antes da hora tira o número da fila.
   */
  religarDepois(atrasoMs) {
    this.wanted = true
    this.paired = true
    this.lastError = null
    this.saiDaFila()
    if (!(atrasoMs > 0)) {
      // não espera abrir: o boot (e o /health) seguem enquanto o primeiro conecta
      this.connect().catch(err => logger.error({ err, instance: this.name }, 'falha ao restaurar conexão'))
      return
    }
    this.religaEm = Date.now() + atrasoMs
    this.religaTimer = setTimeout(() => {
      this.religaTimer = null
      if (!this.religaEm || !this.wanted) return
      // se falhar, o vigia religa (já saiu da fila)
      this.connect().catch(err => logger.error({ err, instance: this.name }, 'falha ao restaurar conexão'))
    }, atrasoMs)
    this.religaTimer.unref?.()
    return this.setStatus('connecting', { reason: 'na fila para religar depois do reinício' }).catch(() => {})
  }

  saiDaFila() {
    clearTimeout(this.religaTimer)
    this.religaTimer = null
    this.religaEm = null
  }

  async openSocket({ pairingPhone } = {}) {
    clearTimeout(this.reconnectTimer)
    clearTimeout(this.bloqueioTimer)
    this.bloqueioTimer = null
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
    if (this.sock || !this.wanted) return // outra conexão abriu no meio, ou pediram para pausar
    this.paired = !!state.creds.me

    const agent = proxyAgent(this.proxy)
    const fullHistory = !!this.settings.syncFullHistory
    const sock = makeWASocket({
      ...(version ? { version } : {}),
      logger: log,
      auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, log) },
      browser: MACOS_DESKTOP,
      syncFullHistory: fullHistory,
      markOnlineOnConnect: !!this.settings.alwaysOnline,
      ...(agent ? { agent, fetchAgent: agent } : {}),
      msgRetryCounterCache,
      cachedGroupMetadata: async jid => groupCache.get(jid),
      getMessage: key => this.getStoredMessage(key),
      // ping a cada 20s: NAT/proxy do Swarm costuma matar conexão TCP parada sem avisar
      keepAliveIntervalMs: WA_TIMINGS.keepAliveMs,
      connectTimeoutMs: 30_000,
      defaultQueryTimeoutMs: 60_000
    })
    this.sock = sock
    const isCurrent = () => this.sock === sock
    // qualquer coisa que chega do servidor (inclusive a resposta do ping) prova que o socket está vivo
    this.lastRecvAt = Date.now()
    sock.ws?.on?.('message', () => {
      if (isCurrent()) this.lastRecvAt = Date.now()
    })
    // se o servidor do WhatsApp não responder (rede, DNS), não fica preso em "conectando"
    clearTimeout(this.openTimer)
    this.openTimer = setTimeout(() => {
      if (!isCurrent() || this.status === 'open' || this.status === 'qr') return
      this.dropSocket()
      this.scheduleReconnect(`o servidor do WhatsApp não respondeu em ${Math.round(WA_TIMINGS.openTimeoutMs / 1000)}s`)
    }, WA_TIMINGS.openTimeoutMs)
    this.openTimer.unref?.()

    sock.ev.process(async events => {
      // eventos de um socket antigo (já substituído ou parado manualmente) são ignorados
      if (!isCurrent()) return
      try {
        if (events['creds.update']) await saveCreds()
        if (events['connection.update']) await this.onConnectionUpdate(sock, state, events['connection.update'], pairingPhone)
        if (events['messaging-history.set']) await this.onHistory(events['messaging-history.set'])
        if (events['messages.upsert']) await this.onMessagesUpsert(events['messages.upsert'])
        if (events['messages.update']) await this.onMessagesUpdate(events['messages.update'])
        if (events['messages.delete']) this.emit('MESSAGES_DELETE', toPlain(events['messages.delete']))
        if (events['contacts.upsert']) await this.onContacts(events['contacts.upsert'], 'CONTACTS_UPSERT')
        if (events['contacts.update']) await this.onContacts(events['contacts.update'], 'CONTACTS_UPDATE')
        // a lista de conversas não é gravada: só repassa os eventos
        if (events['chats.upsert']) this.emit('CHATS_UPSERT', toPlain(events['chats.upsert']))
        if (events['chats.update']) this.emit('CHATS_UPDATE', toPlain(events['chats.update']))
        if (events['chats.delete']) this.emit('CHATS_DELETE', events['chats.delete'])
        if (events['presence.update']) this.emit('PRESENCE_UPDATE', toPlain(events['presence.update']))
        if (events['groups.upsert']) this.emit('GROUPS_UPSERT', toPlain(events['groups.upsert']))
        if (events['groups.update']) {
          for (const g of events['groups.update']) if (g.id) groupCache.del(g.id)
          this.emit('GROUP_UPDATE', toPlain(events['groups.update']))
          this.groupList = null
        }
        if (events['group-participants.update']) {
          groupCache.del(events['group-participants.update'].id)
          this.emit('GROUP_PARTICIPANTS_UPDATE', toPlain(events['group-participants.update']))
          this.groupList = null
        }
        if (events['group.join-request']) this.emit('GROUP_JOIN_REQUEST', toPlain(events['group.join-request']))
        if (events['labels.edit']) this.emit('LABELS_EDIT', toPlain(events['labels.edit']))
        if (events['labels.association']) this.emit('LABELS_ASSOCIATION', toPlain(events['labels.association']))
        if (events.call) await this.onCall(events.call)
      } catch (err) {
        logger.error({ err, instance: this.name }, 'erro processando eventos do Baileys')
      }
    })
  }

  async onConnectionUpdate(sock, state, update, pairingPhone) {
    const { connection, lastDisconnect, qr } = update
    if (qr || connection === 'open' || connection === 'close') clearTimeout(this.openTimer)
    if (update.isNewLogin) {
      this.pareadoEm = Date.now()
      this.save({ pareado_em: new Date(this.pareadoEm) }).catch(err => logger.warn({ err: err.message, instance: this.name }, 'falha ao gravar a data do pareamento'))
    }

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
      const image = await this.qrImage()
      // "qrcode" no formato da Evolution e os campos planos do Ballys
      this.emit('QRCODE_UPDATED', { qrcode: { instance: this.name, pairingCode: this.pairingCode, code: qr, base64: image }, qr, image, pairingCode: this.pairingCode, attempt: this.qrAttempts })
    }

    if (connection === 'open') {
      this.qr = null
      this.pairingCode = null
      this.qrAttempts = 0
      const afterAttempts = this.reconnectAttempts
      this.reconnectAttempts = 0
      this.paired = true
      this.lastRecvAt = Date.now()
      this.lastError = null
      if (this.bloqueadoAte) {
        // voltou: a espera acaba (o contador de bloqueios seguidos fica, para dobrar a espera se bloquear de novo logo)
        logger.info({ instance: this.name, bloqueios: this.bloqueios }, 'número voltou depois do bloqueio')
        this.bloqueadoAte = null
        this.save({ bloqueado_ate: null }).catch(() => {})
      }
      this.phone = sock.user?.id ? jidNormalizedUser(sock.user.id).split('@')[0] : null
      this.profileName = sock.user?.name || sock.user?.verifiedName || null
      logger.info({ instance: this.name, phone: this.phone, afterAttempts }, 'conectado')
      await this.setStatus('open')
      this.online = !!this.settings.alwaysOnline
      if (this.settings.alwaysOnline) sock.sendPresenceUpdate('available').catch(() => {})
      sock
        .profilePictureUrl(jidNormalizedUser(sock.user.id), 'image')
        .catch(() => null)
        .then(url => {
          this.profilePicUrl = url || null
          return this.save({ profile_pic_url: this.profilePicUrl })
        })
        .catch(() => {})
      this.refreshCounts().catch(() => {})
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
        this.paired = false
        this.wanted = false
        this.reconnectAttempts = 0
        await clearAuthState(this.name)
        this.phone = null
        this.profileName = null
        await this.setStatus('logged_out', { reason, code })
        this.emit('LOGOUT_INSTANCE', { instance: this.name, reason })
        return
      }

      const loggedIn = this.paired || !!state.creds.me
      this.paired = loggedIn
      // forbidden = o WhatsApp bloqueou o número: insistir na hora só piora. Espera algumas horas e tenta de novo.
      if (code === DisconnectReason.forbidden && loggedIn && this.wanted) {
        await this.marcaBloqueio({ reason, code })
        return
      }
      // 515 acontece logo depois de ler o QR: é só reabrir o socket. Sessão pareada religa sozinha de qualquer
      // outra queda (rede, timeout, servidor do WhatsApp), sem limite de tentativas (igual ao Planejai).
      const shouldReconnect = this.wanted && (code === DisconnectReason.restartRequired || (loggedIn && code !== DisconnectReason.forbidden))

      if (!shouldReconnect) {
        await this.setStatus('close', { reason, code })
        return
      }
      this.scheduleReconnect(`${reason}${code ? ` (${code})` : ''}`, {
        code,
        immediate: code === DisconnectReason.restartRequired,
        // outra conexão com a mesma conta derrubou esta: dá um tempo para não ficarem se derrubando
        minDelayMs: code === DisconnectReason.connectionReplaced ? 20_000 : 0
      })
    }
  }

  /**
   * Agenda uma nova tentativa com espera crescente (2s, 4s, 8s... até 60s) que nunca desiste enquanto o número
   * estiver ligado. Falhar ao abrir (banco fora, rede) agenda a próxima.
   */
  scheduleReconnect(reason, { code, immediate = false, minDelayMs = 0 } = {}) {
    if (!this.wanted || this.bloqueado) return
    clearTimeout(this.reconnectTimer)
    const attempt = this.reconnectAttempts + 1
    const delay = Math.max(immediate ? 0 : backoffDelay(this.reconnectAttempts), minDelayMs)
    if (code !== DisconnectReason.restartRequired) this.reconnectAttempts++
    this.lastError = `${reason}. Reconectando sozinho (tentativa ${attempt}).`
    logger.warn({ instance: this.name, reason, code, attempt, delayMs: delay }, 'conexão caiu; reconectando')
    this.setStatus('connecting', { reason, code }).catch(() => {})
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null
      this.connect().catch(err => {
        logger.error({ err, instance: this.name }, 'falha ao reconectar')
        this.scheduleReconnect(`falha ao reconectar: ${err.message}`)
      })
    }, delay)
  }

  /** Larga o socket atual sem disparar o tratamento de queda dele (os eventos de socket antigo são ignorados). */
  dropSocket() {
    clearTimeout(this.reconnectTimer)
    this.reconnectTimer = null
    clearTimeout(this.openTimer)
    const sock = this.sock
    this.sock = null
    this.qr = null
    if (sock) {
      try {
        sock.end(undefined)
      } catch {}
    }
  }

  /**
   * Vigia (a cada 15s, chamado pelo InstanceManager): número ligado e pareado sem socket é religado; socket
   * aberto que não recebe nada há 90s (meio-aberto, sem aviso de queda) é derrubado e religado.
   */
  watchdog() {
    if (!this.wanted || !this.paired || this.reconnectTimer || this.opening || this.religaEm) return
    // bloqueado pelo WhatsApp: quem religa é o agendaDesbloqueio, na hora marcada
    if (!this.sock && this.bloqueado) return
    if (!this.sock) return this.scheduleReconnect('nenhum socket aberto (a conexão sumiu sem aviso)', { immediate: true })
    if (this.status !== 'open') return // abrindo: o openTimer cuida
    const idle = Date.now() - this.lastRecvAt
    if (!wsOpen(this.sock) || idle > WA_TIMINGS.staleMs) {
      const why = !wsOpen(this.sock) ? 'websocket fechado sem aviso' : `socket mudo há ${Math.round(idle / 1000)}s (meio-aberto)`
      this.dropSocket()
      this.scheduleReconnect(why, { immediate: true })
    }
  }

  /**
   * Socket pronto para enviar. Parado há mais que o ping (20s)? Manda um ping antes, para não enviar por um
   * socket meio-aberto. Caiu? Dispara a religação e espera voltar (até 45s) em vez de falhar na hora.
   */
  async ready(timeoutMs = WA_TIMINGS.readyTimeoutMs) {
    const deadline = Date.now() + timeoutMs
    for (let probes = 0; ; probes++) {
      if (this.sock && this.status === 'open') {
        const sock = this.sock
        if (probes > 0 || Date.now() - this.lastRecvAt < WA_TIMINGS.keepAliveMs * 1.5) return sock
        if (await pingSocket(sock, Math.min(8000, Math.max(1000, deadline - Date.now())))) {
          if (this.sock === sock) this.lastRecvAt = Date.now()
          return sock
        }
        this.reportBroken(sock, new Error('sem resposta ao ping antes do envio'))
      }
      if (!this.wanted || !this.paired) return this.requireOpen()
      // na fila do boot: espera a vez dele (furar a fila juntaria as conexões de novo)
      if (!this.sock && !this.reconnectTimer && !this.opening && !this.religaEm) this.scheduleReconnect('envio pedido com a conexão caída', { immediate: true })
      const left = deadline - Date.now()
      if (left <= 0) throw httpError(409, `a conexão "${this.name}" está reconectando; não deu para enviar em ${Math.round(timeoutMs / 1000)}s. Tente de novo em instantes.`)
      await sleep(Math.min(1000, left))
    }
  }

  /** Um envio falhou porque o socket morreu por baixo: derruba e religa na hora. */
  reportBroken(sock, err) {
    if (this.sock !== sock) return
    this.dropSocket()
    this.scheduleReconnect(`envio falhou com a conexão quebrada (${err?.message ?? err})`, { immediate: true })
  }

  async onMessagesUpsert({ messages, type }) {
    for (const msg of messages) {
      if (!msg.message || !msg.key?.remoteJid) continue
      const jid = msg.key.remoteJid
      if (jid === 'status@broadcast') {
        // ver o status depois de um tempo, como quem passa pelos stories mais tarde (nunca na hora)
        if (type === 'notify' && this.settings.readStatus && !msg.key.fromMe) {
          const sock = this.sock
          setTimeout(() => this.sock === sock && sock?.readMessages([msg.key]).catch(() => {}), rand(4000, 45000))
        }
        continue
      }
      if (config.storeMessages) await this.storeMessage(msg)
      await this.touchContact(msg, type === 'notify' && !msg.key.fromMe).catch(err => logger.debug({ err: err.message }, 'falha ao atualizar contato'))
      if (type === 'notify') this.trackIncoming(msg)
      if (type !== 'notify' && type !== 'append') continue
      // o que saiu pela API já foi avisado como SEND_MESSAGE
      if (msg.key.fromMe && this.sentIds.has(msg.key.id)) continue
      const isGroup = jid.endsWith('@g.us')
      if (isGroup && this.settings.groupsIgnore) continue
      const data = await this.messageEventData(msg, type)
      data.watched = isGroup && this.watchedGroups.has(jid)
      // conexão que só lê grupos acompanhados: o resto não vai para os eventos (fica só no banco)
      if (!this.onlyWatchedGroups || data.watched) this.emit('MESSAGES_UPSERT', data)
      else this.notify('MESSAGES_UPSERT', data)
      if (type === 'notify') {
        for (const hook of this.manager.messageHooks) {
          Promise.resolve(hook(this, msg, data)).catch(err => logger.warn({ err: err.message, instance: this.name }, 'falha numa integração'))
        }
      }
    }
  }

  /**
   * Corpo do MESSAGES_UPSERT/SEND_MESSAGE: campos planos do Ballys (replyTo, text, mediaUrl...)
   * mais os campos da Evolution (key, pushName, message, messageType, messageTimestamp).
   */
  async messageEventData(msg, type = 'append') {
    const summary = summarizeMessage(msg)
    // mídia: o webhook leva o link para baixar o arquivo pela API (precisa de STORE_MESSAGES)
    const mediaUrl =
      summary.hasMedia && config.storeMessages
        ? `${config.publicUrl.replace(/\/$/, '')}/api/instances/${encodeURIComponent(this.name)}/messages/${encodeURIComponent(summary.id)}/media`
        : null
    const plain = toPlain(msg)
    const data = {
      type,
      ...summary,
      mediaUrl,
      key: plain.key,
      message: plain.message,
      messageTimestamp: Number(plain.messageTimestamp) || null,
      instanceId: this.name,
      source: 'baileys'
    }
    // "Webhook Base64": manda o arquivo junto (pesa no webhook; só use se o destino não consegue baixar pelo mediaUrl)
    if (summary.hasMedia && this.events.webhook?.base64) {
      try {
        const media = await this.downloadFromMessage(msg)
        data.message = { ...data.message, base64: media.buffer.toString('base64') }
      } catch (err) {
        logger.debug({ err: err.message }, 'falha ao anexar base64 no webhook')
      }
    }
    return data
  }

  /** Guarda o nome de quem escreveu (contatos alimentam o status para "todos"). */
  async touchContact(msg, incoming) {
    const jid = msg.key.remoteJid
    if (incoming && msg.pushName && !jid.endsWith('@g.us')) {
      await query(
        `INSERT INTO contacts (instance_name, jid, push_name, phone) VALUES ($1, $2, $3, $4)
         ON CONFLICT (instance_name, jid) DO UPDATE SET push_name = EXCLUDED.push_name, updated_at = now()`,
        [this.name, jid, msg.pushName, summarizeMessage(msg).phone]
      )
    }
  }

  async onContacts(list, key) {
    for (const c of list) {
      if (!c.id) continue
      await query(
        `INSERT INTO contacts (instance_name, jid, name, push_name, verified_name, phone) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (instance_name, jid) DO UPDATE SET
           name = COALESCE(EXCLUDED.name, contacts.name), push_name = COALESCE(EXCLUDED.push_name, contacts.push_name),
           verified_name = COALESCE(EXCLUDED.verified_name, contacts.verified_name), phone = COALESCE(EXCLUDED.phone, contacts.phone), updated_at = now()`,
        [this.name, c.id, c.name || null, c.notify || null, c.verifiedName || null, (c.phoneNumber || c.id).endsWith('@s.whatsapp.net') ? (c.phoneNumber || c.id).split('@')[0] : null]
      )
    }
    if (key) this.emit(key, toPlain(list))
  }

  /**
   * Histórico que chega ao conectar: só os contatos vão para o banco. Conversas e mensagens antigas
   * não são gravadas (ocupariam o banco à toa); seguem apenas nos eventos.
   */
  async onHistory({ chats = [], contacts = [], messages = [] }) {
    await this.onContacts(contacts, null)
    // o histórico pode ser enorme: os eventos levam no máximo 500 itens por lote
    if (contacts.length) this.emit('CONTACTS_SET', toPlain(contacts.slice(0, 500)))
    if (chats.length) this.emit('CHATS_SET', toPlain(chats.slice(0, 500)))
    if (messages.length) this.emit('MESSAGES_SET', toPlain(messages.slice(0, 500)))
    this.refreshCounts().catch(() => {})
  }

  /** Chamada recebida: avisa e, com "Rejeitar chamadas", recusa e responde com a mensagem configurada. */
  async onCall(calls) {
    this.emit('CALL', toPlain(calls))
    if (!this.settings.rejectCall || !this.sock) return
    for (const c of calls) {
      if (c.status !== 'offer') continue
      await this.sock.rejectCall(c.id, c.from).catch(err => logger.warn({ err: err.message }, 'falha ao rejeitar chamada'))
      if (this.settings.msgCall && !c.isGroup) {
        this.send(c.from, { text: this.settings.msgCall }).catch(err => logger.debug({ err: err.message }, 'falha ao responder chamada'))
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
      const revoked = update.message === null || update.messageStubType === WAMessageStubType.REVOKE
      this.emit(revoked ? 'MESSAGES_DELETE' : 'MESSAGES_UPDATE', toPlain({ key, update, keyId: key.id, remoteJid: key.remoteJid, fromMe: key.fromMe, status: update.status ?? null }))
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
    return this.downloadFromMessage(fromPlain(rows[0].payload))
  }

  /**
   * Foto grande do cartão do link de uma mensagem guardada (a que os grupos de ofertas mandam com o link).
   * Devolve o buffer ou null quando a mensagem não tem cartão com foto em alta.
   */
  async downloadLinkThumb(id) {
    if (!config.storeMessages || !id) return null
    const { rows } = await query('SELECT payload FROM messages WHERE instance_name = $1 AND id = $2 LIMIT 1', [this.name, id])
    if (!rows[0]) return null
    const ext = normalizeMessageContent(fromPlain(rows[0].payload).message)?.extendedTextMessage
    if (!ext?.thumbnailDirectPath || !ext?.mediaKey) return null
    const stream = await downloadContentFromMessage({ directPath: ext.thumbnailDirectPath, mediaKey: ext.mediaKey }, 'thumbnail-link')
    const parts = []
    for await (const chunk of stream) parts.push(chunk)
    const buffer = Buffer.concat(parts)
    return buffer.length ? buffer : null
  }

  async downloadFromMessage(msg) {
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
    const chars = Math.min(2000, (this.unreadChars.get(jid) || 0) + (messageText(msg)?.length || 20))
    this.unreadChars.set(jid, chars)
    if (alt) this.unreadChars.set(alt, chars)
    const h = this.timing
    if (this.settings.readMessages) {
      setTimeout(() => this.markChatRead(jid).catch(() => {}), rand(h.autoReadMinMs, h.autoReadMaxMs))
    }
  }

  /** Marca como lidas (tiques azuis) as mensagens recebidas da conversa. */
  async markChatRead(jid) {
    const keys = this.unread.get(jid)
    if (!keys?.length || !this.sock) return 0
    await this.sock.readMessages(keys)
    for (const [chat, list] of this.unread) {
      if (list !== keys) continue
      this.unread.delete(chat)
      this.unreadChars.delete(chat)
    }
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
    if (this.settings.alwaysOnline) return
    const ms = this.timing.offlineAfterMs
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

  /** Canal do WhatsApp pelo link (ou código do convite, ou JID): nome, seguidores e se este número posta nele. */
  async canal(link) {
    const alvo = alvoDoCanal(link)
    if (!alvo) throw httpError(400, 'cole o link do canal (https://whatsapp.com/channel/...)')
    const sock = this.requireOpen()
    let info
    try {
      info = canalInfo(await sock.newsletterMetadata(alvo.tipo, alvo.chave))
    } catch (err) {
      throw httpError(404, `não achei o canal no WhatsApp (${err.message})`)
    }
    if (!info) throw httpError(404, 'não achei esse canal no WhatsApp')
    return info
  }

  /** Cria um canal do WhatsApp com este número como dono. */
  async criarCanal(nome, descricao = '') {
    nome = String(nome || '').trim().slice(0, 100)
    if (!nome) throw httpError(400, 'informe o nome do canal')
    const sock = this.requireOpen()
    let info
    try {
      info = canalInfo(await sock.newsletterCreate(nome, String(descricao || '').trim().slice(0, 2048) || undefined))
    } catch (err) {
      throw httpError(
        502,
        `o WhatsApp não criou o canal (${err.message}). Se este número nunca teve canal, crie o primeiro pelo celular (Atualizações › Canais › Criar canal) e cole o link aqui.`
      )
    }
    if (!info) throw httpError(502, 'o WhatsApp não devolveu o canal criado')
    logger.info({ instance: this.name, canal: info.id }, 'canal criado')
    return { ...info, papel: info.papel || 'OWNER', podePostar: true }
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
          // quem quer entrar pede e um admin aprova
          joinApproval: !!g.joinApprovalMode,
          watched: this.watchedGroups.has(g.id),
          creation: g.creation ? new Date(g.creation * 1000).toISOString() : null
        }
      })
      .sort((a, b) => String(a.subject).localeCompare(String(b.subject)))
  }

  /**
   * Quem pediu para entrar no grupo (só admin vê): jid, número (quando dá para saber), nome que o número conhece,
   * quando pediu e por onde. Mais antigos primeiro.
   */
  async pedidosDeEntrada(jid) {
    if (!/^[\d-]+@g\.us$/.test(jid || '')) throw httpError(400, 'grupo inválido')
    const sock = this.requireOpen()
    let lista
    try {
      lista = (await sock.groupRequestParticipantsList(jid)).map(pedidoDeEntrada)
    } catch (err) {
      throw httpError(err?.output?.statusCode === 403 || /forbidden|not-authorized/i.test(err.message) ? 403 : 502, `não deu para ver os pedidos (${err.message}). Só admin do grupo vê quem pediu para entrar.`)
    }
    for (const p of lista) {
      if (p.numero || !p.jid.endsWith('@lid')) continue
      try {
        const pn = await sock.signalRepository?.lidMapping?.getPNForLID?.(p.jid)
        if (pn) p.numero = String(pn).split('@')[0].split(':')[0]
      } catch {}
    }
    if (lista.length) {
      const { rows } = await query(
        'SELECT jid, phone, COALESCE(name, push_name, verified_name) AS nome FROM contacts WHERE instance_name = $1 AND (jid = ANY($2) OR phone = ANY($3))',
        [this.name, lista.map(p => p.jid), lista.map(p => p.numero).filter(Boolean)]
      ).catch(() => ({ rows: [] }))
      const nomes = new Map()
      for (const r of rows) {
        if (!r.nome) continue
        nomes.set(r.jid, r.nome)
        if (r.phone) nomes.set(r.phone, r.nome)
      }
      for (const p of lista) p.nome = nomes.get(p.jid) || (p.numero && nomes.get(p.numero)) || null
    }
    return lista.sort((a, b) => String(a.pedidoEm || '').localeCompare(String(b.pedidoEm || '')))
  }

  /** Aprova (approve) ou recusa (reject) pedidos para entrar no grupo. */
  async responderPedidos(jid, participantes, acao) {
    if (!['approve', 'reject'].includes(acao)) throw httpError(400, 'acao deve ser approve ou reject')
    const lista = [...new Set((Array.isArray(participantes) ? participantes : []).map(x => String(x || '').trim()).filter(Boolean))].slice(0, 100)
    if (!lista.length) throw httpError(400, 'escolha ao menos um pedido')
    const sock = this.requireOpen()
    const r = await sock.groupRequestParticipantsUpdate(jid, lista, acao)
    groupCache.del(jid)
    this.groupList = null
    return (r || []).map(x => ({ jid: x.jid, ok: String(x.status) === '200', status: String(x.status) }))
  }

  /** Liga ou desliga "aprovar novos participantes" no grupo (precisa ser admin). */
  async aprovacaoDeEntrada(jid, ligar) {
    const sock = this.requireOpen()
    await sock.groupJoinApprovalMode(jid, ligar ? 'on' : 'off')
    groupCache.del(jid)
    this.groupList = null
    return { joinApproval: !!ligar }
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
    if (!(this.wanted && this.paired)) this.requireOpen()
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
      const sock = await this.ready()
      if (jid.endsWith('@g.us')) {
        const meta = await this.groupMetadata(jid)
        const self = this.selfIn(meta, sock)
        if (meta.announce && self && !self.admin) throw httpError(403, `só admins podem mandar mensagem no grupo "${meta.subject}"`)
      }
      const h = this.timing
      // canal do WhatsApp: ninguém vê "digitando" nem "online" lá; quem administra só publica
      const canal = jid.endsWith('@newsletter')
      const humanize = !canal && (opts.presence ?? h.enabled)
      if (humanize) {
        try {
          if (!this.subscribed.has(jid) && !jid.endsWith('@g.us')) {
            await sock.presenceSubscribe(jid)
            this.subscribed.add(jid)
          }
          await this.goOnline(sock)
          // mensagens em sequência (ex.: resposta em vários parágrafos): a conversa já está aberta
          const followUp = Date.now() - (this.lastSentAt.get(jid) || 0) < 25_000
          const reaction = followUp ? rand(300, 1100) : rand(h.reactionMinMs, h.reactionMaxMs)
          await sleep(reaction + (Number(opts.delayMs) || 0))
          if (h.readBeforeReply) {
            // "lê" o que chegou (mensagem longa demora mais), marca como lida e só então digita
            const reading = readingDuration(this.unreadChars.get(jid), h.readingCharsPerSec)
            if (await this.markChatRead(jid)) await sleep(reading)
          }
          await this.simulateTyping(sock, jid, content, opts)
        } catch (err) {
          // presença é enfeite: se falhar, a mensagem ainda sai
          logger.debug({ err: err.message, instance: this.name }, 'falha ao simular presença')
        }
      } else if (opts.delayMs) {
        await sleep(Number(opts.delayMs))
      }
      const live = this.requireOpen()
      const messageId = generateMessageIDV2(live.user?.id)
      this.rememberSent(messageId)
      const sending = content.botoes
        ? this.relayBotoes(live, jid, content.botoes, messageId)
        : live.sendMessage(jid, content, { messageId, ...(opts.quoted ? { quoted: opts.quoted } : {}) })
      const sent = await sending.catch(err => {
        if (isConnectionError(err)) this.reportBroken(live, err)
        throw err
      })
      if (sent) this.messageEventData(sent, 'send').then(d => this.emit('SEND_MESSAGE', d)).catch(() => {})
      if (cold) this.newContacts.add()
      this.knownChats.add(jid)
      this.lastSentAt.set(jid, Date.now())
      if (this.lastSentAt.size > 2000) this.lastSentAt.delete(this.lastSentAt.keys().next().value)
      if (humanize) this.scheduleOffline(sock)
      return sent
    })
  }

  /**
   * Mensagem com botões (a de "Abrir Mercado Livre" / "Clique para Copiar"): foto em cima, o texto e os botões embaixo.
   * botoes = { text, footer?, image?: Buffer, buttons: [{ text, url } | { text, copy }] }.
   * O Baileys não manda botões pelo sendMessage: monta o interactiveMessage (native flow) e manda com o nó "biz",
   * que é o que faz o WhatsApp mostrar os botões em conta comum e em grupo.
   */
  async relayBotoes(live, jid, { text, footer, image, buttons = [] }, messageId) {
    const header = { title: '', subtitle: '', hasMediaAttachment: false }
    if (Buffer.isBuffer(image) && image.length) {
      const { imageMessage } = await prepareWAMessageMedia({ image }, { upload: live.waUploadToServer })
      header.hasMediaAttachment = true
      header.imageMessage = imageMessage
    }
    const nativeButtons = buttons.map(b => b.copy
      ? { name: 'cta_copy', buttonParamsJson: JSON.stringify({ display_text: b.text, id: 'copiar', copy_code: b.copy }) }
      : { name: 'cta_url', buttonParamsJson: JSON.stringify({ display_text: b.text, url: b.url, merchant_url: b.url }) })
    const message = proto.Message.fromObject({
      interactiveMessage: {
        header,
        body: { text: String(text || '') },
        ...(footer ? { footer: { text: String(footer) } } : {}),
        nativeFlowMessage: { buttons: nativeButtons, messageParamsJson: '' }
      },
      messageContextInfo: { deviceListMetadata: {}, deviceListMetadataVersion: 2 }
    })
    const full = generateWAMessageFromContent(jid, message, { userJid: live.user?.id, messageId })
    const additionalNodes = [{
      tag: 'biz',
      attrs: {},
      content: [{ tag: 'interactive', attrs: { type: 'native_flow', v: '1' }, content: [{ tag: 'native_flow', attrs: { v: '9', name: 'mixed' } }] }]
    }]
    // conversa privada: sem este nó o WhatsApp do celular esconde os botões
    if (!jid.endsWith('@g.us')) additionalNodes.push({ tag: 'bot', attrs: { biz_bot: '1' } })
    await live.relayMessage(jid, full.message, { messageId: full.key.id, additionalNodes })
    return full
  }

  rememberSent(id) {
    this.sentIds.add(id)
    if (this.sentIds.size > 1000) this.sentIds.delete(this.sentIds.values().next().value)
  }

/**
   * Posta um status (story). Igual ao sendStatus da Evolution: texto com cor de fundo e fonte,
   * imagem, vídeo ou áudio, para todos os contatos ou uma lista. Passa pela mesma fila e ritmo dos envios.
   */
  /**
   * linkPreview (só no texto): { url, title, description, image (Buffer) } monta o cartão do link como o WhatsApp faz,
   * com a foto em alta (enviada como miniatura de link) e uma miniatura pequena de reserva.
   */
  async sendStatus({ type = 'text', content, caption, backgroundColor, font, allContacts, statusJidList, linkPreview } = {}, { force = false } = {}) {
    // force: a plataforma de afiliados liga o status pela aba Automação
    if (!this.settings.statusEnabled && !force) {
      throw httpError(403, 'postar status está desligado nesta instância: ligue em Configurações › Comportamento › Postar status')
    }
    const sock = this.requireOpen()
    if (!STATUS_TYPES.includes(type)) throw httpError(400, `type deve ser ${STATUS_TYPES.join(', ')}`)
    if (!content) throw httpError(400, type === 'text' ? 'informe o texto em "content"' : 'informe a mídia (URL ou base64) em "content"')
    const jids = new Set((Array.isArray(statusJidList) ? statusJidList : []).map(toJid).filter(j => j.endsWith('@s.whatsapp.net')))
    if (allContacts) {
      const { rows } = await query("SELECT jid FROM contacts WHERE instance_name = $1 AND jid LIKE '%@s.whatsapp.net'", [this.name])
      for (const r of rows) jids.add(r.jid)
      for (const j of this.knownChats) if (j.endsWith('@s.whatsapp.net')) jids.add(j)
    }
    const self = sock.user?.id ? jidNormalizedUser(sock.user.id) : null
    if (self) jids.delete(self)
    if (!jids.size) throw httpError(400, 'ninguém para ver o status: use allContacts: true ou informe statusJidList')
    const list = [...jids].slice(0, config.rateLimit.statusMaxRecipients || undefined)
    // o próprio número entra na lista para o status aparecer também no celular
    if (self) list.push(self)

    let message
    if (type === 'text') message = { text: String(content) }
    else if (type === 'audio') message = { audio: mediaSource(content), ptt: true, mimetype: 'audio/ogg; codecs=opus' }
    else message = { [type]: mediaSource(content), ...(caption ? { caption: String(caption) } : {}) }
    const color = /^#[0-9a-f]{6}$/i.test(backgroundColor || '') ? backgroundColor : '#128c7e'

    return this.sendQueue.run(async () => {
      await this.limiter.acquire()
      const live = await this.ready()
      if (this.timing.enabled) {
        await this.goOnline(live).catch(() => {})
        // escolher a foto ou escrever o status leva alguns segundos
        await sleep(type === 'text' ? typingDuration(String(content), this.timing) : rand(2000, 5000))
      }
      if (type === 'text' && linkPreview?.url) message.linkPreview = await this.buildLinkPreview(live, linkPreview)
      const cartao = cartaoDoLink(message.linkPreview)
      const sent = await live.sendMessage('status@broadcast', message, {
        backgroundColor: color,
        font: Number.isInteger(Number(font)) ? Number(font) : 0,
        statusJidList: list,
        broadcast: true
      })
      await query(
        `INSERT INTO status_posts (instance_name, message_id, type, text, media_url, background_color, recipients)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [this.name, sent?.key?.id || null, type, type === 'text' ? String(content) : caption || null,
          type !== 'text' && /^https?:/i.test(String(content)) ? String(content) : null, type === 'text' ? color : null, list.length - (self ? 1 : 0)]
      ).catch(err => logger.warn({ err: err.message }, 'falha ao registrar status postado'))
      if (this.timing.enabled) this.scheduleOffline(live)
      return { key: sent?.key, recipients: list.length - (self ? 1 : 0), truncated: jids.size > list.length - (self ? 1 : 0), cartao }
    })
  }

  /**
   * Status do GRUPO (o "status" que aparece no grupo com "Adicionado por"): a mensagem vai para o próprio grupo
   * embrulhada em groupStatusMessageV2. Aceita texto (com fundo, fonte e cartão do link) ou foto/vídeo com legenda.
   */
  async sendGroupStatus(groupJid, { type = 'text', content, caption, backgroundColor, font, linkPreview } = {}) {
    const jid = toJid(groupJid)
    if (!jid.endsWith('@g.us')) throw httpError(400, 'o status de grupo precisa do id do grupo (termina em @g.us)')
    if (!['text', 'image', 'video'].includes(type)) throw httpError(400, 'status de grupo aceita texto, foto ou vídeo')
    if (!content) throw httpError(400, 'informe o conteúdo do status')
    this.requireOpen()
    const color = /^#[0-9a-f]{6}$/i.test(backgroundColor || '') ? backgroundColor : '#128c7e'
    return this.sendQueue.run(async () => {
      await this.limiter.acquire()
      const live = await this.ready()
      if (this.timing.enabled) {
        await this.goOnline(live).catch(() => {})
        await sleep(type === 'text' ? typingDuration(String(content), this.timing) : rand(2000, 5000))
      }
      const message = type === 'text'
        ? { text: String(content) }
        : { [type]: mediaSource(content), ...(caption ? { caption: String(caption) } : {}) }
      if (type === 'text' && linkPreview?.url) message.linkPreview = await this.buildLinkPreview(live, linkPreview)
      const cartao = cartaoDoLink(message.linkPreview)
      const inner = await generateWAMessageContent(message, {
        upload: live.waUploadToServer,
        backgroundColor: color,
        font: Number.isInteger(Number(font)) ? Number(font) : 0
      })
      const messageId = generateMessageIDV2(live.user?.id)
      this.rememberSent(messageId)
      const full = generateWAMessageFromContent(jid, {
        messageContextInfo: { messageSecret: randomBytes(32) },
        groupStatusMessageV2: { message: inner }
      }, { userJid: live.user?.id, messageId })
      await live.relayMessage(jid, full.message, { messageId }).catch(err => {
        if (isConnectionError(err)) this.reportBroken(live, err)
        throw err
      })
      await query(
        `INSERT INTO status_posts (instance_name, message_id, type, text, media_url, background_color, recipients)
         VALUES ($1, $2, $3, $4, $5, $6, 0)`,
        [this.name, messageId, `grupo:${type}`, type === 'text' ? String(content) : caption || null,
          type !== 'text' && /^https?:/i.test(String(content)) ? String(content) : null, type === 'text' ? color : null]
      ).catch(err => logger.warn({ err: err.message }, 'falha ao registrar status postado'))
      if (this.timing.enabled) this.scheduleOffline(live)
      return { key: full.key, grupo: jid, recipients: 0, cartao }
    })
  }

  /** Cartão do link pronto para mandar numa mensagem de texto: { text, linkPreview }. */
  async linkPreviewFor(preview) {
    return this.buildLinkPreview(await this.ready(), preview)
  }

  async buildLinkPreview(live, { url, title, description, image }) {
    const info = {
      'canonical-url': url,
      'matched-text': url,
      title: String(title || url).slice(0, 200),
      description: String(description || '').slice(0, 300)
    }
    if (!Buffer.isBuffer(image) || !image.length) return info
    let foto = { buffer: image }
    try {
      foto = await fotoDoCartao(image)
    } catch (err) {
      logger.debug({ err: err.message, instance: this.name }, 'não deu para ajustar a foto do cartão; vai como veio')
    }
    try {
      info.jpegThumbnail = (await extractImageThumb(foto.buffer, 192)).buffer
    } catch (err) {
      logger.debug({ err: err.message, instance: this.name }, 'sem miniatura pequena do link')
    }
    try {
      const media = { image: foto.buffer, ...(foto.width ? { width: foto.width, height: foto.height } : {}) }
      const { imageMessage } = await prepareWAMessageMedia(media, { upload: live.waUploadToServer, mediaTypeOverride: 'thumbnail-link' })
      if (imageMessage) {
        info.highQualityThumbnail = imageMessage
        if (!info.jpegThumbnail && imageMessage.jpegThumbnail) info.jpegThumbnail = Buffer.from(imageMessage.jpegThumbnail)
      }
    } catch (err) {
      logger.warn({ err: err.message, instance: this.name }, 'foto do cartão do link não subiu; vai a miniatura pequena')
      info.erroFoto = err.message
    }
    return info
  }

  async simulateTyping(sock, jid, content, opts) {
    const h = this.timing
    let state = 'composing'
    let ms
    if (content.audio && content.ptt) {
      state = 'recording'
      ms = content.seconds ? content.seconds * 1000 * (0.9 + Math.random() * 0.2) : rand(h.recordingMinMs, h.recordingMaxMs)
    } else {
      const text = content.text ?? content.caption ?? content.botoes?.text ?? ''
      // mídia sem legenda: só o tempo de escolher o arquivo
      ms = text ? typingDuration(text, h) : rand(1000, 2500)
    }
    if (opts.typingMs !== undefined) ms = Number(opts.typingMs) || 0
    if (ms <= 0) return
    // texto longo: digita, para um pouco (pensando) e continua
    for (const step of typingPlan(Math.min(ms, 60_000), { pauses: h.typingPauses && opts.typingMs === undefined, state })) {
      // o "digitando..." some sozinho depois de uns segundos no aparelho do outro lado; renova a cada 10s
      const end = Date.now() + step.ms
      do {
        await sock.sendPresenceUpdate(step.state, jid)
        await sleep(Math.min(10_000, Math.max(0, end - Date.now())))
      } while (Date.now() < end)
    }
    await sock.sendPresenceUpdate('paused', jid)
  }

  /** Fecha o socket sem deslogar (as credenciais continuam salvas). */
  async stop() {
    this.wanted = false
    this.saiDaFila()
    clearTimeout(this.reconnectTimer)
    clearTimeout(this.bloqueioTimer)
    clearTimeout(this.openTimer)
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
    this.wanted = false
    this.paired = false
    this.saiDaFila()
    clearTimeout(this.reconnectTimer)
    clearTimeout(this.bloqueioTimer)
    clearTimeout(this.openTimer)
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
    this.profilePicUrl = null
    await this.setStatus('logged_out')
    this.emit('LOGOUT_INSTANCE', { instance: this.name })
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
    // integrações que reagem a mensagens recebidas (chatbots): (instância, msg, dadosDoEvento) => void
    this.messageHooks = []
    // ouvintes de todos os eventos de todas as conexões: (instância, EVENTO, dados) => void
    this.listeners = []
  }

  findByToken(token) {
    if (!token) return null
    for (const inst of this.instances.values()) if (inst.token === token) return inst
    return null
  }

  async init() {
    const { rows } = await query('SELECT * FROM instances ORDER BY created_at')
    const { rows: logged } = await query(
      "SELECT instance_name FROM auth_state WHERE type = 'creds' AND (value::jsonb -> 'me') IS NOT NULL"
    )
    const withSession = new Set(logged.map(r => r.instance_name))
    const { rows: watched } = await query('SELECT instance_name, group_jid, subject FROM watched_groups')
    const fila = []
    for (const row of rows) {
      const inst = new Instance(this, row)
      for (const w of watched) if (w.instance_name === inst.name) inst.watchedGroups.set(w.group_jid, w.subject)
      this.instances.set(inst.name, inst)
      inst.refreshCounts().catch(() => {})
      if (withSession.has(inst.name) && inst.bloqueado) {
        // bloqueado pelo WhatsApp antes do restart: continua esperando a hora marcada
        inst.wanted = true
        inst.paired = true
        inst.lastError = inst.textoBloqueio()
        if (inst.status !== 'close') await inst.setStatus('close')
        inst.agendaDesbloqueio()
      } else if (withSession.has(inst.name)) {
        // religa sozinho as conexões que já estavam autenticadas antes do restart (em fila, logo abaixo)
        fila.push(inst)
      } else if (inst.status !== 'logged_out' && inst.status !== 'close') {
        await inst.setStatus('close')
      }
    }
    // um de cada vez: todos os números conectando no mesmo segundo, do mesmo IP, chamam a atenção do WhatsApp
    const atrasos = escalonamento(fila.length, config.startupConnectGapSec * 1000)
    await Promise.all(fila.map((inst, i) => inst.religarDepois(atrasos[i])))
    logger.info(
      { total: rows.length, restoring: fila.length, gapSec: config.startupConnectGapSec, ultimoEmSec: Math.round((atrasos.at(-1) || 0) / 1000) },
      'conexões carregadas; religando uma de cada vez'
    )
    // vigia: religa o que sumiu sem aviso e derruba socket meio-aberto (igual ao Planejai)
    clearInterval(this.watchdogTimer)
    this.watchdogTimer = setInterval(() => {
      for (const inst of this.instances.values()) {
        try {
          inst.watchdog()
        } catch (err) {
          logger.warn({ err, instance: inst.name }, 'falha no vigia da conexão')
        }
      }
    }, WA_TIMINGS.watchdogMs)
    this.watchdogTimer.unref?.()
  }

  list() {
    return [...this.instances.values()]
  }

  get(name) {
    return this.instances.get(name)
  }

  /**
   * Cria uma conexão. opts: token, settings, events ({ webhook, websocket }), proxy.
   * webhookUrl/webhookEvents (formato da v1) continuam aceitos.
   */
  async create(name, opts = {}) {
    if (this.instances.has(name)) throw httpError(409, `já existe uma conexão chamada "${name}"`)
    const token = String(opts.token || randomUUID()).toUpperCase()
    if (this.findByToken(token)) throw httpError(409, 'esse token já é usado por outra conexão')
    const eventsInput = { ...(opts.events || {}) }
    if (opts.webhookUrl && !eventsInput.webhook) eventsInput.webhook = { enabled: true, url: opts.webhookUrl, events: opts.webhookEvents || [] }
    const events = normalizeEventsConfig(eventsInput)
    const settings = normalizeSettings(opts.settings || {})
    const { rows } = await query('INSERT INTO instances (name, token, settings, events, proxy) VALUES ($1, $2, $3, $4, $5) RETURNING *', [
      name,
      token,
      settings,
      events,
      opts.proxy || {}
    ])
    const inst = new Instance(this, rows[0])
    this.instances.set(name, inst)
    inst.emit('INSTANCE_CREATE', { instanceName: name })
    return inst
  }

  /** Atualização no formato da v1 (webhook) e o filtro de grupos acompanhados. */
  async update(inst, { webhookUrl, webhookEvents, onlyWatchedGroups }) {
    if (webhookUrl !== undefined || webhookEvents !== undefined) {
      const cur = inst.events.webhook || {}
      const url = webhookUrl !== undefined ? webhookUrl : cur.url
      await this.setEvents(inst, {
        webhook: { enabled: !!url, url: url || '', ...(webhookEvents !== undefined ? { events: webhookEvents || [] } : {}) }
      })
    }
    if (onlyWatchedGroups !== undefined) {
      inst.onlyWatchedGroups = !!onlyWatchedGroups
      await inst.save({ only_watched_groups: inst.onlyWatchedGroups })
    }
    return inst
  }

  async setEvents(inst, input) {
    inst.events = normalizeEventsConfig(input, inst.events)
    await inst.save({ events: inst.events })
    return inst.events
  }

  async setSettings(inst, input) {
    inst.settings = normalizeSettings(input, inst.settings)
    await inst.save({ settings: inst.settings })
    if (inst.sock && inst.status === 'open') {
      if (inst.settings.alwaysOnline) inst.sock.sendPresenceUpdate('available').catch(() => {})
      else inst.scheduleOffline(inst.sock)
    }
    return inst.settings
  }

  async setProxy(inst, input) {
    const p = {
      enabled: !!input.enabled,
      protocol: input.protocol || 'http',
      host: String(input.host || '').trim(),
      port: String(input.port || '').trim(),
      username: String(input.username || '').trim(),
      // senha em branco no painel = manter a atual
      password: input.password === undefined || input.password === '' ? inst.proxy.password || '' : String(input.password)
    }
    if (p.enabled && (!p.host || !p.port)) throw httpError(400, 'informe host e porta do proxy')
    inst.proxy = p
    await inst.save({ proxy: p })
    return p
  }

  async regenerateToken(inst) {
    inst.token = randomUUID().toUpperCase()
    await inst.save({ token: inst.token })
    return inst.token
  }

  async remove(inst) {
    await inst.logout().catch(() => {})
    await query('DELETE FROM instances WHERE name = $1', [inst.name])
    this.instances.delete(inst.name)
    inst.emit('INSTANCE_DELETE', { instanceName: inst.name })
  }

  /** No desligamento do container: fecha os sockets sem deslogar. */
  async shutdown() {
    clearInterval(this.watchdogTimer)
    for (const inst of this.instances.values()) {
      inst.wanted = false
      inst.saiDaFila()
      clearTimeout(inst.openTimer)
      clearTimeout(inst.reconnectTimer)
      clearTimeout(inst.bloqueioTimer)
      clearTimeout(inst.offlineTimer)
      const sock = inst.sock
      inst.sock = null
      if (sock) sock.end(undefined)
    }
  }
}
