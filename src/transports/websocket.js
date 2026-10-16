// WebSocket de eventos: wss://SEU_DOMINIO/ws?apikey=CHAVE&instance=NOME
// - com a API_KEY global, "instance" é opcional (sem ele, recebe de todas as conexões)
// - com o token de uma conexão, recebe só dela
// Cada mensagem é o mesmo JSON que vai para o webhook. Só chegam eventos de conexões com o WebSocket ligado.
import { WebSocketServer } from 'ws'
import { logger } from '../logger.js'

let wss = null

/** Liga o servidor no mesmo HTTP do Express. authenticate(key) -> { global } | { instance } | null */
export function attachWebSocket(server, authenticate) {
  wss = new WebSocketServer({ noServer: true })
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://x')
    if (url.pathname !== '/ws') return socket.destroy()
    const auth = authenticate(url.searchParams.get('apikey') || req.headers.apikey)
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
