// Consultas e ações de conversa usadas pelas duas APIs (/api do painel e as rotas no formato da Evolution).
import { query } from './db.js'
import { fromPlain, toJid, toPlain } from './utils.js'

const httpError = (status, message) => Object.assign(new Error(message), { status })
const page = (limit, offset, max = 500) => [Math.min(Math.max(Number(limit) || 50, 1), max), Math.max(Number(offset) || 0, 0)]

/** Conversas montadas a partir das mensagens gravadas (a lista de conversas não é guardada). */
export async function findChats(inst, { search, limit, offset } = {}) {
  const [lim, off] = page(limit, offset)
  const params = [inst.name, lim, off]
  let where = ''
  if (search) {
    params.push(`%${search}%`)
    where = `WHERE m.remote_jid ILIKE $4 OR ct.name ILIKE $4 OR ct.push_name ILIKE $4`
  }
  const { rows } = await query(
    `SELECT m.remote_jid AS "remoteJid", COALESCE(ct.name, ct.push_name, ct.verified_name) AS name,
            0 AS "unreadCount", false AS archived, m.message_timestamp AS "lastMessageAt", m.text AS "lastText"
     FROM (SELECT DISTINCT ON (remote_jid) remote_jid, message_timestamp, text FROM messages
           WHERE instance_name = $1 ORDER BY remote_jid, message_timestamp DESC NULLS LAST) m
     LEFT JOIN contacts ct ON ct.instance_name = $1 AND ct.jid = m.remote_jid
     ${where}
     ORDER BY m.message_timestamp DESC NULLS LAST LIMIT $2 OFFSET $3`,
    params
  )
  return rows
}

export async function findContacts(inst, { search, jid, limit, offset } = {}) {
  const [lim, off] = page(limit, offset, 1000)
  const params = [inst.name, lim, off]
  let where = ''
  if (jid) {
    params.push(toJid(jid))
    where = 'AND jid = $4'
  } else if (search) {
    params.push(`%${search}%`)
    where = 'AND (jid ILIKE $4 OR name ILIKE $4 OR push_name ILIKE $4)'
  }
  const { rows } = await query(
    `SELECT jid AS "remoteJid", name, push_name AS "pushName", verified_name AS "verifiedName", phone, updated_at AS "updatedAt"
     FROM contacts WHERE instance_name = $1 ${where} ORDER BY COALESCE(name, push_name, jid) LIMIT $2 OFFSET $3`,
    params
  )
  return rows
}

export async function findMessages(inst, { jid, limit, offset, full } = {}) {
  const [lim, off] = page(limit, offset)
  const params = [inst.name, lim, off]
  let where = ''
  if (jid) {
    params.push(toJid(jid))
    where = `AND (remote_jid = $4 OR payload->'key'->>'remoteJidAlt' = $4)`
  }
  const { rows } = await query(
    `SELECT remote_jid, id, from_me, participant, push_name, message_type, text, status, message_timestamp ${full ? ', payload' : ''}
     FROM messages WHERE instance_name = $1 ${where}
     ORDER BY message_timestamp DESC NULLS LAST LIMIT $2 OFFSET $3`,
    params
  )
  return rows
}

/** Chave completa de uma mensagem gravada (para responder citando, apagar, reagir). */
export async function storedMessage(inst, id) {
  const { rows } = await query('SELECT payload FROM messages WHERE instance_name = $1 AND id = $2 LIMIT 1', [inst.name, id])
  return rows[0] ? fromPlain(rows[0].payload) : null
}

export async function markRead(inst, keys) {
  const sock = inst.requireOpen()
  if (!Array.isArray(keys) || !keys.length) throw httpError(400, 'informe readMessages: [{ remoteJid, fromMe, id }]')
  await sock.readMessages(keys.map(k => ({ remoteJid: k.remoteJid, fromMe: !!k.fromMe, id: k.id, ...(k.participant ? { participant: k.participant } : {}) })))
  return { message: 'lidas', read: keys.length }
}

export async function archiveChat(inst, jid, archive = true) {
  const sock = inst.requireOpen()
  const { rows } = await query(
    'SELECT payload FROM messages WHERE instance_name = $1 AND remote_jid = $2 ORDER BY message_timestamp DESC NULLS LAST LIMIT 1',
    [inst.name, jid]
  )
  if (!rows[0]) throw httpError(400, 'arquivar precisa da última mensagem da conversa (STORE_MESSAGES=true)')
  const last = fromPlain(rows[0].payload)
  await sock.chatModify({ archive: !!archive, lastMessages: [{ key: last.key, messageTimestamp: last.messageTimestamp }] }, jid)
  return { chatId: jid, archived: !!archive }
}

export async function deleteForEveryone(inst, { id, remoteJid, fromMe = true, participant }) {
  const sock = inst.requireOpen()
  if (!id || !remoteJid) throw httpError(400, 'informe id e remoteJid')
  const sent = await sock.sendMessage(remoteJid, { delete: { id, remoteJid, fromMe: !!fromMe, ...(participant ? { participant } : {}) } })
  return toPlain(sent)
}

export async function profilePicture(inst, number) {
  const sock = inst.requireOpen()
  const jid = toJid(number)
  if (!jid) throw httpError(400, 'informe "number"')
  const url = await sock.profilePictureUrl(jid, 'image').catch(() => null)
  return { wuid: jid, profilePictureUrl: url }
}

export async function blockStatus(inst, number, status) {
  const sock = inst.requireOpen()
  if (!['block', 'unblock'].includes(status)) throw httpError(400, 'status deve ser block ou unblock')
  const jid = toJid(number)
  await sock.updateBlockStatus(jid, status)
  return { accepted: true, number: jid, status }
}

export async function stats(inst) {
  const { rows } = await query(
    `SELECT (SELECT count(*) FROM contacts WHERE instance_name = $1)::int AS contacts,
            (SELECT count(*) FROM messages WHERE instance_name = $1)::int AS messages,
            (SELECT count(*) FROM messages WHERE instance_name = $1 AND created_at > now() - interval '24 hours')::int AS "messages24h",
            (SELECT count(*) FROM bot_sessions WHERE instance_name = $1 AND status = 'opened')::int AS "botSessions"`,
    [inst.name]
  )
  inst.counts = { contacts: rows[0].contacts }
  return rows[0]
}
