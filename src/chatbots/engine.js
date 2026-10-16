// Motor dos chatbots (mesma lógica das integrações da Evolution):
// gatilho -> sessão por conversa -> espera o cliente terminar de digitar (debounce) -> pergunta ao bot
// -> responde com o envio humano do Ballys (fila, ritmo, "digitando...").
import { config } from '../config.js'
import { query } from '../db.js'
import { logger } from '../logger.js'
import { PROVIDERS, openaiTranscribe } from './providers.js'

/** Tipos de bot e o que cada campo da configuração significa (o painel usa este texto). */
export const BOT_TYPES = {
  typebot: {
    label: 'Typebot',
    desc: 'Fluxos visuais de conversa feitos no Typebot. O Ballys inicia o fluxo e continua a cada resposta do cliente.',
    fields: [
      { key: 'url', label: 'URL do Typebot', placeholder: 'https://typebot.seudominio.com', help: 'Endereço do viewer (onde o bot publicado abre), sem barra no fim.', required: true },
      { key: 'typebot', label: 'ID público do bot', placeholder: 'meu-bot-abc123', help: 'Em Share › o final do link publicado.', required: true }
    ]
  },
  openai: {
    label: 'OpenAI',
    desc: 'Atendente com IA (ChatGPT ou qualquer API compatível com OpenAI). Lembra as últimas 20 falas de cada conversa.',
    fields: [
      { key: 'credsId', label: 'Credencial', type: 'creds', help: 'Chave da OpenAI salva nesta conexão (cadastre em "Credenciais").', required: true },
      { key: 'model', label: 'Modelo', placeholder: 'gpt-4o-mini', help: 'Nome do modelo. Modelos menores respondem mais rápido e custam menos.' },
      { key: 'systemMessages', label: 'Instruções (system)', type: 'textarea', placeholder: 'Você é a atendente da loja X. Responda curto e em português.', help: 'Quem o bot é e como deve responder. Uma instrução por linha.' },
      { key: 'assistantMessages', label: 'Exemplos de resposta (assistant)', type: 'textarea', help: 'Opcional: falas do bot para servir de exemplo de tom.' },
      { key: 'userMessages', label: 'Exemplos de pergunta (user)', type: 'textarea', help: 'Opcional: perguntas de exemplo.' },
      { key: 'maxTokens', label: 'Tamanho máximo da resposta (tokens)', type: 'number', placeholder: '500', help: 'Corta respostas longas demais. 0 = sem limite.' },
      { key: 'baseUrl', label: 'URL da API (opcional)', placeholder: 'https://api.openai.com/v1', help: 'Troque para usar uma API compatível (OpenRouter, Groq, Ollama...).' },
      { key: 'speechToText', label: 'Entender áudios', type: 'toggle', help: 'Transcreve áudios recebidos (Whisper) e responde como se fosse texto.' }
    ]
  },
  dify: {
    label: 'Dify',
    desc: 'Apps do Dify: chatbot, agente, gerador de texto ou workflow.',
    fields: [
      { key: 'botType', label: 'Tipo de app', type: 'select', options: [['chatBot', 'Chatbot'], ['agent', 'Agente'], ['textGenerator', 'Gerador de texto'], ['workflow', 'Workflow']], help: 'O mesmo tipo do app no Dify.' },
      { key: 'apiUrl', label: 'URL da API', placeholder: 'https://api.dify.ai/v1', help: 'Em "Acesso à API" do app.', required: true },
      { key: 'apiKey', label: 'Chave da API', type: 'secret', help: 'Chave do app (app-...).', required: true }
    ]
  },
  flowise: {
    label: 'Flowise',
    desc: 'Chatflows do Flowise.',
    fields: [
      { key: 'apiUrl', label: 'URL da prediction', placeholder: 'https://flowise.seudominio.com/api/v1/prediction/ID', help: 'Em "API Endpoint" do chatflow.', required: true },
      { key: 'apiKey', label: 'Chave da API (opcional)', type: 'secret', help: 'Só se o chatflow exigir.' }
    ]
  },
  n8n: {
    label: 'n8n',
    desc: 'Manda cada mensagem para um fluxo do n8n e responde com o que o fluxo devolver ({ "output": "..." }).',
    fields: [
      { key: 'webhookUrl', label: 'URL do webhook', placeholder: 'http://n8n-interno:5678/webhook/atendente', help: 'Nó Webhook (Respond: "When Last Node Finishes") ou Chat Trigger do fluxo.', required: true },
      { key: 'basicAuthUser', label: 'Usuário (Basic Auth)', help: 'Opcional: se o webhook do n8n pede usuário e senha.' },
      { key: 'basicAuthPass', label: 'Senha (Basic Auth)', type: 'secret' }
    ]
  },
  evolutionBot: {
    label: 'Bot HTTP',
    desc: 'Qualquer API sua que receba { query, inputs } e responda { message }. Igual ao "Evolution Bot".',
    fields: [
      { key: 'apiUrl', label: 'URL da API', placeholder: 'https://meu-sistema.com/bot', required: true },
      { key: 'apiKey', label: 'Token (Bearer)', type: 'secret', help: 'Vai no cabeçalho Authorization.' }
    ]
  }
}

