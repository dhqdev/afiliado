import { timingSafeEqual } from 'node:crypto'
import { Router } from 'express'
import { config } from '../config.js'
import { query } from '../db.js'
import { INSTANCE_NAME_RE, toJid } from '../utils.js'
import { testWebhook } from '../webhook.js'

const httpError = (status, message) => Object.assign(new Error(message), { status })

function safeEqual(a, b) {
  const ba = Buffer.from(String(a))
  const bb = Buffer.from(String(b))
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

/** Aceita a chave em "apikey: <chave>" ou "Authorization: Bearer <chave>". */
function requireApiKey(req, res, next) {
  const bearer = req.get('authorization')?.replace(/^Bearer\s+/i, '')
  const key = req.get('apikey') || bearer
  if (!key || !safeEqual(key, config.apiKey)) return res.status(401).json({ error: 'API key inválida' })
  next()
}

export function apiRouter(manager) {
  const r = Router()
  r.use(requireApiKey)

  const load = req => {
    const inst = manager.get(req.params.name)
    if (!inst) throw httpError(404, `conexão "${req.params.name}" não encontrada`)
    return inst
  }

  /** Opções de envio aceitas em qualquer rota de mensagem (veja Instance.send). */
  const sendOpts = body => ({
    presence: typeof body.presence === 'boolean' ? body.presence : undefined,
    delayMs: body.delay,
    typingMs: body.typingMs
  })

  // configuração global (sem segredos), para o painel explicar o que está ativo
  r.get('/info', (req, res) => {
    res.json({
      browserName: config.browserName,
      storeMessages: config.storeMessages,
      messagesRetentionDays: config.messagesRetentionDays,
      syncFullHistory: config.syncFullHistory,
      qrMaxAttempts: config.qrMaxAttempts,
      webhook: { global: !!config.webhookUrl, tokenSet: !!config.webhookToken, events: config.webhookEvents },
      humanize: config.humanize,
      rateLimit: config.rateLimit
    })
  })

  // --- conexões ---

  r.get('/instances', (req, res) => {
    res.json(manager.list())
  })

  r.post('/instances', async (req, res) => {
    const { name, webhookUrl, webhookEvents, connect = true, pairingPhone } = req.body || {}
    if (!INSTANCE_NAME_RE.test(name || '')) throw httpError(400, 'nome inválido: use letras, números, "-" ou "_" (até 64)')
    const inst = await manager.create(name, { webhookUrl, webhookEvents })
    if (connect) await inst.connect({ pairingPhone })
    res.status(201).json(inst)
  })

  r.get('/instances/:name', (req, res) => {
    res.json(load(req))
  })

  r.patch('/instances/:name', async (req, res) => {
    const { webhookUrl, webhookEvents } = req.body || {}
    res.json(await manager.update(load(req), { webhookUrl, webhookEvents }))
  })

  r.post('/instances/:name/webhook/test', async (req, res) => {
    const inst = load(req)
    const url = req.body?.url || inst.webhookUrl || config.webhookUrl
    if (!url) throw httpError(400, 'nenhum webhook configurado para testar')
    if (!/^https?:\/\//i.test(url)) throw httpError(400, 'a URL do webhook deve começar com http:// ou https://')
    res.json({ url, ...(await testWebhook(url, inst.name)) })
  })

  r.get('/instances/:name/qr', async (req, res) => {
    const inst = load(req)
    res.json({ status: inst.status, qr: inst.qr, image: await inst.qrImage(), pairingCode: inst.pairingCode })
  })

  r.post('/instances/:name/connect', async (req, res) => {
    const inst = load(req)
    await inst.connect({ pairingPhone: req.body?.pairingPhone })
    res.json(inst)
  })

  r.post('/instances/:name/disconnect', async (req, res) => {
    const inst = load(req)
    await inst.stop()
    res.json(inst)
  })

  r.post('/instances/:name/restart', async (req, res) => {
    const inst = load(req)
    await inst.stop()
    await inst.connect()
    res.json(inst)
  })

  r.post('/instances/:name/logout', async (req, res) => {
    const inst = load(req)
    await inst.logout()
    res.json(inst)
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
    const { number, mediatype = 'image', url, base64, caption, fileName, mimetype, ptt, seconds } = req.body || {}
    if (!['image', 'video', 'audio', 'document'].includes(mediatype)) throw httpError(400, 'mediatype deve ser image, video, audio ou document')
    if (!url && !base64) throw httpError(400, 'informe "url" ou "base64"')
    const media = url ? { url } : Buffer.from(base64, 'base64')
    const content = { [mediatype]: media }
    if (caption && mediatype !== 'audio') content.caption = caption
    if (mimetype) content.mimetype = mimetype
    if (mediatype === 'document') {
      content.fileName = fileName || 'arquivo'
      content.mimetype = mimetype || 'application/octet-stream'
    }
    if (mediatype === 'audio') {
      // áudio de voz (ptt) só toca como "gravado na hora" se for OGG/Opus; por padrão, OGG vira ptt
      const isOgg = /ogg|opus/i.test(mimetype || '') || /\.(ogg|opus)(\?|$)/i.test(url || '')
      content.ptt = ptt === undefined ? isOgg : !!ptt
      content.mimetype = mimetype || (content.ptt || isOgg ? 'audio/ogg; codecs=opus' : 'audio/mp4')
      if (Number(seconds) > 0) content.seconds = Math.round(Number(seconds))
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
  // padrão: o arquivo em si; ?format=base64 devolve JSON (útil para Typebot, IA, Chatwoot)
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
