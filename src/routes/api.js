import { Router } from 'express'
import { authMiddleware, canAccess, donoDe, requireGlobal } from '../auth.js'
import {
  BOT_TYPES,
  OPTIONS,
  TRIGGER_OPERATORS,
  TRIGGER_TYPES,
  changeSessionStatus,
  defaultOptions,
  deleteBot,
  listBots,
  listSessions,
  saveBot,
  startBot
} from '../chatbots/engine.js'
import { config } from '../config.js'
import { query } from '../db.js'
import { DEFAULT_EVENTS, EVENTS } from '../events.js'
import { mediaContent } from '../messages.js'
import { stats } from '../operations.js'
import { PROXY_PROTOCOLS, publicProxy, testProxy } from '../proxy.js'
import { wsClients } from '../transports/websocket.js'
import { INSTANCE_NAME_RE, toJid } from '../utils.js'
import { testWebhook } from '../webhook.js'
import { saveUpdateWebhook, systemInfo, triggerUpdate } from '../system.js'
import { PACE_PRESETS, TIMING_FIELDS, effectiveTiming } from '../humanizer.js'

const httpError = (status, message) => Object.assign(new Error(message), { status })

// clientes do white label (limite de números do plano); ligado no boot por apiRouter
let clientesRef = null

/** Webhook, proxy e afins: o cliente do white label não mexe (o servidor faria pedidos para onde ele mandasse). */
function soDono(req) {
  if (req.auth?.cliente) throw httpError(403, 'só o dono da plataforma ajusta isso')
}