/** Opções comuns a todos os bots (mesmos nomes da Evolution). */
export const OPTIONS = [
  { key: 'expire', label: 'Encerrar conversa parada (minutos)', type: 'number', def: 0, help: 'Depois de X minutos sem mensagem, a próxima recomeça do zero. 0 = nunca.' },
  { key: 'keywordFinish', label: 'Palavra para encerrar', def: '#sair', help: 'Se o cliente mandar exatamente isso, o bot para de responder nessa conversa.' },
  { key: 'delayMessage', label: 'Espera antes de cada resposta (ms)', type: 'number', def: 1000, help: 'Somada ao tempo de "digitando...".' },
  { key: 'unknownMessage', label: 'Resposta para mensagem não entendida', def: '', help: 'Quando chega algo sem texto (figurinha, foto sem legenda). Em branco = não responde.' },
  { key: 'listeningFromMe', label: 'Ouvir mensagens minhas', type: 'toggle', def: false, help: 'O bot também responde ao que você digita no celular (útil para testar).' },
  { key: 'stopBotFromMe', label: 'Pausar quando eu responder', type: 'toggle', def: true, help: 'Se um humano responder pelo celular, o bot sai da conversa até ela ser reativada.' },
  { key: 'keepOpen', label: 'Manter sessão aberta', type: 'toggle', def: false, help: 'Quando o fluxo termina, a conversa continua presa a este bot (não volta para os gatilhos).' },
  { key: 'debounceTime', label: 'Juntar mensagens (segundos)', type: 'number', def: 8, help: 'Espera o cliente parar de digitar e manda tudo junto ao bot. Evita uma resposta por mensagem.' },
  { key: 'ignoreJids', label: 'Ignorar conversas', type: 'list', def: [], help: 'Um por linha: números (5511...), JIDs, ou @g.us para ignorar todos os grupos.' },
  { key: 'splitMessages', label: 'Quebrar resposta em várias mensagens', type: 'toggle', def: true, help: 'Cada parágrafo vira uma mensagem, como uma pessoa faria.' },
  { key: 'timePerChar', label: 'Tempo de digitação por letra (ms)', type: 'number', def: 0, help: '0 = usa o ritmo humano padrão do Ballys.' }
]

export const TRIGGER_TYPES = {
  keyword: 'Palavra-chave: só começa quando a mensagem combina com o gatilho.',
  all: 'Todas: responde qualquer conversa que não esteja com outro bot.',
  none: 'Manual: só começa quando você iniciar pela API ou pelo painel.'
}
export const TRIGGER_OPERATORS = { contains: 'contém', equals: 'é igual a', startsWith: 'começa com', endsWith: 'termina com', regex: 'expressão regular' }

