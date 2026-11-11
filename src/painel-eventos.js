// Avisos em tempo real para o painel: "algo mudou" (uma oferta entrou na fila, foi postada, um número caiu...).
// Só diz o tipo e o número, nunca o conteúdo: o painel recebe o aviso e busca de novo o que está na tela,
// pelas mesmas rotas de sempre (que já filtram o que cada um pode ver).
import { EventEmitter } from 'node:events'

const bus = new EventEmitter()
bus.setMaxListeners(0)

/** tipo: ofertas | fluxo | numero. numero: nome da conexão (quando o aviso é de uma só). */
export function avisa(tipo, numero = null) {
  bus.emit('aviso', { tipo, numero })
}

export const ouvir = fn => {
  bus.on('aviso', fn)
  return () => bus.off('aviso', fn)
}

// eventos do WhatsApp que mudam o que o painel mostra (status da conexão, QR, mensagens e grupos)
const DO_NUMERO = new Set(['CONNECTION_UPDATE', 'QRCODE_UPDATED', 'MESSAGES_UPSERT', 'SEND_MESSAGE', 'GROUPS_UPSERT', 'GROUP_UPDATE', 'GROUP_PARTICIPANTS_UPDATE', 'LOGOUT_INSTANCE', 'REMOVE_INSTANCE'])
export const avisaEvento = (instance, key) => {
  if (instance?.name && DO_NUMERO.has(key)) avisa('numero', instance.name)
}

const MUDA = [
  [/^\s*(?:WITH[\s\S]*?\)\s*)?(?:INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+aff_offers\b/i, 'ofertas'],
  [/^\s*INSERT\s+INTO\s+aff_flow_runs\b/i, 'fluxo']
]

/** Envolve o query do banco: escrita em aff_offers ou nova execução do fluxo vira aviso para o painel. */
export function comAvisos(query) {
  return async (sql, params) => {
    const r = await query(sql, params)
    for (const [re, tipo] of MUDA) {
      if (re.test(sql) && (r?.rowCount ?? 1) > 0) avisa(tipo)
    }
    return r
  }
}

/**
 * Rota SSE (text/event-stream). pode(numero) diz se quem está olhando vê aquele número.
 * Os avisos são juntados e saem no máximo um por segundo (uma rajada de mensagens nos grupos vira um aviso só).
 */
export function streamAvisos(req, res, pode = () => true) {
  res.set({
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    // nginx e outros proxies: não segurar o stream
    'X-Accel-Buffering': 'no'
  })
  res.flushHeaders?.()
  res.write('retry: 3000\n\n')
  res.write(`event: pronto\ndata: {}\n\n`)
  let pend = new Map()
  const solta = ouvir(({ tipo, numero }) => {
    if (numero && !pode(numero)) return
    const k = `${tipo}:${numero || ''}`
    if (!pend.has(k)) pend.set(k, { tipo, numero })
  })
  const flush = setInterval(() => {
    if (!pend.size) return
    const lote = [...pend.values()]
    pend = new Map()
    res.write(`event: mudou\ndata: ${JSON.stringify(lote)}\n\n`)
  }, 1000)
  // mantém a conexão viva no Traefik/Cloudflare (que fecham conexão parada)
  const ping = setInterval(() => res.write(': ping\n\n'), 25_000)
  const fim = () => {
    clearInterval(flush)
    clearInterval(ping)
    solta()
  }
  req.on('close', fim)
  res.on('error', fim)
}
