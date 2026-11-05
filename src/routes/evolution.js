// Rotas no mesmo formato da Evolution API v2 (mesmos caminhos, corpo e cabeçalho "apikey").
// Quem já usa a Evolution (nós do n8n, Typebot, scripts) troca só a URL base e a chave.
import { Router } from 'express'
import { authMiddleware, canAccess, requireGlobal } from '../auth.js'
import { BOT_TYPES, changeSessionStatus, deleteBot, listBots, listSessions, saveBot, startBot } from '../chatbots/engine.js'
import { chatwootWebhook, publicChatwoot, setChatwoot } from '../chatwoot.js'
import { query } from '../db.js'
import { EVENT_KEYS } from '../events.js'
import {
  contactContent,
  locationContent,
  mediaContent,
  pollContent,
  reactionContent,
  stickerContent,
  voiceContent
} from '../messages.js'
import {
  archiveChat,
  blockStatus,
  deleteForEveryone,
  findChats,
  findContacts,
  findMessages,
  markRead,
  profilePicture,
  stats,
  storedMessage
} from '../operations.js'
import { publicProxy } from '../proxy.js'
import { INSTANCE_NAME_RE, sleep, toJid, toPlain } from '../utils.js'

const httpError = (status, message) => Object.assign(new Error(message), { status })
const STATE = s => (s === 'open' ? 'open' : s === 'qr' || s === 'connecting' ? 'connecting' : 'close')

/** Espera o primeiro QR (ou a conexão abrir) por até ms. */
async function waitForQr(inst, ms = 15_000) {
  const end = Date.now() + ms
  while (Date.now() < end && !inst.qr && !inst.pairingCode && inst.status !== 'open' && inst.status !== 'close') await sleep(250)
}

async function qrResponse(inst) {
  if (inst.status === 'open') return { instance: { instanceName: inst.name, state: 'open' } }
  return { pairingCode: inst.pairingCode, code: inst.qr, base64: await inst.qrImage(), count: inst.qrAttempts }
}

function evoInstance(inst, withToken) {
  return {
    id: inst.name,
    name: inst.name,
    connectionStatus: STATE(inst.status),
    ownerJid: inst.phone ? `${inst.phone}@s.whatsapp.net` : null,
    profileName: inst.profileName,
    profilePicUrl: inst.profilePicUrl,
    integration: 'WHATSAPP-BAILEYS',
    number: inst.phone,
    ...(withToken ? { token: inst.token } : {}),
    clientName: 'ballys',
    disconnectionReasonCode: null,
    disconnectionObject: inst.lastError,
    createdAt: inst.createdAt,
    Setting: inst.settings,
    _count: { Contact: inst.counts.contacts, Chat: inst.counts.chats }
  }
}