export const defaultOptions = () => Object.fromEntries(OPTIONS.map(o => [o.key, o.def]))

export function normalizeOptions(input = {}, base = defaultOptions()) {
  const out = { ...base }
  for (const o of OPTIONS) {
    const v = input[o.key]
    if (v === undefined) continue
    if (o.type === 'number') out[o.key] = Math.max(0, Number(v) || 0)
    else if (o.type === 'toggle') out[o.key] = !!v
    else if (o.type === 'list') out[o.key] = (Array.isArray(v) ? v : String(v).split(/[\n,]/)).map(s => String(s).trim()).filter(Boolean)
    else out[o.key] = String(v ?? '')
  }
  return out
}

/** A mensagem dispara o gatilho deste bot? */
export function matchesTrigger(bot, text) {
  if (bot.trigger_type === 'all') return true
  if (bot.trigger_type !== 'keyword') return false
  const value = String(bot.trigger_value || '').trim()
  const t = String(text || '').trim()
  if (!value || !t) return false
  const a = t.toLowerCase()
  const b = value.toLowerCase()
  switch (bot.trigger_operator) {
    case 'equals':
      return a === b
    case 'startsWith':
      return a.startsWith(b)
    case 'endsWith':
      return a.endsWith(b)
    case 'regex':
      try {
        return new RegExp(value, 'i').test(t)
      } catch {
        return false
      }
    default:
      return a.includes(b)
  }
}

/** Escolhe o bot para uma conversa nova: palavra-chave primeiro (mais específica), depois "todas". */
export function pickBot(bots, text) {
  const active = bots.filter(b => b.enabled)
  return active.find(b => b.trigger_type === 'keyword' && matchesTrigger(b, text)) || active.find(b => b.trigger_type === 'all') || null
}

export function isIgnored(options, jid) {
  const list = options.ignoreJids || []
  const user = jid.split('@')[0]
  return list.some(p => (p.startsWith('@') ? jid.endsWith(p) : p === jid || p.replace(/\D/g, '') === user))
}

/** Divide a resposta em parágrafos (cada um vira uma mensagem). */
export const splitText = text => String(text).split(/\n\s*\n/).map(s => s.trim()).filter(Boolean)

// --- persistência ---

const botCache = new Map()
export function invalidateBots(instanceName) {
  botCache.delete(instanceName)
}
async function loadBots(instanceName) {
  if (!botCache.has(instanceName)) {
    const { rows } = await query('SELECT * FROM bots WHERE instance_name = $1 ORDER BY id', [instanceName])
    botCache.set(instanceName, rows)
  }
  return botCache.get(instanceName)
}

async function activeSession(instanceName, jid) {
  const { rows } = await query("SELECT * FROM bot_sessions WHERE instance_name = $1 AND remote_jid = $2 AND status <> 'closed' LIMIT 1", [instanceName, jid])
  return rows[0] || null
}

export async function setSessionStatus(id, status) {
  await query('UPDATE bot_sessions SET status = $2, updated_at = now() WHERE id = $1', [id, status])
}

async function openSession(inst, bot, jid, pushName) {
  const { rows } = await query(
    `INSERT INTO bot_sessions (instance_name, bot_id, remote_jid, push_name) VALUES ($1, $2, $3, $4)
     ON CONFLICT (instance_name, remote_jid) WHERE status <> 'closed' DO UPDATE SET updated_at = now()
     RETURNING *`,
    [inst.name, bot.id, jid, pushName || null]
  )
  return rows[0]
}

// --- fluxo de uma mensagem ---

const pending = new Map() // debounce: "instância|jid" -> { timer, texts, ... }

