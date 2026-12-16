// Saúde da conexão com o WhatsApp, no mesmo jeito do Planejai (apps/server/src/whatsapp/session.ts):
// religação com espera crescente que nunca desiste, vigia de socket "meio-aberto" (sem tráfego, sem aviso de
// queda), tempo máximo para abrir e um ping antes de enviar quando o número ficou parado.

/** Tempos da conexão. Os testes encurtam. */
export const WA_TIMINGS = {
  // o vigia passa a cada 15s
  watchdogMs: 15_000,
  // ping do próprio Baileys; sem resposta em keepAlive+5s ele fecha com connectionLost
  keepAliveMs: 20_000,
  // conexão aberta sem receber NADA do servidor por esse tempo = socket meio-aberto: derruba e religa
  staleMs: 90_000,
  // sem QR nem conexão aberta nesse tempo = o servidor não respondeu: tenta de novo
  openTimeoutMs: 45_000,
  // espera entre tentativas: base * 2^tentativa, até o máximo (nunca desiste)
  backoffBaseMs: 2_000,
  backoffMaxMs: 60_000,
  // envio pedido com a conexão caindo: espera ela voltar até esse tempo
  readyTimeoutMs: 45_000
}

/** Espera da próxima tentativa (com variação de ±20%, para vários números não religarem juntos). */
export function backoffDelay(attempt, t = WA_TIMINGS) {
  const base = Math.min(t.backoffMaxMs, t.backoffBaseMs * 2 ** attempt)
  return Math.round(base * (0.8 + Math.random() * 0.4))
}

/**
 * Atrasos (ms, contados de agora) para religar `total` conexões uma de cada vez depois de um reinício: a primeira na
 * hora, cada uma das outras `gapMs` (±30%, para não virar um compasso fixo) depois do início da anterior.
 * gapMs 0 = todas juntas.
 */
export function escalonamento(total, gapMs, rand = Math.random) {
  const out = []
  let t = 0
  for (let i = 0; i < total; i++) {
    if (i > 0 && gapMs > 0) t += Math.round(gapMs * (0.7 + rand() * 0.6))
    out.push(t)
  }
  return out
}

/**
 * Espera antes de tentar de novo um número bloqueado (403). O primeiro bloqueio espera `horas`; cada bloqueio
 * seguido (o anterior foi há menos de 48 h) dobra a espera, até 24 h. Insistir logo num número bloqueado só
 * prolonga o bloqueio.
 */
export const BLOQUEIO_SEGUIDO_MS = 48 * 3600_000
export function esperaBloqueio(vezes, horas = 3) {
  const h = Math.min(24, Math.max(1, horas) * 2 ** Math.max(0, vezes - 1))
  return h * 3600_000
}

/** Ping do WhatsApp (w:p): true se o servidor respondeu dentro do prazo. */
export async function pingSocket(sock, timeoutMs) {
  try {
    await sock.query({ tag: 'iq', attrs: { id: sock.generateMessageTag(), to: 's.whatsapp.net', type: 'get', xmlns: 'w:p' }, content: [{ tag: 'ping', attrs: {} }] }, timeoutMs)
    return true
  } catch {
    return false
  }
}

/** Erro de envio que significa "o socket morreu por baixo" (vale derrubar e religar). */
export function isConnectionError(err) {
  const code = err?.output?.statusCode
  if (code !== undefined && [428, 408, 440, 503].includes(code)) return true
  // só erros do próprio socket: falha ao baixar uma mídia de uma URL não derruba a conexão
  return /^connection (closed|terminated|was lost|failure)/i.test(err?.message ?? '')
}

/** O socket ainda está com o websocket aberto? (false só quando o Baileys sabe que fechou) */
export const wsOpen = sock => sock?.ws?.isOpen !== false
