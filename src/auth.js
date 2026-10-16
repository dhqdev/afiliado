// Autenticação: a API_KEY global abre tudo; o token de uma conexão abre só as rotas daquela conexão
// (igual à Evolution: cada instância tem o seu "apikey").
import { timingSafeEqual } from 'node:crypto'
import { config } from './config.js'

function safeEqual(a, b) {
  const ba = Buffer.from(String(a))
  const bb = Buffer.from(String(b))
  return ba.length === bb.length && timingSafeEqual(ba, bb)
}

/** chave -> { global: true } | { instance: nome } | null */
export function authenticate(manager, key) {
  if (!key) return null
  if (safeEqual(key, config.apiKey)) return { global: true }
  const inst = manager.findByToken(String(key))
  return inst ? { instance: inst.name } : null
}

/** Aceita "apikey: <chave>" ou "Authorization: Bearer <chave>". */
export function authMiddleware(manager) {
  return (req, res, next) => {
    const bearer = req.get('authorization')?.replace(/^Bearer\s+/i, '')
    req.auth = authenticate(manager, req.get('apikey') || bearer)
    if (!req.auth) return res.status(401).json({ status: 401, error: 'API key inválida', response: { message: ['Unauthorized'] } })
    next()
  }
}

export const canAccess = (req, name) => !!req.auth?.global || req.auth?.instance === name

export function requireGlobal(req) {
  if (!req.auth?.global) throw Object.assign(new Error('esta ação precisa da API_KEY global'), { status: 403 })
}