/** Ponto de entrada: registrado em manager.messageHooks. */
export async function handleIncoming(inst, msg, data) {
  const jid = msg.key.remoteJid
  const bots = await loadBots(inst.name)
  if (!bots.some(b => b.enabled)) return
  const fromMe = !!msg.key.fromMe
  // o que o próprio Ballys enviou (API, bots) não conta como "humano respondeu"
  if (fromMe && inst.sentIds.has(msg.key.id)) return

  let session = await activeSession(inst.name, jid)
  let bot = session ? bots.find(b => b.id === session.bot_id) : null
  if (session) {
    const expireMin = Number(bot?.options?.expire) || 0
    const stale = expireMin > 0 && Date.now() - new Date(session.updated_at).getTime() > expireMin * 60_000
    if (!bot || !bot.enabled || stale) {
      await setSessionStatus(session.id, 'closed')
      session = null
      bot = null
    }
  }

  if (fromMe) {
    // alguém respondeu pelo celular: o bot sai da conversa (se configurado)
    if (session && session.status === 'opened' && bot.options?.stopBotFromMe && !bot.options?.listeningFromMe) {
      await setSessionStatus(session.id, 'paused')
      return
    }
    if (!(session ? bot : pickBot(bots, data.text))?.options?.listeningFromMe) return
  }
  if (session?.status === 'paused') return

  const text = String(data.text || '').trim()
  if (!session) {
    bot = pickBot(bots, text)
    if (!bot) return
    if (isIgnored(bot.options || {}, jid)) return
    if (bot.options?.keywordFinish && text.toLowerCase() === bot.options.keywordFinish.toLowerCase()) return
    session = await openSession(inst, bot, jid, data.pushName)
  } else {
    if (isIgnored(bot.options || {}, jid)) return
    if (bot.options?.keywordFinish && text.toLowerCase() === bot.options.keywordFinish.toLowerCase()) {
      await setSessionStatus(session.id, 'closed')
      return
    }
  }

  let input = text
  // áudio: com a OpenAI e "Entender áudios", transcreve
  if (!input && data.mediaType === 'audio' && bot.type === 'openai' && bot.config?.speechToText) {
    try {
      const media = await inst.downloadFromMessage(msg)
      input = await openaiTranscribe({ inst, bot }, media.buffer, media.mimetype)
    } catch (err) {
      logger.warn({ err: err.message, instance: inst.name }, 'falha ao transcrever áudio')
    }
  }
  if (!input) {
    if (bot.options?.unknownMessage) await reply(inst, bot, jid, [{ text: bot.options.unknownMessage }])
    return
  }

  // junta mensagens em sequência (o cliente manda "oi", "tudo bem?", "quero saber o preço" em 3 balões)
  const key = `${inst.name}|${jid}`
  const wait = (Number(bot.options?.debounceTime) || 0) * 1000
  const entry = pending.get(key) || { texts: [] }
  entry.texts.push(input)
  entry.ctx = { inst, bot, sessionId: session.id, jid, data }
  clearTimeout(entry.timer)
  pending.set(key, entry)
  const run = () => {
    pending.delete(key)
    runBot(entry.ctx, entry.texts.join('\n')).catch(err =>
      logger.warn({ err: err.message, instance: inst.name, bot: bot.id }, 'falha no chatbot')
    )
  }
  if (wait > 0) entry.timer = setTimeout(run, wait)
  else run()
}

async function runBot({ inst, bot, sessionId, jid, data }, text) {
  const { rows } = await query('SELECT * FROM bot_sessions WHERE id = $1', [sessionId])
  const session = rows[0]
  if (!session || session.status !== 'opened') return
  const provider = PROVIDERS[bot.type]
  if (!provider) throw new Error(`tipo de bot desconhecido: ${bot.type}`)
  const ctx = { inst, bot, session, jid, data, text, sessionKey: `${inst.name}-${jid}`, serverUrl: config.publicUrl || null }
  const result = await provider(ctx)
  await query(
    'UPDATE bot_sessions SET provider_session = COALESCE($2, provider_session), context = COALESCE($3, context), push_name = COALESCE($4, push_name), updated_at = now() WHERE id = $1',
    [session.id, result.providerSession || null, result.context || null, data.pushName || null]
  )
  await reply(inst, bot, jid, result.replies || [])
  if (result.ended && !bot.options?.keepOpen) await setSessionStatus(session.id, 'closed')
}

