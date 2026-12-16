import { BufferJSON, getContentType, normalizeMessageContent } from 'baileys'

export const INSTANCE_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/

/** "55 (11) 99999-0000" -> "5511999990000@s.whatsapp.net"; JIDs completos passam direto */
/**
 * Pedido para entrar num grupo, do jeito que o Baileys devolve (atributos do nó): jid (LID ou número), às vezes o
 * número à parte, a hora do pedido em segundos e por onde pediu (link de convite, comunidade...).
 */
export function pedidoDeEntrada(a = {}) {
  const jid = String(a.jid || '')
  const pn = [a.phone_number, a.pn, jid].find(x => String(x || '').endsWith('@s.whatsapp.net'))
  const t = Number(a.request_time)
  return {
    jid,
    numero: pn ? String(pn).split('@')[0].split(':')[0] : null,
    pedidoEm: t > 0 ? new Date(t * 1000).toISOString() : null,
    via: a.request_method || null
  }
}

export function toJid(number) {
  const value = String(number || '').trim()
  if (!value) return ''
  if (value.includes('@')) return value
  const digits = value.replace(/\D/g, '')
  return digits ? `${digits}@s.whatsapp.net` : ''
}

/** Converte Buffers (base64 marcado pelo BufferJSON) e Longs do protobuf (número) para algo que vira JSON. */
const replacer = (key, value) => {
  if (value && typeof value === 'object' && typeof value.toNumber === 'function' && 'low' in value && 'high' in value) {
    return value.toNumber()
  }
  return BufferJSON.replacer(key, value)
}

export const toPlain = obj => JSON.parse(JSON.stringify(obj, replacer))

/** O inverso de toPlain: devolve Buffers no lugar do base64 marcado. */
export const fromPlain = obj => JSON.parse(JSON.stringify(obj), BufferJSON.reviver)

export function messageType(msg) {
  const content = normalizeMessageContent(msg?.message)
  return content ? getContentType(content) || null : null
}

/** Links dos botões de uma mensagem com botões (cta_url, cta_copy e os modelos antigos). */
function buttonLinks(m) {
  const out = []
  const native = m.interactiveMessage?.nativeFlowMessage?.buttons || []
  for (const b of native) {
    try {
      const p = JSON.parse(b.buttonParamsJson || '{}')
      for (const v of [p.url, p.copy_code]) if (typeof v === 'string' && /^https?:\/\//i.test(v.trim())) out.push(v.trim())
    } catch {
      // botão sem JSON válido
    }
  }
  for (const b of m.templateMessage?.hydratedTemplate?.hydratedButtons || []) if (b.urlButton?.url) out.push(b.urlButton.url)
  return out
}

/** Texto de mensagens com botões (os grupos de ofertas que postam com "Abrir"/"Copiar"): corpo + links dos botões. */
function buttonsText(m) {
  const body =
    m.interactiveMessage?.body?.text ||
    m.templateMessage?.hydratedTemplate?.hydratedContentText ||
    m.buttonsMessage?.contentText ||
    null
  if (body === null && !m.interactiveMessage && !m.templateMessage) return null
  const links = buttonLinks(m).filter(l => !String(body || '').includes(l))
  const txt = [body, ...new Set(links)].filter(Boolean).join('\n')
  return txt || null
}

/** Texto legível de uma mensagem (conversa, legenda de mídia, etc.) */
export function messageText(msg) {
  const m = normalizeMessageContent(msg?.message)
  if (!m) return null
  return (
    m.conversation ||
    m.extendedTextMessage?.text ||
    m.imageMessage?.caption ||
    m.videoMessage?.caption ||
    m.documentMessage?.caption ||
    m.documentWithCaptionMessage?.message?.documentMessage?.caption ||
    m.buttonsResponseMessage?.selectedDisplayText ||
    m.listResponseMessage?.title ||
    m.templateButtonReplyMessage?.selectedDisplayText ||
    m.reactionMessage?.text ||
    buttonsText(m) ||
    null
  )
}

/** A mensagem tem cartão do link com foto que dá para baixar (extendedTextMessage com thumbnail)? */
export function linkCardThumb(message) {
  const ext = normalizeMessageContent(message)?.extendedTextMessage
  return !!(ext?.thumbnailDirectPath && ext?.mediaKey)
}

export function toDate(ts) {
  const n = Number(ts)
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : null
}

export const sleep = ms => new Promise(r => setTimeout(r, ms))

const MEDIA_TYPES = {
  imageMessage: 'image',
  videoMessage: 'video',
  ptvMessage: 'video',
  audioMessage: 'audio',
  documentMessage: 'document',
  documentWithCaptionMessage: 'document',
  stickerMessage: 'sticker'
}

/** "5511999990000@s.whatsapp.net" -> "5511999990000"; LIDs e grupos -> null */
const phoneOf = jid => (jid && jid.endsWith('@s.whatsapp.net') ? jid.split('@')[0].split(':')[0] : null)

/**
 * Resumo "achatado" de uma mensagem, pronto para automações (IA, seu sistema):
 * quem mandou, para onde responder, texto e se tem mídia, sem precisar entender o formato do Baileys.
 * O Baileys 7 pode trocar o número por um LID (…@lid); quando o WhatsApp manda o número junto
 * (remoteJidAlt/participantAlt), ele é usado.
 */
export function summarizeMessage(msg) {
  const key = msg?.key || {}
  const chat = key.remoteJid || null
  const isGroup = !!chat && chat.endsWith('@g.us')
  // em conversa 1:1, o número de verdade pode vir no "Alt" quando o chat é um LID
  const chatPn = !isGroup && chat?.endsWith('@lid') && key.remoteJidAlt ? key.remoteJidAlt : chat
  const sender = isGroup ? key.participantAlt || key.participant || null : chatPn
  const type = messageType(msg)
  const mediaType = MEDIA_TYPES[type] || null
  const ts = toDate(msg?.messageTimestamp)
  const context = normalizeMessageContent(msg?.message)?.[type]?.contextInfo
  return {
    id: key.id || null,
    chat,
    // passe este valor em "number" para responder (o grupo, em grupos; o número, em conversas)
    replyTo: isGroup ? chat : chatPn,
    isGroup,
    fromMe: !!key.fromMe,
    sender,
    phone: phoneOf(sender),
    pushName: msg?.pushName || null,
    text: messageText(msg),
    messageType: type,
    mediaType,
    hasMedia: !!mediaType,
    quotedId: context?.stanzaId || null,
    timestamp: ts ? ts.toISOString() : null
  }
}
