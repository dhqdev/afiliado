import { BufferJSON, getContentType, normalizeMessageContent } from 'baileys'

export const INSTANCE_NAME_RE = /^[a-zA-Z0-9_-]{1,64}$/

/** "55 (11) 99999-0000" -> "5511999990000@s.whatsapp.net"; JIDs completos passam direto */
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
    null
  )
}

export function toDate(ts) {
  const n = Number(ts)
  return Number.isFinite(n) && n > 0 ? new Date(n * 1000) : null
}

export const sleep = ms => new Promise(r => setTimeout(r, ms))