/** Envia as respostas do bot com o envio humano do Ballys. */
async function reply(inst, bot, jid, replies) {
  const o = bot.options || {}
  for (const r of replies) {
    if (r.text) {
      const parts = o.splitMessages ? splitText(r.text) : [r.text]
      for (const part of parts) {
        await inst.send(jid, { text: part }, {
          delayMs: Number(o.delayMessage) || 0,
          ...(Number(o.timePerChar) > 0 ? { typingMs: Math.min(60_000, part.length * Number(o.timePerChar)) } : {})
        })
      }
    } else if (r.mediaType && r.url) {
      const content = { [r.mediaType]: { url: r.url } }
      if (r.caption) content.caption = r.caption
      if (r.mediaType === 'audio') content.mimetype = 'audio/mp4'
      await inst.send(jid, content, { delayMs: Number(o.delayMessage) || 0 })
    }
  }
}

// --- gestão pela API/painel ---

export async function listBots(instanceName, type) {
  const { rows } = await query(
    `SELECT * FROM bots WHERE instance_name = $1 ${type ? 'AND type = $2' : ''} ORDER BY id`,
    type ? [instanceName, type] : [instanceName]
  )
  return rows.map(publicBot)
}

/** Esconde segredos (chaves) na resposta: o painel manda em branco para manter. */
export function publicBot(b) {
  const fields = BOT_TYPES[b.type]?.fields || []
  const config = { ...b.config }
  for (const f of fields) if (f.type === 'secret' && config[f.key]) config[f.key] = ''
  const hasSecret = Object.fromEntries(fields.filter(f => f.type === 'secret').map(f => [f.key, !!b.config?.[f.key]]))
  return { ...b, config, hasSecret }
}

function cleanConfig(type, input = {}, base = {}) {
  const fields = BOT_TYPES[type].fields
  const out = { ...base }
  for (const f of fields) {
    const v = input[f.key]
    if (v === undefined) continue
    if (f.type === 'secret' && (v === '' || v === null)) continue
    if (f.type === 'toggle') out[f.key] = !!v
    else if (f.type === 'number') out[f.key] = Number(v) || 0
    else if (f.type === 'creds') out[f.key] = v === '' || v === null ? null : Number(v)
    else out[f.key] = typeof v === 'string' ? v.trim() : v
  }
  return out
}

const httpError = (status, message) => Object.assign(new Error(message), { status })

