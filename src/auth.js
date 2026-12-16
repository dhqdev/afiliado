// Autenticação: a API_KEY global (ou o login do painel) abre tudo; o token de uma conexão abre só as rotas
// daquela conexão (igual à Evolution: cada instância tem o seu "apikey").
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

/** chave -> { global: true } (dono da plataforma) | { instance: nome } (token de um número) | null */
export function authenticate(manager, key) {
  if (!key) return null
  if (safeEqual(key, config.apiKey)) return { global: true }
  if (String(key).startsWith('s1.')) return checkSession(key) ? { global: true, session: true } : null
  const inst = manager.findByToken(String(key))
  return inst ? { instance: inst.name } : null
}

/** Dono do que a pessoa vê no painel: a plataforma tem um dono só (null). */
export const donoDe = () => null

/** Aceita "apikey: <chave>" ou "Authorization: Bearer <chave>". */
export function authMiddleware(manager) {
  return (req, res, next) => {
    const bearer = req.get('authorization')?.replace(/^Bearer\s+/i, '')
    req.auth = authenticate(manager, req.get('apikey') || bearer)
    // quem erra a chave muitas vezes fica bloqueado um tempo (ver security.js)
    if (!req.auth) authFails.hit(req.ip || 'x')
    if (!req.auth) return res.status(401).json({ status: 401, error: 'API key inválida', response: { message: ['Unauthorized'] } })
    next()
  }
}

export const canAccess = (req, name) => !!req.auth?.global || req.auth?.instance === name

export function requireGlobal(req) {
  if (!req.auth?.global) throw Object.assign(new Error('esta ação precisa da API_KEY global'), { status: 403 })
}
