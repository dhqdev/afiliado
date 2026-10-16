// Monta o conteúdo das mensagens (formato do Baileys) a partir dos campos da API.
// Usado pelas rotas do Ballys (/api) e pelas rotas compatíveis com a Evolution.
const httpError = (status, message) => Object.assign(new Error(message), { status })

/** URL (http/https) ou base64 (com ou sem "data:...;base64,") -> o que o Baileys aceita */
export function mediaSource(value) {
  if (Buffer.isBuffer(value)) return value
  const v = String(value || '').trim()
  if (!v) throw httpError(400, 'informe a mídia (URL ou base64)')
  if (/^https?:\/\//i.test(v)) return { url: v }
  return Buffer.from(v.replace(/^data:[^;]+;base64,/, ''), 'base64')
}

export const MEDIA_TYPES = ['image', 'video', 'audio', 'document']

export function mediaContent({ mediatype = 'image', media, url, base64, caption, fileName, mimetype, ptt, seconds }) {
  if (!MEDIA_TYPES.includes(mediatype)) throw httpError(400, 'mediatype deve ser image, video, audio ou document')
  const raw = media ?? url ?? base64
  const source = mediaSource(raw)
  const content = { [mediatype]: source }
  if (caption && mediatype !== 'audio') content.caption = caption
  if (mimetype) content.mimetype = mimetype
  if (mediatype === 'document') {
    content.fileName = fileName || 'arquivo'
    content.mimetype = mimetype || 'application/octet-stream'
  }
  if (mediatype === 'audio') {
    // áudio de voz (ptt) só toca como "gravado na hora" se for OGG/Opus; por padrão, OGG vira ptt
    const isOgg = /ogg|opus/i.test(mimetype || '') || /\.(ogg|opus)(\?|$)/i.test(typeof raw === 'string' ? raw : '')
    content.ptt = ptt === undefined ? isOgg : !!ptt
    content.mimetype = mimetype || (content.ptt || isOgg ? 'audio/ogg; codecs=opus' : 'audio/mp4')
    if (Number(seconds) > 0) content.seconds = Math.round(Number(seconds))
  }
  return content
}

/** Áudio "gravado na hora" (como a Evolution em sendWhatsAppAudio). */
export const voiceContent = ({ audio, seconds }) => ({
  audio: mediaSource(audio),
  ptt: true,
  mimetype: 'audio/ogg; codecs=opus',
  ...(Number(seconds) > 0 ? { seconds: Math.round(Number(seconds)) } : {})
})

export const stickerContent = ({ sticker }) => ({ sticker: mediaSource(sticker) })

export function locationContent({ latitude, longitude, name, address }) {
  const lat = Number(latitude)
  const lng = Number(longitude)
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) throw httpError(400, 'informe latitude e longitude')
  return { location: { degreesLatitude: lat, degreesLongitude: lng, name: name || undefined, address: address || undefined } }
}

const vcardEscape = s => String(s || '').replace(/\n/g, '\\n').replace(/[,;]/g, m => `\\${m}`)

/** [{ fullName, phoneNumber, wuid?, organization?, email?, url? }] -> cartão de contato */
export function contactContent(list) {
  const items = Array.isArray(list) ? list : [list]
  if (!items.length || !items.every(c => c?.fullName && (c.phoneNumber || c.wuid))) {
    throw httpError(400, 'cada contato precisa de fullName e phoneNumber')
  }
  const contacts = items.map(c => {
    const digits = String(c.wuid || c.phoneNumber).replace(/\D/g, '')
    const vcard = [
      'BEGIN:VCARD',
      'VERSION:3.0',
      `FN:${vcardEscape(c.fullName)}`,
      c.organization ? `ORG:${vcardEscape(c.organization)};` : null,
      c.email ? `EMAIL:${c.email}` : null,
      c.url ? `URL:${c.url}` : null,
      `TEL;type=CELL;type=VOICE;waid=${digits}:${c.phoneNumber || `+${digits}`}`,
      'END:VCARD'
    ]
      .filter(Boolean)
      .join('\n')
    return { displayName: c.fullName, vcard }
  })
  return { contacts: { displayName: contacts.length === 1 ? contacts[0].displayName : `${contacts.length} contatos`, contacts } }
}

export function pollContent({ name, values, selectableCount = 1 }) {
  if (!name || !Array.isArray(values) || values.length < 2) throw httpError(400, 'a enquete precisa de "name" e pelo menos 2 "values"')
  if (values.length > 12) throw httpError(400, 'no máximo 12 opções')
  return { poll: { name, values: values.map(String), selectableCount: Math.max(0, Math.min(values.length, Number(selectableCount) || 1)) } }
}

export function reactionContent(key, reaction) {
  if (!key?.id || !key?.remoteJid) throw httpError(400, 'informe key.id e key.remoteJid da mensagem')
  return { react: { text: reaction ?? '', key: { remoteJid: key.remoteJid, fromMe: !!key.fromMe, id: key.id, ...(key.participant ? { participant: key.participant } : {}) } } }
}