export async function saveBot(instanceName, input, id = null) {
  let current = null
  if (id) {
    const { rows } = await query('SELECT * FROM bots WHERE id = $1 AND instance_name = $2', [id, instanceName])
    current = rows[0]
    if (!current) throw httpError(404, 'bot não encontrado')
  }
  const type = current?.type || input.type
  if (!BOT_TYPES[type]) throw httpError(400, `tipo de bot inválido; use ${Object.keys(BOT_TYPES).join(', ')}`)
  const triggerType = input.triggerType ?? current?.trigger_type ?? 'keyword'
  if (!TRIGGER_TYPES[triggerType]) throw httpError(400, 'triggerType deve ser keyword, all ou none')
  const operator = input.triggerOperator ?? current?.trigger_operator ?? 'contains'
  if (!TRIGGER_OPERATORS[operator]) throw httpError(400, 'triggerOperator inválido')
  const triggerValue = input.triggerValue ?? current?.trigger_value ?? ''
  if (triggerType === 'keyword' && !String(triggerValue).trim()) throw httpError(400, 'informe a palavra-chave do gatilho')
  if (operator === 'regex') {
    try {
      new RegExp(triggerValue)
    } catch {
      throw httpError(400, 'expressão regular inválida no gatilho')
    }
  }
  const config = cleanConfig(type, input.config || input, current?.config || {})
  for (const f of BOT_TYPES[type].fields) if (f.required && !config[f.key]) throw httpError(400, `preencha "${f.label}"`)
  const options = normalizeOptions(input.options || input, current?.options || defaultOptions())
  const values = [
    instanceName,
    type,
    input.enabled ?? current?.enabled ?? true,
    input.description ?? current?.description ?? null,
    triggerType,
    operator,
    triggerValue,
    options,
    config
  ]
  const { rows } = id
    ? await query(
        `UPDATE bots SET enabled = $3, description = $4, trigger_type = $5, trigger_operator = $6, trigger_value = $7, options = $8, config = $9, updated_at = now()
         WHERE id = $10 AND instance_name = $1 AND type = $2 RETURNING *`,
        [...values, id]
      )
    : await query(
        `INSERT INTO bots (instance_name, type, enabled, description, trigger_type, trigger_operator, trigger_value, options, config)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
        values
      )
  invalidateBots(instanceName)
  return publicBot(rows[0])
}

export async function deleteBot(instanceName, id) {
  const { rowCount } = await query('DELETE FROM bots WHERE id = $1 AND instance_name = $2', [id, instanceName])
  invalidateBots(instanceName)
  if (!rowCount) throw httpError(404, 'bot não encontrado')
}

export async function listSessions(instanceName, botId) {
  const { rows } = await query(
    `SELECT s.id, s.bot_id, s.remote_jid, s.push_name, s.status, s.created_at, s.updated_at, b.type, b.description
     FROM bot_sessions s JOIN bots b ON b.id = s.bot_id
     WHERE s.instance_name = $1 ${botId ? 'AND s.bot_id = $2' : ''} AND (s.status <> 'closed' OR s.updated_at > now() - interval '1 day')
     ORDER BY s.updated_at DESC LIMIT 200`,
    botId ? [instanceName, botId] : [instanceName]
  )
  return rows
}

/** Muda o estado do bot numa conversa: opened (reativa), paused, closed, delete. */
export async function changeSessionStatus(instanceName, remoteJid, status) {
  if (!['opened', 'paused', 'closed', 'delete'].includes(status)) throw httpError(400, 'status deve ser opened, paused, closed ou delete')
  if (status === 'delete') {
    await query('DELETE FROM bot_sessions WHERE instance_name = $1 AND remote_jid = $2', [instanceName, remoteJid])
    return { remoteJid, status }
  }
  const { rowCount } = await query(
    "UPDATE bot_sessions SET status = $3, updated_at = now() WHERE instance_name = $1 AND remote_jid = $2 AND status <> 'closed'",
    [instanceName, remoteJid, status]
  )
  if (!rowCount) throw httpError(404, 'nenhum bot ativo nessa conversa')
  return { remoteJid, status }
}

/** Inicia um bot numa conversa (gatilho "Manual"): já manda a primeira mensagem ao bot. */
export async function startBot(inst, botId, remoteJid, text = '') {
  const { rows } = await query('SELECT * FROM bots WHERE id = $1 AND instance_name = $2', [botId, inst.name])
  if (!rows[0]) throw httpError(404, 'bot não encontrado')
  await query("UPDATE bot_sessions SET status = 'closed', updated_at = now() WHERE instance_name = $1 AND remote_jid = $2 AND status <> 'closed'", [inst.name, remoteJid])
  const session = await openSession(inst, rows[0], remoteJid, null)
  await runBot({ inst, bot: rows[0], sessionId: session.id, jid: remoteJid, data: { pushName: '', phone: remoteJid.split('@')[0], fromMe: false } }, text || 'oi')
  return { sessionId: session.id }
}
