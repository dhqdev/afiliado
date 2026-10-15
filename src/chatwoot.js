// Chatwoot: cada conversa do WhatsApp vira uma conversa numa caixa de entrada (canal API) do Chatwoot.
// - mensagem chega no WhatsApp  -> vira mensagem "recebida" no Chatwoot (com anexos)
// - atendente responde no Chatwoot -> o Chatwoot chama /chatwoot/webhook/<conexão>?token=... e o Ballys envia no WhatsApp
// - o que você digitar no celular aparece no Chatwoot como mensagem "enviada"
import { config } from './config.js'
import { logger } from './logger.js'
import { toJid } from './utils.js'

const httpError = (status, message) => Object.assign(new Error(message), { status })

export const CHATWOOT_FIELDS = [
  { key: 'url', label: 'URL do Chatwoot', placeholder: 'https://chat.seudominio.com', help: 'Endereço onde você abre o Chatwoot, sem barra no fim.', required: true },
  { key: 'accountId', label: 'ID da conta', placeholder: '1', help: 'Número que aparece na URL do Chatwoot: /app/accounts/<ID>/...', required: true },
  { key: 'token', label: 'Token de acesso', type: 'secret', help: 'Perfil › Configurações do perfil › Token de acesso (de um administrador).', required: true },
  { key: 'nameInbox', label: 'Nome da caixa de entrada', placeholder: 'WhatsApp vendas', help: 'Caixa (canal API) usada por esta conexão. Com "Criar caixa automaticamente", o Ballys cria se não existir.' },
  { key: 'autoCreate', label: 'Criar caixa automaticamente', type: 'toggle', help: 'Cria a caixa de entrada e já configura o webhook de volta para o Ballys.' },
  { key: 'signMsg', label: 'Assinar mensagens', type: 'toggle', help: 'Coloca o nome do atendente no começo da mensagem enviada ao cliente.' },
  { key: 'signDelimiter', label: 'Separador da assinatura', placeholder: '\\n', help: 'O que vai entre o nome e a mensagem. Padrão: quebra de linha.' },
  { key: 'reopenConversation', label: 'Reabrir conversa resolvida', type: 'toggle', help: 'Se o cliente voltar a falar, reabre a última conversa em vez de criar outra.' },
  { key: 'conversationPending', label: 'Conversa nova como pendente', type: 'toggle', help: 'Conversas novas entram como "pendente" em vez de "aberta".' },
  { key: 'ignoreJids', label: 'Ignorar conversas', type: 'list', help: 'Um por linha: números, JIDs, ou @g.us para não levar grupos ao Chatwoot.' }
]

export function normalizeChatwoot(input = {}, base = {}) {
  const out = { enabled: false, signDelimiter: '\n', ...base }
  if (input.enabled !== undefined) out.enabled = !!input.enabled
  for (const f of CHATWOOT_FIELDS) {
    const v = input[f.key]
    if (v === undefined) continue
    if (f.type === 'secret' && (v === '' || v === null)) continue
    if (f.type === 'toggle') out[f.key] = !!v
    else if (f.type === 'list') out[f.key] = (Array.isArray(v) ? v : String(v).split(/[\n,]/)).map(s => s.trim()).filter(Boolean)
    else out[f.key] = String(v).trim()
  }
  if (out.signDelimiter === '\\n') out.signDelimiter = '\n'
  if (out.url) out.url = out.url.replace(/\/+$/, '')
  return out
}

export const publicChatwoot = (c, inst) => ({
  ...c,
  token: '',
  hasToken: !!c.token,
  webhookUrl: webhookUrl(inst)
})

function webhookUrl(inst) {
  const base = config.publicUrl ? config.publicUrl.replace(/\/$/, '') : ''
  return `${base}/chatwoot/webhook/${encodeURIComponent(inst.name)}?token=${encodeURIComponent(inst.token)}`
}

