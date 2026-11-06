// Proteções na porta de entrada: cabeçalhos de segurança, corpo grande só para quem já se identificou,
// bloqueio de quem erra a chave muitas vezes e um teto de pedidos por IP para quem não se identificou.
// Ataque de volume (DDoS de verdade) se segura antes de chegar aqui: rate limit no Traefik (stack) e,
// se precisar, o proxy do Cloudflare na frente do domínio.

/** Contador por IP numa janela (em memória; some sozinho quando a janela passa). */
export class IpCounter {
  constructor({ max, windowMs, maxKeys = 20_000 }) {
    this.max = max
    this.windowMs = windowMs
    this.maxKeys = maxKeys
    this.map = new Map()
  }

  entry(ip, now = Date.now()) {
    const e = this.map.get(ip)
    return e && e.until > now ? e : null
  }

  /** Conta mais um. Devolve true quando passou do teto. */
  hit(ip, now = Date.now()) {
    let e = this.entry(ip, now)
    if (!e) {
      if (this.map.size >= this.maxKeys) this.prune(now)
      e = { count: 0, until: now + this.windowMs }
      this.map.set(ip, e)
    }
    e.count++
    return e.count > this.max
  }

  blocked(ip, now = Date.now()) {
    const e = this.entry(ip, now)
    return !!e && e.count >= this.max
  }

  reset(ip) {
    this.map.delete(ip)
  }

  prune(now = Date.now()) {
    for (const [k, e] of this.map) if (e.until <= now) this.map.delete(k)
    // ainda cheio (muitos IPs ao mesmo tempo): solta os mais antigos
    while (this.map.size >= this.maxKeys) this.map.delete(this.map.keys().next().value)
  }
}

// errou a chave/token 30 vezes em 15 min: o IP fica 15 min sem conseguir tentar (API, painel e WebSocket)
export const authFails = new IpCounter({ max: 30, windowMs: 15 * 60_000 })
// usuário e senha do painel: 10 erros em 15 min
export const loginFails = new IpCounter({ max: 10, windowMs: 15 * 60_000 })
// pedidos sem chave nenhuma (páginas, /health, tentativas): 300 por minuto por IP
const anonymous = new IpCounter({ max: 300, windowMs: 60_000 })

/** Cabeçalhos que fecham as portas comuns do navegador (iframe de outro site, sniffing, vazar a URL). */
export function securityHeaders(req, res, next) {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Strict-Transport-Security': 'max-age=31536000',
    'Content-Security-Policy': [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline'",
      "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
      "font-src 'self' https://fonts.gstatic.com",
      // fotos das ofertas e dos perfis vêm de fora (CDN das lojas e do WhatsApp)
      "img-src 'self' data: blob: https:",
      "media-src 'self' blob: https:",
      "connect-src 'self' ws: wss:",
      "frame-ancestors 'none'",
      "object-src 'none'",
      "base-uri 'none'",
      "form-action 'self'"
    ].join('; ')
  })
  next()
}

/** Chave mandada no pedido (cabeçalho apikey ou Authorization: Bearer). */
export const requestKey = req => req.get('apikey') || req.get('authorization')?.replace(/^Bearer\s+/i, '') || ''

/**
 * Corpo JSON: até 50 MB (mídia em base64) só para quem mandou uma chave válida; o resto, 100 KB.
 * Sem isso, qualquer um mandaria corpos enormes sem chave nenhuma para encher a memória.
 */
export function bodyParsers(express, isValidKey) {
  const big = express.json({ limit: '50mb' })
  const small = express.json({ limit: '100kb' })
  return (req, res, next) => (isValidKey(requestKey(req)) ? big : small)(req, res, next)
}

/** Teto de pedidos sem chave por IP e bloqueio de quem errou a chave demais. */
export function gate() {
  return (req, res, next) => {
    const ip = req.ip || 'x'
    if (authFails.blocked(ip)) return res.status(429).set('Retry-After', '900').json({ error: 'muitas tentativas com chave errada: espere 15 minutos' })
    const key = requestKey(req)
    if (!key && anonymous.hit(ip)) return res.status(429).set('Retry-After', '60').json({ error: 'muitos pedidos: espere um minuto' })
    next()
  }
}
