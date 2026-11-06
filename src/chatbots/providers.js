// Provedores de chatbot. Cada um recebe a mensagem (já juntada pelo debounce) e devolve as respostas:
//   { replies: [{ text } | { mediaType, url, caption? }], providerSession?, context?, ended? }
import { query } from '../db.js'

const TIMEOUT = 90_000

async function call(url, { method = 'POST', headers = {}, body } = {}) {
  const res = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT)
  })
  const text = await res.text()
  let data
  try {
    data = text ? JSON.parse(text) : {}
  } catch {
    data = text
  }
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}: ${String(typeof data === 'string' ? data : JSON.stringify(data)).slice(0, 300)}`)
    err.status = res.status
    throw err
  }
  return data
}

const bearer = key => (key ? { authorization: `Bearer ${key}` } : {})

/** Acha o texto da resposta em formatos comuns: { output }, { text }, [{ output }], "texto"... */
export function pickText(data) {
  if (data == null) return ''
  if (typeof data === 'string') return data
  if (Array.isArray(data)) return data.map(pickText).filter(Boolean).join('\n\n')
  for (const k of ['output', 'text', 'message', 'answer', 'response', 'reply', 'content', 'data']) {
    if (typeof data[k] === 'string' && data[k]) return data[k]
    if (data[k] && typeof data[k] === 'object') {
      const inner = pickText(data[k])
      if (inner) return inner
    }
  }
  return ''
}

const textReplies = t => (t && String(t).trim() ? [{ text: String(t) }] : [])

/** Variáveis que todo bot recebe para saber com quem está falando. */
const vars = ctx => ({
  remoteJid: ctx.jid,
  pushName: ctx.data.pushName || '',
  number: ctx.data.phone || '',
  fromMe: ctx.data.fromMe,
  instanceName: ctx.inst.name,
  serverUrl: ctx.serverUrl
})

// --- n8n: chama o webhook de um fluxo (nó "Webhook" ou "Chat Trigger") ---
async function n8n(ctx) {
  const c = ctx.bot.config
  if (!c.webhookUrl) throw new Error('informe a URL do webhook do n8n')
  const headers = c.basicAuthUser ? { authorization: `Basic ${Buffer.from(`${c.basicAuthUser}:${c.basicAuthPass || ''}`).toString('base64')}` } : {}
  const data = await call(c.webhookUrl, { headers, body: { chatInput: ctx.text, sessionId: ctx.sessionKey, ...vars(ctx) } })
  return { replies: textReplies(pickText(data)) }
}

// --- OpenAI (ou API compatível, ex.: OpenRouter, Groq): chat completions com memória da conversa ---
async function openaiKey(ctx) {
  const id = ctx.bot.config.credsId
  const { rows } = await query('SELECT api_key FROM openai_creds WHERE id = $1 AND instance_name = $2', [id, ctx.inst.name])
  if (!rows[0]) throw new Error('escolha uma credencial da OpenAI válida')
  return rows[0].api_key
}

const openaiBase = c => (c.baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '')

export async function openaiTranscribe(ctx, buffer, mimetype) {
  const key = await openaiKey(ctx)
  const form = new FormData()
  form.append('model', ctx.bot.config.transcriptionModel || 'whisper-1')
  form.append('file', new Blob([buffer], { type: mimetype || 'audio/ogg' }), 'audio.ogg')
  const res = await fetch(`${openaiBase(ctx.bot.config)}/audio/transcriptions`, {
    method: 'POST',
    headers: bearer(key),
    body: form,
    signal: AbortSignal.timeout(TIMEOUT)
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(`transcrição falhou: HTTP ${res.status}`)
  return data.text || ''
}

async function openai(ctx) {
  const c = ctx.bot.config
  const key = await openaiKey(ctx)
  const lines = list => (Array.isArray(list) ? list : String(list || '').split('\n')).map(s => String(s).trim()).filter(Boolean)
  const history = Array.isArray(ctx.session.context?.messages) ? ctx.session.context.messages : []
  const user = { role: 'user', content: ctx.text }
  const messages = [
    ...lines(c.systemMessages).map(content => ({ role: 'system', content })),
    ...lines(c.assistantMessages).map(content => ({ role: 'assistant', content })),
    ...lines(c.userMessages).map(content => ({ role: 'user', content })),
    ...history,
    user
  ]
  const data = await call(`${openaiBase(c)}/chat/completions`, {
    headers: bearer(key),
    body: { model: c.model || 'gpt-4o-mini', messages, ...(Number(c.maxTokens) > 0 ? { max_tokens: Number(c.maxTokens) } : {}) }
  })
  const answer = data?.choices?.[0]?.message?.content || ''
  // memória curta: as últimas 20 falas da conversa
  const next = [...history, user, ...(answer ? [{ role: 'assistant', content: answer }] : [])].slice(-20)
  return { replies: textReplies(answer), context: { ...ctx.session.context, messages: next } }
}

export const PROVIDERS = { openai, n8n }
