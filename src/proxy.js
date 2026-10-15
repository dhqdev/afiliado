// Proxy por conexão: o tráfego do WhatsApp daquele número sai pelo IP do proxy.
// Útil para não colocar muitos números no mesmo IP da VM (um dos sinais que o WhatsApp observa).
import https from 'node:https'
import { HttpsProxyAgent } from 'https-proxy-agent'
import { SocksProxyAgent } from 'socks-proxy-agent'

export const PROXY_PROTOCOLS = ['http', 'https', 'socks4', 'socks5']

/** { enabled, protocol, host, port, username, password } -> URL do proxy, ou null se desligado/incompleto */
export function proxyUrl(p) {
  if (!p?.enabled || !p.host || !p.port) return null
  const protocol = PROXY_PROTOCOLS.includes(p.protocol) ? p.protocol : 'http'
  const auth = p.username ? `${encodeURIComponent(p.username)}:${encodeURIComponent(p.password || '')}@` : ''
  return `${protocol}://${auth}${p.host}:${p.port}`
}

export function proxyAgent(p) {
  const url = proxyUrl(p)
  if (!url) return undefined
  return url.startsWith('socks') ? new SocksProxyAgent(url) : new HttpsProxyAgent(url)
}

/** Descobre o IP de saída pelo proxy (botão "Testar" do painel). */
export function testProxy(p) {
  const agent = proxyAgent({ ...p, enabled: true })
  if (!agent) return Promise.resolve({ ok: false, error: 'preencha host e porta' })
  const started = Date.now()
  return new Promise(resolve => {
    const req = https.get('https://api.ipify.org?format=json', { agent, timeout: 10_000 }, res => {
      let body = ''
      res.on('data', c => (body += c))
      res.on('end', () => {
        try {
          resolve({ ok: true, ip: JSON.parse(body).ip, ms: Date.now() - started })
        } catch {
          resolve({ ok: false, error: `resposta inesperada (HTTP ${res.statusCode})` })
        }
      })
    })
    req.on('timeout', () => req.destroy(new Error('tempo esgotado')))
    req.on('error', err => resolve({ ok: false, error: err.code || err.message, ms: Date.now() - started }))
  })
}

/** Versão para mostrar no painel: senha nunca volta. */
export const publicProxy = p => ({ enabled: false, protocol: 'http', host: '', port: '', username: '', ...p, password: undefined, hasPassword: !!p?.password })
