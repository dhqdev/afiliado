// Provedores de chatbot. Cada um recebe a mensagem (já juntada pelo debounce) e devolve as respostas:
//   { replies: [{ text } | { mediaType, url, caption? }], providerSession?, context?, ended? }
import { query } from '../db.js'

const TIMEOUT = 90_000

async function call(url, { method = 'POST', headers = {}, body, raw = false } = {}) {
  const res = await fetch(url, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT)
  })
  if (raw) return res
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

const join = (base, path) => `${String(base || '').replace(/\/+$/, '')}${path}`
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

// --- Bot HTTP (o "Evolution Bot"): qualquer API que receba { query, inputs } e responda { message } ---
async function evolutionBot(ctx) {
  const c = ctx.bot.config
  if (!c.apiUrl) throw new Error('informe a URL da API do bot')
  const data = await call(c.apiUrl, { headers: bearer(c.apiKey), body: { query: ctx.text, inputs: { sessionId: ctx.sessionKey, ...vars(ctx) } } })
  return { replies: textReplies(pickText(data)) }
}

// --- Flowise: URL completa da prediction (…/api/v1/prediction/<id>) ---
async function flowise(ctx) {
  const c = ctx.bot.config
  if (!c.apiUrl) throw new Error('informe a URL da prediction do Flowise')
  const data = await call(c.apiUrl, {
    headers: bearer(c.apiKey),
    body: { question: ctx.text, overrideConfig: { sessionId: ctx.sessionKey, vars: vars(ctx) } }
  })
  return { replies: textReplies(pickText(data)) }
}

// --- Dify: chatBot, agent (só streaming), textGenerator e workflow ---
async function dify(ctx) {
  const c = ctx.bot.config
  if (!c.apiUrl || !c.apiKey) throw new Error('informe a URL da API e a chave do Dify')
  const type = c.botType || 'chatBot'
  const user = ctx.jid
  const inputs = { remoteJid: ctx.jid, pushName: ctx.data.pushName || '', instanceName: ctx.inst.name }

  if (type === 'textGenerator') {
    const data = await call(join(c.apiUrl, '/completion-messages'), { headers: bearer(c.apiKey), body: { inputs: { ...inputs, query: ctx.text }, response_mode: 'blocking', user } })
    return { replies: textReplies(data.answer) }
  }
  if (type === 'workflow') {
    const data = await call(join(c.apiUrl, '/workflows/run'), { headers: bearer(c.apiKey), body: { inputs: { ...inputs, query: ctx.text }, response_mode: 'blocking', user } })
    const outputs = data?.data?.outputs || {}
    const out = typeof outputs === 'string' ? outputs : outputs.text || outputs.answer || Object.values(outputs).find(v => typeof v === 'string')
    return { replies: textReplies(out) }
  }

  const body = { inputs, query: ctx.text, user, conversation_id: ctx.session.provider_session || '' }
  if (type === 'agent') {
    // apps "Agent" do Dify só respondem em streaming (SSE): junta os pedaços
    const res = await call(join(c.apiUrl, '/chat-messages'), { headers: bearer(c.apiKey), body: { ...body, response_mode: 'streaming' }, raw: true })
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`)
    let answer = ''
    let conversation = ctx.session.provider_session || null
    for (const line of (await res.text()).split('\n')) {
      if (!line.startsWith('data:')) continue
      try {
        const ev = JSON.parse(line.slice(5))
        if (ev.conversation_id) conversation = ev.conversation_id
        if ((ev.event === 'agent_message' || ev.event === 'message') && ev.answer) answer += ev.answer
      } catch {}
    }
    return { replies: textReplies(answer), providerSession: conversation }
  }
  const data = await call(join(c.apiUrl, '/chat-messages'), { headers: bearer(c.apiKey), body: { ...body, response_mode: 'blocking' } })
  return { replies: textReplies(data.answer), providerSession: data.conversation_id || ctx.session.provider_session }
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

// --- Typebot: inicia o fluxo e continua a cada mensagem até o fluxo acabar ---

/** Markdown do Typebot -> formatação do WhatsApp (**negrito** -> *negrito*, links ficam como texto). */
export function typebotMarkdown(md) {
  return String(md || '')
    .replace(/\*\*(.+?)\*\*/g, '\uE000$1\uE000')
    .replace(/(^|[^*])\*(?!\s)(.+?)\*(?!\*)/g, '$1_$2_')
    .replace(/\uE000/g, '*')
    .replace(/~~(.+?)~~/g, '~$1~')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, (m, label, url) => (label === url ? url : `${label}: ${url}`))
    .replace(/\\([*_~`])/g, '$1')
}

/** Rich text antigo do Typebot (antes do markdown). */
function richTextToString(nodes = []) {
  const walk = n => {
    if (typeof n.text === 'string') {
      let t = n.text
      if (n.bold && t.trim()) t = `*${t}*`
      if (n.italic && t.trim()) t = `_${t}_`
      return t
    }
    const inner = (n.children || []).map(walk).join('')
    return n.type === 'a' && n.url ? `${inner}: ${n.url}` : inner
  }
  return nodes.map(walk).join('\n')
}

export function parseTypebot(data) {
  const replies = []
  for (const m of data?.messages || []) {
    const c = m.content || {}
    if (m.type === 'text') {
      const text = c.markdown != null ? typebotMarkdown(c.markdown) : richTextToString(c.richText)
      if (text.trim()) replies.push({ text })
    } else if (m.type === 'image' && c.url) replies.push({ mediaType: 'image', url: c.url })
    else if (m.type === 'video' && c.url) replies.push({ mediaType: 'video', url: c.url })
    else if (m.type === 'audio' && c.url) replies.push({ mediaType: 'audio', url: c.url })
    else if (m.type === 'embed' && c.url) replies.push({ text: c.url })
  }
  // pergunta de múltipla escolha: lista as opções no texto (botões não funcionam mais no WhatsApp comum)
  const items = data?.input?.items
  if (Array.isArray(items) && items.length) {
    replies.push({ text: items.map((it, i) => `${i + 1}. ${it.content ?? it.value ?? ''}`).join('\n') })
  }
  return { replies, ended: !data?.input }
}

async function typebot(ctx) {
  const c = ctx.bot.config
  if (!c.url || !c.typebot) throw new Error('informe a URL e o ID público do Typebot')
  const sid = ctx.session.provider_session
  const start = async () => {
    const data = await call(join(c.url, `/api/v1/typebots/${encodeURIComponent(c.typebot)}/startChat`), {
      body: { isStreamEnabled: false, textBubbleContentFormat: 'markdown', prefilledVariables: { ...vars(ctx), ...(c.prefilledVariables || {}) } }
    })
    return { ...parseTypebot(data), providerSession: data.sessionId }
  }
  if (!sid) return start()
  try {
    const data = await call(join(c.url, `/api/v1/sessions/${encodeURIComponent(sid)}/continueChat`), {
      body: { message: { type: 'text', text: ctx.text }, textBubbleContentFormat: 'markdown' }
    })
    return { ...parseTypebot(data), providerSession: sid }
  } catch (err) {
    // sessão expirou do lado do Typebot: começa de novo
    if (err.status === 404 || err.status === 400) return start()
    throw err
  }
}

export const PROVIDERS = { typebot, openai, dify, flowise, n8n, evolutionBot }