async function cw(c, path, { method = 'GET', body, form } = {}) {
  let res
  try {
    res = await fetch(`${c.url}/api/v1/accounts/${c.accountId}${path}`, {
      method,
      headers: { api_access_token: c.token, ...(form ? {} : { 'content-type': 'application/json' }) },
      body: form || (body ? JSON.stringify(body) : undefined),
      signal: AbortSignal.timeout(30_000)
    })
  } catch (err) {
    throw httpError(502, `não consegui falar com o Chatwoot em ${c.url} (${err.cause?.code || err.message})`)
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw httpError(res.status === 401 ? 400 : 502, `Chatwoot respondeu HTTP ${res.status}${data?.message || data?.error ? `: ${data.message || data.error}` : ''}`)
  return data
}

/** Acha a caixa de entrada pelo nome ou cria (canal API com webhook de volta para o Ballys). */
async function ensureInbox(inst, c) {
  const name = c.nameInbox || inst.name
  const list = await cw(c, '/inboxes')
  const found = (list.payload || []).find(i => i.name === name)
  if (found) return found.id
  if (!c.autoCreate) throw httpError(400, `caixa de entrada "${name}" não existe no Chatwoot; crie ou ligue "Criar caixa automaticamente"`)
  if (!config.publicUrl) throw httpError(400, 'defina PUBLIC_URL na stack para o Chatwoot conseguir chamar o Ballys de volta')
  const created = await cw(c, '/inboxes', { method: 'POST', body: { name, channel: { type: 'api', webhook_url: webhookUrl(inst) } } })
  return created.id
}

/** Salva a configuração; ligando, já confere acesso e prepara a caixa de entrada. */
export async function setChatwoot(inst, input) {
  const next = normalizeChatwoot(input, inst.chatwoot)
  if (next.enabled) {
    for (const f of CHATWOOT_FIELDS) if (f.required && !next[f.key]) throw httpError(400, `preencha "${f.label}"`)
    next.inboxId = await ensureInbox(inst, next)
  }
  inst.chatwoot = next
  cache.delete(inst.name)
  await inst.save({ chatwoot: next })
  return publicChatwoot(next, inst)
}

// jid -> { contactId, conversationId }, por conexão
const cache = new Map()
const convCache = inst => {
  if (!cache.has(inst.name)) cache.set(inst.name, new Map())
  return cache.get(inst.name)
}

function ignored(c, jid) {
  const user = jid.split('@')[0]
  return (c.ignoreJids || []).some(p => (p.startsWith('@') ? jid.endsWith(p) : p === jid || p.replace(/\D/g, '') === user))
}

async function findOrCreateConversation(inst, c, jid, data) {
  const map = convCache(inst)
  if (map.has(jid)) return map.get(jid)
  const isGroup = jid.endsWith('@g.us')
  const phone = !isGroup && data.phone ? `+${data.phone}` : null
  let name = data.pushName || data.phone || jid.split('@')[0]
  if (isGroup) name = (await inst.sock?.groupMetadata(jid).catch(() => null))?.subject || `Grupo ${jid.split('@')[0]}`

  const search = await cw(c, `/contacts/search?q=${encodeURIComponent(phone || jid)}`)
  let contact = (search.payload || []).find(x => x.identifier === jid || (phone && x.phone_number === phone))
  let sourceId = contact?.contact_inboxes?.find(ci => ci.inbox?.id === c.inboxId)?.source_id
  if (!contact) {
    const created = await cw(c, '/contacts', { method: 'POST', body: { inbox_id: c.inboxId, name, identifier: jid, ...(phone ? { phone_number: phone } : {}) } })
    contact = created.payload?.contact || created.payload
    sourceId = created.payload?.contact_inbox?.source_id
  }
  if (!sourceId) sourceId = (await cw(c, `/contacts/${contact.id}/contact_inboxes`, { method: 'POST', body: { inbox_id: c.inboxId } })).source_id

  const convs = (await cw(c, `/contacts/${contact.id}/conversations`)).payload || []
  let conv = convs.find(x => x.inbox_id === c.inboxId && x.status !== 'resolved')
  if (!conv && c.reopenConversation) {
    conv = convs.find(x => x.inbox_id === c.inboxId)
    if (conv) await cw(c, `/conversations/${conv.id}/toggle_status`, { method: 'POST', body: { status: 'open' } })
  }
  if (!conv) {
    conv = await cw(c, '/conversations', {
      method: 'POST',
      body: { source_id: sourceId, inbox_id: c.inboxId, contact_id: contact.id, status: c.conversationPending ? 'pending' : 'open' }
    })
  }
  const entry = { contactId: contact.id, conversationId: conv.id }
  map.set(jid, entry)
  return entry
}

/** Hook de mensagens: leva cada mensagem do WhatsApp para o Chatwoot. */
export async function chatwootIncoming(inst, msg, data) {
  const c = inst.chatwoot
  if (!c?.enabled || !c.inboxId) return
  const jid = msg.key.remoteJid
  if (ignored(c, jid)) return
  if (msg.key.fromMe && inst.sentIds.has(msg.key.id)) return

  const post = async () => {
    const { conversationId } = await findOrCreateConversation(inst, c, jid, data)
    let content = data.text || ''
    if (data.isGroup && !msg.key.fromMe) content = `*${data.pushName || data.phone || 'participante'}:*\n${content}`
    const messageType = msg.key.fromMe ? 'outgoing' : 'incoming'
    const sourceId = `WAID:${msg.key.id}`
    if (data.hasMedia) {
      try {
        const media = await inst.downloadFromMessage(msg)
        const form = new FormData()
        form.append('content', content)
        form.append('message_type', messageType)
        form.append('source_id', sourceId)
        const ext = (media.mimetype.split('/')[1] || 'bin').split(';')[0]
        form.append('attachments[]', new Blob([media.buffer], { type: media.mimetype }), media.fileName || `${data.mediaType}.${ext}`)
        return cw(c, `/conversations/${conversationId}/messages`, { method: 'POST', form })
      } catch (err) {
        logger.debug({ err: err.message }, 'falha ao baixar mídia para o Chatwoot')
        content = content || `[${data.mediaType} não pôde ser baixado]`
      }
    }
    if (!content) return
    return cw(c, `/conversations/${conversationId}/messages`, { method: 'POST', body: { content, message_type: messageType, source_id: sourceId } })
  }

  try {
    await post()
  } catch (err) {
    // conversa apagada/resolvida do outro lado: refaz uma vez
    convCache(inst).delete(jid)
    if (err.message.includes('404')) await post()
    else throw err
  }
}

const MEDIA_FROM_CHATWOOT = { image: 'image', video: 'video', audio: 'audio' }

/** Recebe o webhook do Chatwoot e envia a resposta do atendente no WhatsApp. */
export async function chatwootWebhook(inst, body) {
  const c = inst.chatwoot
  if (!c?.enabled) return { ignored: 'chatwoot desligado' }
  if (body.event !== 'message_created' || body.message_type !== 'outgoing' || body.private) return { ignored: 'evento sem envio' }
  // mensagens que o próprio Ballys levou ao Chatwoot voltam com source_id WAID:...
  if (String(body.source_id || '').startsWith('WAID:')) return { ignored: 'eco' }
  const sender = body.conversation?.meta?.sender || {}
  const jid = sender.identifier && sender.identifier.includes('@') ? sender.identifier : toJid(sender.phone_number)
  if (!jid) return { ignored: 'sem destinatário' }
  const agent = body.sender?.available_name || body.sender?.name
  let text = body.content || ''
  if (text && c.signMsg && agent) text = `*${agent}:*${c.signDelimiter || '\n'}${text}`
  convCache(inst).set(jid, { contactId: sender.id, conversationId: body.conversation?.id })

  const sent = []
  const attachments = body.attachments || []
  for (const [i, a] of attachments.entries()) {
    const type = MEDIA_FROM_CHATWOOT[a.file_type] || 'document'
    const content = { [type]: { url: a.data_url } }
    if (i === 0 && text && type !== 'audio') {
      content.caption = text
      text = ''
    }
    if (type === 'document') content.fileName = decodeURIComponent(a.data_url.split('/').pop().split('?')[0] || 'arquivo')
    sent.push(await inst.send(jid, content, { presence: false }))
  }
  if (text) sent.push(await inst.send(jid, { text }, { presence: true }))
  return { sent: sent.map(s => s?.key?.id).filter(Boolean) }
}