export function apiRouter(manager, clientes = null) {
  clientesRef = clientes
  const r = Router()
  r.use(authMiddleware(manager))

  const load = req => {
    const inst = manager.get(req.params.name)
    if (!inst || !canAccess(req, req.params.name)) throw httpError(404, `conexão "${req.params.name}" não encontrada`)
    return inst
  }
  // o token do número só aparece para o dono da plataforma (número de cliente não entra pelo token)
  const view = inst => inst.view({ token: inst.clienteId == null })

  /** Opções de envio aceitas em qualquer rota de mensagem (veja Instance.send). */
  const sendOpts = body => ({
    presence: typeof body.presence === 'boolean' ? body.presence : undefined,
    delayMs: body.delay,
    typingMs: body.typingMs
  })

  // configuração global (sem segredos) e os catálogos que o painel usa para montar e explicar as telas
  r.get('/info', (req, res) => {
    res.json({
      auth: req.auth.global ? 'global' : req.auth.cliente ? 'cliente' : 'instance',
      ...(req.auth.cliente ? { cliente: req.auth.cliente, vencido: !!req.auth.vencido } : {}),
      publicUrl: config.publicUrl,
      events: EVENTS,
      defaultEvents: DEFAULT_EVENTS,
      bots: { types: BOT_TYPES, options: OPTIONS, defaults: defaultOptions(), triggerTypes: TRIGGER_TYPES, triggerOperators: TRIGGER_OPERATORS },
      proxyProtocols: PROXY_PROTOCOLS,
      websocket: { path: '/ws', clients: wsClients() },
      browserName: config.browserName,
      storeMessages: config.storeMessages,
      messagesRetentionDays: config.messagesRetentionDays,
      syncFullHistory: config.syncFullHistory,
      qrMaxAttempts: config.qrMaxAttempts,
      webhook: { global: !!config.webhookUrl, tokenSet: !!config.webhookToken, events: config.webhookEvents },
      humanize: config.humanize,
      paces: Object.fromEntries(Object.entries(PACE_PRESETS).map(([k, p]) => [k, { label: p.label, desc: p.desc, values: effectiveTiming(config.humanize, { pace: k }) }])),
      timingFields: TIMING_FIELDS,
      statusMaxRecipients: config.rateLimit.statusMaxRecipients,
      rateLimit: config.rateLimit
    })
  })

  // --- versão e atualização (botão "Atualizar" do painel) ---
  r.get('/system', async (req, res) => {
    requireGlobal(req)
    res.json(await systemInfo(req.query.refresh === '1'))
  })
  r.put('/system', async (req, res) => {
    requireGlobal(req)
    await saveUpdateWebhook(req.body?.updateWebhookUrl)
    res.json(await systemInfo())
  })
  r.post('/system/update', async (req, res) => {
    requireGlobal(req)
    res.json(await triggerUpdate())
  })

  // --- conexões ---

  // painel: cada um vê os seus números (o dono, os que não são de cliente; ?todos=1 mostra todos)
  r.get('/instances', (req, res) => {
    const dono = donoDe(req)
    const todos = req.auth.global && req.query.todos === '1'
    res.json(manager.list().filter(i => canAccess(req, i.name) && (todos || req.auth.instance || i.clienteId === dono)).map(view))
  })

  r.post('/instances', async (req, res) => {
    // o cliente cria números até o limite do plano dele; o resto, só a chave global
    if (!req.auth.cliente) requireGlobal(req)
    const body = req.body || {}
    const { name, connect = true, pairingPhone, settings } = body
    if (!INSTANCE_NAME_RE.test(name || '')) throw httpError(400, 'nome inválido: use letras, números, "-" ou "_" (até 64)')
    let extra = { webhookUrl: body.webhookUrl, webhookEvents: body.webhookEvents, token: body.token, events: body.events, proxy: body.proxy }
    if (req.auth.cliente) {
      const c = clientesRef?.get(req.auth.cliente)
      const limite = c ? clientesRef.limiteDe(c) : 0
      if (manager.list().filter(i => i.clienteId === req.auth.cliente).length >= limite) {
        throw httpError(403, `o seu plano permite ${limite} número${limite === 1 ? '' : 's'}: fale com o suporte para aumentar`)
      }
      // cliente não escolhe token, webhook nem proxy
      extra = { clienteId: req.auth.cliente }
    }
    const inst = await manager.create(name, { ...extra, settings })
    if (connect) await inst.connect({ pairingPhone })
    res.status(201).json(view(inst))
  })

  r.get('/instances/:name', (req, res) => {
    res.json(view(load(req)))
  })

  r.patch('/instances/:name', async (req, res) => {
    const { webhookUrl, webhookEvents, onlyWatchedGroups } = req.body || {}
    if (webhookUrl !== undefined || webhookEvents !== undefined) soDono(req)
    res.json(view(await manager.update(load(req), { webhookUrl, webhookEvents, onlyWatchedGroups })))
  })

  r.post('/instances/:name/token', async (req, res) => {
    requireGlobal(req)
    res.json({ token: await manager.regenerateToken(load(req)) })
  })

  r.get('/instances/:name/stats', async (req, res) => res.json(await stats(load(req))))

  // --- configurações (aba Configurações › Comportamento) ---
  r.get('/instances/:name/settings', (req, res) => res.json(load(req).settings))
  r.put('/instances/:name/settings', async (req, res) => res.json(await manager.setSettings(load(req), req.body || {})))

  // --- status (stories) ---
  r.get('/instances/:name/status', async (req, res) => {
    const { rows } = await query(
      `SELECT id, message_id, type, text, media_url, background_color, recipients, created_at
       FROM status_posts WHERE instance_name = $1 ORDER BY created_at DESC LIMIT 30`,
      [load(req).name]
    )
    res.json(rows)
  })
  r.post('/instances/:name/status', async (req, res) => res.status(201).json(await load(req).sendStatus(req.body || {})))

  // --- eventos: webhook e WebSocket ---
  r.get('/instances/:name/events', (req, res) => res.json(load(req).events))
  r.put('/instances/:name/events', async (req, res) => {
    soDono(req)
    res.json(await manager.setEvents(load(req), req.body || {}))
  })

  r.post('/instances/:name/webhook/test', async (req, res) => {
    soDono(req)
    const inst = load(req)
    const url = req.body?.url || inst.webhookUrl || config.webhookUrl
    if (!url) throw httpError(400, 'nenhum webhook configurado para testar')
    if (!/^https?:\/\//i.test(url)) throw httpError(400, 'a URL do webhook deve começar com http:// ou https://')
    res.json({ url, ...(await testWebhook(url, inst.name, req.body?.headers || inst.events.webhook?.headers)) })
  })

  // --- proxy ---
  r.get('/instances/:name/proxy', (req, res) => res.json(publicProxy(load(req).proxy)))
  r.put('/instances/:name/proxy', async (req, res) => {
    soDono(req)
    res.json(publicProxy(await manager.setProxy(load(req), req.body || {})))
  })
  r.post('/instances/:name/proxy/test', async (req, res) => {
    soDono(req)
    const inst = load(req)
    const input = { ...inst.proxy, ...(req.body || {}) }
    if (!req.body?.password) input.password = inst.proxy.password
    res.json(await testProxy(input))
  })

  // --- chatbots ---
  r.get('/instances/:name/bots', async (req, res) => res.json(await listBots(load(req).name, req.query.type)))
  // bots chamam endereços de fora (n8n, OpenAI): só o dono da plataforma configura
  r.post('/instances/:name/bots', async (req, res) => {
    soDono(req)
    res.status(201).json(await saveBot(load(req).name, req.body || {}))
  })
  r.put('/instances/:name/bots/:id', async (req, res) => {
    soDono(req)
    res.json(await saveBot(load(req).name, req.body || {}, Number(req.params.id)))
  })
  r.delete('/instances/:name/bots/:id', async (req, res) => {
    await deleteBot(load(req).name, Number(req.params.id))
    res.status(204).end()
  })
  r.get('/instances/:name/bot-sessions', async (req, res) => res.json(await listSessions(load(req).name, Number(req.query.botId) || null)))
  r.post('/instances/:name/bot-sessions', async (req, res) => {
    res.json(await changeSessionStatus(load(req).name, toJid(req.body?.remoteJid), req.body?.status))
  })
  r.post('/instances/:name/bots/:id/start', async (req, res) => {
    const inst = load(req)
    const jid = await inst.resolveRecipient(req.body?.number || req.body?.remoteJid)
    res.status(201).json(await startBot(inst, Number(req.params.id), jid, req.body?.text || ''))
  })

  r.get('/instances/:name/openai-creds', async (req, res) => {
    const { rows } = await query('SELECT id, name, created_at FROM openai_creds WHERE instance_name = $1 ORDER BY id', [load(req).name])
    res.json(rows)
  })
  r.post('/instances/:name/openai-creds', async (req, res) => {
    const inst = load(req)
    const { name, apiKey } = req.body || {}
    if (!name || !apiKey) throw httpError(400, 'informe um nome e a chave')
    const { rows } = await query('INSERT INTO openai_creds (instance_name, name, api_key) VALUES ($1, $2, $3) RETURNING id, name, created_at', [inst.name, name, apiKey])
    res.status(201).json(rows[0])
  })
  r.delete('/instances/:name/openai-creds/:id', async (req, res) => {
    const inst = load(req)
    const { rows } = await query("SELECT 1 FROM bots WHERE instance_name = $1 AND type = 'openai' AND (config->>'credsId')::int = $2 LIMIT 1", [inst.name, Number(req.params.id)])
    if (rows.length) throw httpError(409, 'essa credencial está em uso por um bot')
    await query('DELETE FROM openai_creds WHERE id = $1 AND instance_name = $2', [Number(req.params.id), inst.name])
    res.status(204).end()
  })

  r.get('/instances/:name/qr', async (req, res) => {
    const inst = load(req)
    res.json({ status: inst.status, qr: inst.qr, image: await inst.qrImage(), pairingCode: inst.pairingCode })
  })

  r.post('/instances/:name/connect', async (req, res) => {
    const inst = load(req)
    await inst.connect({ pairingPhone: req.body?.pairingPhone })
    res.json(view(inst))
  })

  r.post('/instances/:name/disconnect', async (req, res) => {
    const inst = load(req)
    await inst.stop()
    res.json(view(inst))
  })

  r.post('/instances/:name/restart', async (req, res) => {
    const inst = load(req)
    await inst.stop()
    await inst.connect()
    res.json(view(inst))
  })

  r.post('/instances/:name/logout', async (req, res) => {
    const inst = load(req)
    await inst.logout()
    res.json(view(inst))
  })

  r.delete('/instances/:name', async (req, res) => {
    await manager.remove(load(req))
    res.status(204).end()
  })

  // --- mensagens ---

  r.post('/instances/:name/messages/text', async (req, res) => {
    const inst = load(req)
    inst.requireOpen()
    const { number, text } = req.body || {}
    if (!text) throw httpError(400, 'informe "text"')
    const jid = await inst.resolveRecipient(number)
    const sent = await inst.send(jid, { text }, sendOpts(req.body))
    res.status(201).json({ id: sent?.key?.id, to: jid })
  })

  r.post('/instances/:name/messages/media', async (req, res) => {
    const inst = load(req)
    inst.requireOpen()
    const { number, url, base64, mediaMessageId, mediaInstance } = req.body || {}
    let content
    if (mediaMessageId) {
      // reaproveita a mídia de uma mensagem gravada (ex.: a foto de uma oferta recebida em outro grupo),
      // inclusive de outra conexão: a automação não precisa baixar nem guardar o arquivo
      if (mediaInstance && mediaInstance !== req.params.name) requireGlobal(req)
      const source = manager.get(mediaInstance || req.params.name)
      if (!source) throw httpError(404, `conexão "${mediaInstance}" não encontrada`)
      const stored = await source.downloadMedia(mediaMessageId)
      if (!['image', 'video', 'audio', 'document'].includes(stored.mediaType)) throw httpError(400, `a mídia da mensagem é ${stored.mediaType}, não dá para reenviar`)
      content = mediaContent({
        ...req.body,
        url: undefined,
        base64: undefined,
        media: stored.buffer,
        mediatype: stored.mediaType,
        mimetype: req.body.mimetype || stored.mimetype,
        fileName: req.body.fileName || stored.fileName
      })
    } else {
      if (!url && !base64) throw httpError(400, 'informe "url", "base64" ou "mediaMessageId"')
      content = mediaContent(req.body)
    }
    const jid = await inst.resolveRecipient(number)
    const sent = await inst.send(jid, content, sendOpts(req.body))
    res.status(201).json({ id: sent?.key?.id, to: jid })
  })

  r.get('/instances/:name/messages', async (req, res) => {
    const inst = load(req)
    const limit = Math.min(Number(req.query.limit) || 50, 500)
    const params = [inst.name, limit]
    let where = 'instance_name = $1'
    if (req.query.jid || req.query.number) {
      params.push(toJid(req.query.jid || req.query.number))
      where += ` AND remote_jid = $${params.length}`
    }
    const { rows } = await query(
      `SELECT remote_jid, id, from_me, participant, push_name, message_type, text, status, message_timestamp
       ${req.query.full === 'true' ? ', payload' : ''}
       FROM messages WHERE ${where} ORDER BY message_timestamp DESC NULLS LAST LIMIT $2`,
      params
    )
    res.json(rows)
  })

  // baixa a mídia de uma mensagem recebida/enviada (o webhook manda esse link em data.mediaUrl)
  // padrão: o arquivo em si; ?format=base64 devolve JSON (útil para n8n e IA)
  r.get('/instances/:name/messages/:id/media', async (req, res) => {
    const media = await load(req).downloadMedia(req.params.id)
    if (req.query.format === 'base64') {
      return res.json({ mimetype: media.mimetype, fileName: media.fileName, mediaType: media.mediaType, base64: media.buffer.toString('base64') })
    }
    res.set('content-type', media.mimetype.split(';')[0])
    if (media.fileName) res.attachment(media.fileName)
    res.send(media.buffer)
  })

  r.post('/instances/:name/chats/read', async (req, res) => {
    const inst = load(req)
    inst.requireOpen()
    const jid = await inst.resolveRecipient(req.body?.number)
    res.json({ to: jid, read: await inst.markChatRead(jid) })
  })

  r.post('/instances/:name/presence', async (req, res) => {
    const inst = load(req)
    const sock = inst.requireOpen()
    const { number, presence } = req.body || {}
    const allowed = ['available', 'unavailable', 'composing', 'recording', 'paused']
    if (!allowed.includes(presence)) throw httpError(400, `presence deve ser ${allowed.join(', ')}`)
    if (presence === 'available' || presence === 'unavailable') {
      await sock.sendPresenceUpdate(presence)
      inst.online = presence === 'available'
      if (inst.online) inst.scheduleOffline(sock)
      return res.json({ presence })
    }
    const jid = await inst.resolveRecipient(number)
    await sock.sendPresenceUpdate(presence, jid)
    res.json({ presence, to: jid })
  })

  // grupos de que o número participa (id para usar em "number", nome, se é admin e se pode mandar)
  r.get('/instances/:name/groups', async (req, res) => {
    res.json(await load(req).listGroups({ refresh: req.query.refresh === 'true' }))
  })

  // grupos acompanhados (fontes de oferta etc.); funciona mesmo com a conexão desligada
  r.get('/instances/:name/groups/watched', (req, res) => {
    const inst = load(req)
    res.json([...inst.watchedGroups].map(([id, subject]) => ({ id, subject })))
  })

  r.put('/instances/:name/groups/watched/:jid', async (req, res) => {
    const inst = load(req)
    await inst.watchGroup(req.params.jid, req.body?.subject)
    res.json({ id: req.params.jid, subject: inst.watchedGroups.get(req.params.jid), watched: true })
  })

  r.delete('/instances/:name/groups/watched/:jid', async (req, res) => {
    await load(req).unwatchGroup(req.params.jid)
    res.status(204).end()
  })

  r.post('/instances/:name/check-numbers', async (req, res) => {
    const sock = load(req).requireOpen()
    const numbers = req.body?.numbers
    if (!Array.isArray(numbers) || !numbers.length) throw httpError(400, 'informe "numbers" (lista)')
    // checagem em massa é um sinal forte de lista comprada/disparo; limite por chamada
    const max = config.rateLimit.checkNumbersMax
    if (max && numbers.length > max) throw httpError(400, `no máximo ${max} números por chamada`)
    const results = await sock.onWhatsApp(...numbers.map(n => String(n).replace(/\D/g, '')))
    res.json(results || [])
  })

  return r
}
