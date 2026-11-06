// Autenticação: a API_KEY global (ou o login do dono) abre tudo; o login de um cliente (white label) abre só os
// números dele; o token de uma conexão abre só as rotas daquela conexão (igual à Evolution: cada instância tem o seu "apikey").
import { createHmac, timingSafeEqual } from 'node:crypto'
import { config } from './config.js'
import { authFails } from './security.js'

function safeEqual(a, b) {
  const ba = Buffer.from(String(a))
  const bb = Buffer.from(String(b))
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

// --- login do painel: usuário e senha da stack viram uma sessão assinada com a API_KEY (30 dias) ---
const SESSION_DAYS = 30
const sign = data => createHmac('sha256', `painel:${config.apiKey}:${config.panelPassword}`).update(data).digest('base64url')

/** Confere usuário e senha (PANEL_USER / PANEL_PASSWORD) e devolve a sessão, ou null. */
export function login(user, password) {
  if (!config.panelPassword) return null
  const okUser = safeEqual(String(user || '').trim().toLowerCase(), config.panelUser.trim().toLowerCase())
  const okPass = safeEqual(String(password || ''), config.panelPassword)
  if (!okUser || !okPass) return null
  const exp = Date.now() + SESSION_DAYS * 86_400_000
  const data = `${Buffer.from(config.panelUser).toString('base64url')}.${exp}`
  return { token: `s1.${data}.${sign(data)}`, expira: new Date(exp).toISOString(), usuario: config.panelUser }
}

/** Sessão válida (assinatura certa e dentro do prazo)? Trocar a API_KEY ou a senha derruba as sessões. */
export function checkSession(token) {
  const m = /^s1\.([\w-]+)\.(\d+)\.([\w-]+)$/.exec(String(token || ''))
  if (!m) return false
  const data = `${m[1]}.${m[2]}`
  if (Number(m[2]) < Date.now()) return false
  if (Buffer.from(m[1], 'base64url').toString() !== config.panelUser) return false
  return safeEqual(m[3], sign(data))
}

// clientes do white label (src/clientes): ligado no boot por useClientes()
let clientes = null
export function useClientes(c) {
  clientes = c
}

/**
 * chave -> { global: true } (dono da plataforma) | { cliente: id, vencido } (cliente que comprou acesso)
 *        | { instance: nome } (token de um número) | null
 */
export function authenticate(manager, key) {
  if (!key) return null
  if (safeEqual(key, config.apiKey)) return { global: true }
  if (String(key).startsWith('s1.')) return checkSession(key) ? { global: true, session: true } : null
  if (String(key).startsWith('c1.')) {
    const id = clientes?.checkSession(key)
    return id ? { cliente: id, vencido: !clientes.ativo(id) } : null
  }
  const inst = manager.findByToken(String(key))
  // número de cliente (white label) não entra pelo token: o cliente usa o painel com o login dele
  return inst && inst.clienteId == null ? { instance: inst.name } : null
}

/** Dono do que a pessoa vê no painel: null = dono da plataforma, número = id do cliente. */
export const donoDe = req => req.auth?.cliente ?? null

/** Aceita "apikey: <chave>" ou "Authorization: Bearer <chave>". */
export function authMiddleware(manager) {
  return (req, res, next) => {
    const bearer = req.get('authorization')?.replace(/^Bearer\s+/i, '')
    req.auth = authenticate(manager, req.get('apikey') || bearer)
    // quem erra a chave muitas vezes fica bloqueado um tempo (ver security.js)
    if (!req.auth) authFails.hit(req.ip || 'x')
    if (!req.auth) return res.status(401).json({ status: 401, error: 'API key inválida', response: { message: ['Unauthorized'] } })
    // números do cliente: só os dele
    if (req.auth.cliente) req.auth.owns = name => manager.get(name)?.clienteId === req.auth.cliente
    // assinatura vencida: só consulta (o painel mostra a tela de pagamento)
    if (req.auth.vencido && req.method !== 'GET' && !req.originalUrl.startsWith('/api/conta')) return res.status(402).json({ error: 'sua assinatura venceu: pague em Assinatura para voltar a usar', vencido: true })
    next()
  }
}

export const canAccess = (req, name) => !!req.auth?.global || req.auth?.instance === name || !!req.auth?.owns?.(name)

export function requireGlobal(req) {
  if (!req.auth?.global) throw Object.assign(new Error('esta ação precisa da API_KEY global'), { status: 403 })
}