export function evolutionRouter(manager) {
  const r = Router()

  // webhook que o Chatwoot chama (o Chatwoot não manda cabeçalho: o token da conexão vai na URL)
  r.post('/chatwoot/webhook/:instance', async (req, res) => {
    const inst = manager.get(req.params.instance)
    if (!inst || req.query.token !== inst.token) return res.status(401).json({ error: 'token inválido' })
    res.json(await chatwootWebhook(inst, req.body || {}))
  })

  const auth = authMiddleware(manager)
  const load = req => {
    const inst = manager.get(req.params.instance)
    if (!inst || !canAccess(req, req.params.instance)) throw httpError(404, `The "${req.params.instance}" instance does not exist`)
    return inst
  }
  const sendOpts = async (inst, body) => {
    const opts = {}
    if (Number(body.delay) > 0) opts.typingMs = Number(body.delay)
    const quotedId = body.quoted?.key?.id
    if (quotedId) {
      const q = await storedMessage(inst, quotedId)
      if (q) opts.quoted = q
    }
    return opts
  }
  const withMentions = async (inst, jid, content, body) => {
    if (body.mentionsEveryOne && jid.endsWith('@g.us')) {
      const meta = await inst.requireOpen().groupMetadata(jid)
      content.mentions = meta.participants.map(p => p.id)
    } else if (Array.isArray(body.mentioned) && body.mentioned.length) {
      content.mentions = body.mentioned.map(toJid)
    }
    return content
  }
  const sendWith = build => async (req, res) => {
    const inst = load(req)
    inst.requireOpen()
    const body = req.body || {}
    const jid = await inst.resolveRecipient(body.number)
    const content = await withMentions(inst, jid, build(body), body)
    const sent = await inst.send(jid, content, await sendOpts(inst, body))
    res.status(201).json(toPlain(sent))
  }

  // --- instância ---

  r.post('/instance/create', auth, async (req, res) => {
    requireGlobal(req)
    const b = req.body || {}
    const name = b.instanceName
    if (!INSTANCE_NAME_RE.test(name || '')) throw httpError(400, 'instanceName inválido: use letras, números, "-" ou "_" (até 64)')
    const settings = {}
    for (const k of ['rejectCall', 'msgCall', 'groupsIgnore', 'alwaysOnline', 'readMessages', 'readStatus', 'syncFullHistory']) if (b[k] !== undefined) settings[k] = b[k]
    const events = {}
    if (b.webhook?.url) events.webhook = { enabled: b.webhook.enabled ?? true, ...b.webhook }
    if (b.websocket) events.websocket = b.websocket
    if (b.rabbitmq) events.rabbitmq = b.rabbitmq
    const proxy = b.proxyHost ? { enabled: true, host: b.proxyHost, port: b.proxyPort, protocol: b.proxyProtocol, username: b.proxyUsername, password: b.proxyPassword } : {}
    const inst = await manager.create(name, { token: b.token, settings, events, proxy })
    if (b.chatwootUrl) {
      await setChatwoot(inst, {
        enabled: true,
        url: b.chatwootUrl,
        accountId: b.chatwootAccountId,
        token: b.chatwootToken,
        nameInbox: b.chatwootNameInbox,
        signMsg: b.chatwootSignMsg,
        reopenConversation: b.chatwootReopenConversation,
        conversationPending: b.chatwootConversationPending,
        autoCreate: b.chatwootAutoCreate ?? true
      }).catch(err => (inst.lastError = `Chatwoot: ${err.message}`))
    }
    let qrcode = null
    if (b.qrcode || b.number) {
      await inst.connect({ pairingPhone: b.number })
      await waitForQr(inst)
      qrcode = await qrResponse(inst)
    }
    res.status(201).json({
      instance: { instanceName: inst.name, instanceId: inst.name, integration: 'WHATSAPP-BAILEYS', status: STATE(inst.status) },
      hash: inst.token,
      webhook: inst.events.webhook || {},
      websocket: inst.events.websocket || {},
      rabbitmq: inst.events.rabbitmq || {},
      settings: inst.settings,
      ...(qrcode ? { qrcode } : {})
    })
  })

  r.get('/instance/fetchInstances', auth, (req, res) => {
    const name = req.query.instanceName
    const list = manager.list().filter(i => canAccess(req, i.name) && (!name || i.name === name))
    res.json(list.map(i => evoInstance(i, true)))
  })

  r.get('/instance/connect/:instance', auth, async (req, res) => {
    const inst = load(req)
    if (inst.status !== 'open') {
      await inst.connect({ pairingPhone: req.query.number })
      await waitForQr(inst)
    }
    res.json(await qrResponse(inst))
  })

  r.get('/instance/connectionState/:instance', auth, (req, res) => {
    const inst = load(req)
    res.json({ instance: { instanceName: inst.name, state: STATE(inst.status) } })
  })

  r.post('/instance/restart/:instance', auth, async (req, res) => {
    const inst = load(req)
    await inst.stop()
    await inst.connect()
    res.json({ instance: { instanceName: inst.name, state: STATE(inst.status) } })
  })

  r.delete('/instance/logout/:instance', auth, async (req, res) => {
    await load(req).logout()
    res.json({ status: 'SUCCESS', error: false, response: { message: 'Instance logged out' } })
  })

  r.delete('/instance/delete/:instance', auth, async (req, res) => {
    await manager.remove(load(req))
    res.json({ status: 'SUCCESS', error: false, response: { message: 'Instance deleted' } })
  })

  r.post('/instance/setPresence/:instance', auth, async (req, res) => {
    const inst = load(req)
    const presence = req.body?.presence
    if (!['available', 'unavailable'].includes(presence)) throw httpError(400, 'presence deve ser available ou unavailable')
    await inst.requireOpen().sendPresenceUpdate(presence)
    inst.online = presence === 'available'
    res.json({ presence })
  })

  // --- configurações, eventos, proxy ---

  r.post('/settings/set/:instance', auth, async (req, res) => {
    res.status(201).json({ settings: { instanceName: req.params.instance, settings: await manager.setSettings(load(req), req.body || {}) } })
  })
  r.get('/settings/find/:instance', auth, (req, res) => res.json(load(req).settings))

  for (const kind of ['webhook', 'websocket', 'rabbitmq']) {
    r.post(`/${kind}/set/:instance`, auth, async (req, res) => {
      const inst = load(req)
      const input = req.body?.[kind] || req.body || {}
      const events = await manager.setEvents(inst, { [kind]: input })
      res.status(201).json(events[kind])
    })
    r.get(`/${kind}/find/:instance`, auth, (req, res) => res.json(load(req).events[kind] || { enabled: false, events: [] }))
  }

  r.post('/proxy/set/:instance', auth, async (req, res) => {
    res.status(201).json(publicProxy(await manager.setProxy(load(req), req.body || {})))
  })
  r.get('/proxy/find/:instance', auth, (req, res) => res.json(publicProxy(load(req).proxy)))

  // --- mensagens ---

  r.post('/message/sendText/:instance', auth, sendWith(b => {
    if (!b.text) throw httpError(400, 'informe "text"')
    return { text: b.text, ...(b.linkPreview === false ? { linkPreview: null } : {}) }
  }))
  r.post('/message/sendMedia/:instance', auth, sendWith(b => mediaContent(b)))
  r.post('/message/sendWhatsAppAudio/:instance', auth, sendWith(b => voiceContent(b)))
  r.post('/message/sendPtv/:instance', auth, sendWith(b => ({ video: mediaContent({ mediatype: 'video', media: b.video }).video, ptv: true })))
  r.post('/message/sendSticker/:instance', auth, sendWith(b => stickerContent(b)))
  r.post('/message/sendLocation/:instance', auth, sendWith(b => locationContent(b)))
  r.post('/message/sendContact/:instance', auth, sendWith(b => contactContent(b.contact)))
  r.post('/message/sendPoll/:instance', auth, sendWith(b => pollContent(b)))
  r.post('/message/sendStatus/:instance', auth, async (req, res) => {
    const out = await load(req).sendStatus(req.body || {})
    res.status(201).json({ key: out.key, status: 'PENDING', recipients: out.recipients })
  })
  r.post('/message/sendReaction/:instance', auth, async (req, res) => {
    const inst = load(req)
    const { key, reaction } = req.body || {}
    const content = reactionContent(key, reaction)
    const sent = await inst.send(key.remoteJid, content, { presence: false })
    res.status(201).json(toPlain(sent))
  })

  // --- conversas ---

  r.post('/chat/whatsappNumbers/:instance', auth, async (req, res) => {
    const inst = load(req)
    const sock = inst.requireOpen()
    const numbers = req.body?.numbers
    if (!Array.isArray(numbers) || !numbers.length) throw httpError(400, 'informe "numbers" (lista)')
    const results = await sock.onWhatsApp(...numbers.map(n => String(n).replace(/\D/g, '')))
    res.json((results || []).map(x => ({ exists: !!x.exists, jid: x.jid, number: x.jid?.split('@')[0] })))
  })
  r.post('/chat/markMessageAsRead/:instance', auth, async (req, res) => res.status(201).json(await markRead(load(req), req.body?.readMessages)))
  r.post('/chat/archiveChat/:instance', auth, async (req, res) => {
    const b = req.body || {}
    const jid = b.chat || b.lastMessage?.key?.remoteJid
    if (!jid) throw httpError(400, 'informe "chat"')
    res.status(201).json(await archiveChat(load(req), toJid(jid), b.archive ?? true))
  })
  r.delete('/chat/deleteMessageForEveryone/:instance', auth, async (req, res) => res.json(await deleteForEveryone(load(req), req.body || {})))
  r.post('/chat/fetchProfilePictureUrl/:instance', auth, async (req, res) => res.json(await profilePicture(load(req), req.body?.number)))
  r.post('/chat/getBase64FromMediaMessage/:instance', auth, async (req, res) => {
    const id = req.body?.message?.key?.id
    if (!id) throw httpError(400, 'informe message.key.id')
    const m = await load(req).downloadMedia(id)
    res.json({ mediaType: m.mediaType, fileName: m.fileName, mimetype: m.mimetype, base64: m.buffer.toString('base64') })
  })
  r.post('/chat/sendPresence/:instance', auth, async (req, res) => {
    const inst = load(req)
    const sock = inst.requireOpen()
    const { number, presence = 'composing', delay = 3000 } = req.body || {}
    if (!['composing', 'recording', 'paused', 'available', 'unavailable'].includes(presence)) throw httpError(400, 'presence inválida')
    const jid = await inst.resolveRecipient(number)
    await sock.sendPresenceUpdate(presence, jid)
    if (['composing', 'recording'].includes(presence) && Number(delay) > 0) {
      await sleep(Math.min(Number(delay), 60_000))
      await sock.sendPresenceUpdate('paused', jid)
    }
    res.status(201).json({ presence, to: jid })
  })
  r.post('/chat/updateBlockStatus/:instance', auth, async (req, res) => res.status(201).json(await blockStatus(load(req), req.body?.number, req.body?.status)))
  r.post('/chat/findContacts/:instance', auth, async (req, res) => {
    const where = req.body?.where || {}
    res.json(await findContacts(load(req), { jid: where.remoteJid || where.id, search: where.pushName, limit: req.body?.limit, offset: req.body?.offset }))
  })
  r.post('/chat/findChats/:instance', auth, async (req, res) => res.json(await findChats(load(req), { limit: req.body?.limit, offset: req.body?.offset })))
  r.post('/chat/findMessages/:instance', auth, async (req, res) => {
    const b = req.body || {}
    const lim = Number(b.offset) || 50
    const pg = Math.max(1, Number(b.page) || 1)
    const records = await findMessages(load(req), { jid: b.where?.key?.remoteJid, limit: lim, offset: (pg - 1) * lim, full: true })
    res.json({ messages: { currentPage: pg, records: records.map(r => r.payload ?? r) } })
  })
  r.post('/chat/updateProfileName/:instance', auth, async (req, res) => {
    await load(req).requireOpen().updateProfileName(String(req.body?.name || ''))
    res.status(201).json({ update: 'success' })
  })
  r.post('/chat/updateProfileStatus/:instance', auth, async (req, res) => {
    await load(req).requireOpen().updateProfileStatus(String(req.body?.status || ''))
    res.status(201).json({ update: 'success' })
  })
  r.post('/chat/updateProfilePicture/:instance', auth, async (req, res) => {
    const inst = load(req)
    const sock = inst.requireOpen()
    const pic = req.body?.picture
    if (!pic) throw httpError(400, 'informe "picture" (URL ou base64)')
    await sock.updateProfilePicture(sock.user.id, /^https?:/i.test(pic) ? { url: pic } : Buffer.from(pic.replace(/^data:[^;]+;base64,/, ''), 'base64'))
    res.status(201).json({ update: 'success' })
  })
  r.get('/chat/fetchPrivacySettings/:instance', auth, async (req, res) => res.json(await load(req).requireOpen().fetchPrivacySettings(true)))

  // --- grupos ---

  const groupJid = req => {
    const g = req.query.groupJid || req.body?.groupJid
    if (!g) throw httpError(400, 'informe groupJid')
    return g.includes('@') ? g : `${g}@g.us`
  }
  r.post('/group/create/:instance', auth, async (req, res) => {
    const sock = load(req).requireOpen()
    const { subject, description, participants = [] } = req.body || {}
    if (!subject) throw httpError(400, 'informe "subject"')
    const g = await sock.groupCreate(subject, participants.map(toJid))
    if (description) await sock.groupUpdateDescription(g.id, description)
    res.status(201).json(toPlain(g))
  })
  r.get('/group/fetchAllGroups/:instance', auth, async (req, res) => {
    const all = await load(req).requireOpen().groupFetchAllParticipating()
    const list = Object.values(all).map(g => (req.query.getParticipants === 'true' ? g : { ...g, participants: undefined, size: g.participants?.length }))
    res.json(toPlain(list))
  })
  r.get('/group/findGroupInfos/:instance', auth, async (req, res) => res.json(toPlain(await load(req).requireOpen().groupMetadata(groupJid(req)))))
  r.get('/group/participants/:instance', auth, async (req, res) => {
    const meta = await load(req).requireOpen().groupMetadata(groupJid(req))
    res.json({ participants: toPlain(meta.participants) })
  })
  r.get('/group/inviteCode/:instance', auth, async (req, res) => {
    const code = await load(req).requireOpen().groupInviteCode(groupJid(req))
    res.json({ inviteUrl: `https://chat.whatsapp.com/${code}`, inviteCode: code })
  })
  r.post('/group/revokeInviteCode/:instance', auth, async (req, res) => {
    const code = await load(req).requireOpen().groupRevokeInvite(groupJid(req))
    res.status(201).json({ inviteUrl: `https://chat.whatsapp.com/${code}`, inviteCode: code })
  })
  r.post('/group/updateParticipant/:instance', auth, async (req, res) => {
    const { action, participants = [] } = req.body || {}
    if (!['add', 'remove', 'promote', 'demote'].includes(action)) throw httpError(400, 'action deve ser add, remove, promote ou demote')
    const result = await load(req).requireOpen().groupParticipantsUpdate(groupJid(req), participants.map(toJid), action)
    res.status(201).json({ updateParticipants: toPlain(result) })
  })
  r.post('/group/updateSetting/:instance', auth, async (req, res) => {
    const action = req.body?.action
    if (!['announcement', 'not_announcement', 'locked', 'unlocked'].includes(action)) throw httpError(400, 'action deve ser announcement, not_announcement, locked ou unlocked')
    await load(req).requireOpen().groupSettingUpdate(groupJid(req), action)
    res.status(201).json({ updateSetting: action })
  })
  r.post('/group/updateGroupSubject/:instance', auth, async (req, res) => {
    await load(req).requireOpen().groupUpdateSubject(groupJid(req), String(req.body?.subject || ''))
    res.status(201).json({ update: 'success' })
  })
  r.post('/group/updateGroupDescription/:instance', auth, async (req, res) => {
    await load(req).requireOpen().groupUpdateDescription(groupJid(req), String(req.body?.description || ''))
    res.status(201).json({ update: 'success' })
  })
  r.delete('/group/leaveGroup/:instance', auth, async (req, res) => {
    await load(req).requireOpen().groupLeave(groupJid(req))
    res.json({ groupJid: groupJid(req), leave: true })
  })

  // --- integrações: Chatwoot e chatbots ---

  r.post('/chatwoot/set/:instance', auth, async (req, res) => {
    const inst = load(req)
    res.status(201).json(await setChatwoot(inst, req.body || {}))
  })
  r.get('/chatwoot/find/:instance', auth, (req, res) => {
    const inst = load(req)
    res.json(publicChatwoot(inst.chatwoot, inst))
  })

  for (const type of Object.keys(BOT_TYPES)) {
    r.post(`/${type}/create/:instance`, auth, async (req, res) => res.status(201).json(await saveBot(load(req).name, { ...req.body, type })))
    r.get(`/${type}/find/:instance`, auth, async (req, res) => res.json(await listBots(load(req).name, type)))
    r.get(`/${type}/fetch/:id/:instance`, auth, async (req, res) => {
      const bot = (await listBots(load(req).name, type)).find(b => String(b.id) === req.params.id)
      if (!bot) throw httpError(404, 'bot não encontrado')
      res.json(bot)
    })
    r.put(`/${type}/update/:id/:instance`, auth, async (req, res) => res.json(await saveBot(load(req).name, { ...req.body, type }, Number(req.params.id))))
    r.delete(`/${type}/delete/:id/:instance`, auth, async (req, res) => {
      await deleteBot(load(req).name, Number(req.params.id))
      res.json({ bot: { id: req.params.id } })
    })
    r.post(`/${type}/changeStatus/:instance`, auth, async (req, res) => res.json(await changeSessionStatus(load(req).name, toJid(req.body?.remoteJid), req.body?.status)))
    r.get(`/${type}/fetchSessions/:id/:instance`, auth, async (req, res) => res.json(await listSessions(load(req).name, Number(req.params.id))))
    r.post(`/${type}/start/:instance`, auth, async (req, res) => {
      const inst = load(req)
      const b = req.body || {}
      const botId = Number(b.botId || b.id)
      if (!botId) throw httpError(400, 'informe botId')
      res.status(201).json(await startBot(inst, botId, await inst.resolveRecipient(b.remoteJid || b.number), b.text || b.message || ''))
    })
  }

  r.post('/openai/creds/:instance', auth, async (req, res) => {
    const inst = load(req)
    const { name, apiKey } = req.body || {}
    if (!name || !apiKey) throw httpError(400, 'informe name e apiKey')
    const { rows } = await query('INSERT INTO openai_creds (instance_name, name, api_key) VALUES ($1, $2, $3) RETURNING id, name, created_at', [inst.name, name, apiKey])
    res.status(201).json(rows[0])
  })
  r.get('/openai/creds/:instance', auth, async (req, res) => {
    const { rows } = await query('SELECT id, name, created_at FROM openai_creds WHERE instance_name = $1 ORDER BY id', [load(req).name])
    res.json(rows)
  })
  r.delete('/openai/creds/:id/:instance', auth, async (req, res) => {
    const inst = load(req)
    const { rows } = await query("SELECT 1 FROM bots WHERE instance_name = $1 AND type = 'openai' AND (config->>'credsId')::int = $2 LIMIT 1", [inst.name, Number(req.params.id)])
    if (rows.length) throw httpError(409, 'essa credencial está em uso por um bot')
    await query('DELETE FROM openai_creds WHERE id = $1 AND instance_name = $2', [Number(req.params.id), inst.name])
    res.json({ creds: { id: req.params.id } })
  })

  // --- extras do Ballys no mesmo estilo ---
  r.get('/instance/stats/:instance', auth, async (req, res) => res.json(await stats(load(req))))
  r.get('/events/list', auth, (req, res) => res.json(EVENT_KEYS))

  return r
}
