// WebSocket de eventos: wss://SEU_DOMINIO/ws?apikey=CHAVE&instance=NOME
// - com a API_KEY global, "instance" é opcional (sem ele, recebe de todas as conexões)
// - com o token de uma conexão, recebe só dela
// Cada mensagem é o mesmo JSON que vai para o webhook. Só chegam eventos de conexões com o WebSocket ligado.
import { WebSocketServer } from 'ws'
import { logger } from '../logger.js'
import { authFails } from '../security.js'

let wss = null

/** IP de quem conectou: o último X-Forwarded-For (posto pelo Traefik) quando vem da rede interna. */
function clientIp(req) {
  const peer = req.socket.remoteAddress || 'x'
  const internal = /^(::ffff:)?(127\.|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)|^::1$|^f[cd]/.test(peer)
  const fwd = String(req.headers['x-forwarded-for'] || '').split(',').map(s => s.trim()).filter(Boolean)
  return internal && fwd.length ? fwd[fwd.length - 1] : peer
}

/** Liga o servidor no mesmo HTTP do Express. authenticate(key) -> { global } | { instance } | null */
export function attachWebSocket(server, authenticate) {
  // só recebe eventos: mensagem do cliente maior que 64 KB derruba a conexão
  wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 })
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://x')
    if (url.pathname !== '/ws') return socket.destroy()
    const ip = clientIp(req)
    if (authFails.blocked(ip)) {
      socket.write('HTTP/1.1 429 Too Many Requests\r\n\r\n')
      return socket.destroy()
    }
    const auth = authenticate(url.searchParams.get('apikey') || req.headers.apikey)
    if (!auth) authFails.hit(ip)
    const wanted = url.searchParams.get('instance') || null
    if (!auth || (auth.instance && wanted && wanted !== auth.instance)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n')
      return socket.destroy()
    }
    wss.handleUpgrade(req, socket, head, ws => {
      ws.instanceFilter = auth.instance || wanted
      ws.isAlive = true
      ws.on('pong', () => (ws.isAlive = true))
      ws.send(JSON.stringify({ event: 'ws.connected', instance: ws.instanceFilter, date_time: new Date().toISOString() }))
    })
  })
  // derruba clientes mortos (proxy/celular sem rede) a cada 30s
  const timer = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.isAlive) ws.terminate()
      else {
        ws.isAlive = false
        ws.ping()
      }
    }
  }, 30_000)
  timer.unref()
  logger.info('WebSocket de eventos em /ws')
}

export function broadcastWs(instanceName, payload) {
  if (!wss) return
  const data = JSON.stringify(payload)
  for (const ws of wss.clients) {
    if (ws.readyState === 1 && (!ws.instanceFilter || ws.instanceFilter === instanceName)) ws.send(data)
  }
}

export const wsClients = () => (wss ? wss.clients.size : 0)
