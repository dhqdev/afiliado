// Ritmo de postagem das ofertas: quando o número postador pode mandar a próxima.
// Funções puras (sem banco): o n8n chama /api/afiliados/tick a cada 2 minutos e o Ballys decide aqui.

export const PRESETS = {
  cauteloso: { postsPorDia: 40, intervaloMin: 25, intervaloMax: 45, picoMin: 9, picoMax: 15 },
  normal: { postsPorDia: 60, intervaloMin: 13, intervaloMax: 27, picoMin: 6, picoMax: 11 }
}

// horários de pico (almoço e noite): o intervalo encurta
export const PICOS = [
  { nome: 'almoço', de: '11:30', ate: '14:00' },
  { nome: 'noite', de: '20:00', ate: '21:30' }
]

// chance de pular a vez mesmo estando na hora: abre buracos irregulares na agenda
export const CHANCE_DE_PULAR = 0.1

const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/
export const hm = txt => {
  const [h, m] = String(txt).split(':').map(Number)
  return h * 60 + m
}

/** Modo (cauteloso | normal | personalizado) + limites efetivos, a partir da configuração do painel. */
export function resolveRitmo(cfg = {}) {
  const modo = ['cauteloso', 'normal', 'personalizado'].includes(cfg.ritmo) ? cfg.ritmo : 'cauteloso'
  const r = { modo, ...(PRESETS[modo] || PRESETS.cauteloso) }
  if (modo === 'personalizado') {
    for (const k of Object.keys(PRESETS.cauteloso)) {
      const n = Number(cfg[k])
      if (Number.isFinite(n) && n > 0) r[k] = Math.round(n)
    }
    if (r.intervaloMax < r.intervaloMin) r.intervaloMax = r.intervaloMin
    if (r.picoMax < r.picoMin) r.picoMax = r.picoMin
  }
  r.horaInicio = HORA_RE.test(cfg.horaInicio || '') ? cfg.horaInicio : '07:00'
  r.horaFim = HORA_RE.test(cfg.horaFim || '') ? cfg.horaFim : '22:30'
  return r
}

/** Data (AAAA-MM-DD), minutos do dia e diferença para UTC no fuso informado. */
export function localClock(ms, tz) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
      .formatToParts(new Date(ms))
      .map(p => [p.type, p.value])
  )
  const asUtc = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second)
  return {
    dia: `${parts.year}-${parts.month}-${parts.day}`,
    minutos: +parts.hour * 60 + +parts.minute,
    offsetMs: asUtc - Math.floor(ms / 1000) * 1000
  }
}

/** Momento (ms) em que o relógio local marca "hh:mm" no dia de hoje + dias. */
function at(ms, tz, hhmm, plusDays = 0) {
  const { dia, offsetMs } = localClock(ms, tz)
  const [y, mo, d] = dia.split('-').map(Number)
  const min = hm(hhmm)
  return Date.UTC(y, mo - 1, d + plusDays, Math.floor(min / 60), min % 60) - offsetMs
}

// Sorteio estável: todas as sondas calculam o mesmo intervalo para o mesmo último envio.
// Se sorteasse de novo a cada 2 min, uma rodada com número baixo liberaria o envio
// e o intervalo real viraria sempre o mínimo da faixa.
export function sorteioEstavel(semente, min, max) {
  const x = Math.sin(semente) * 10000
  return Math.round(min + (x - Math.floor(x)) * (max - min))
}

/** Faixa de intervalo (pico ou normal) no minuto do dia informado. */
export function faixaDoMomento(R, minutos) {
  for (const [i, p] of PICOS.entries()) {
    if (minutos >= hm(p.de) && minutos < hm(p.ate)) return { nome: p.nome, min: R.picoMin, max: R.picoMax, semente: (i + 1) * 7919 }
  }
  return { nome: 'normal', min: R.intervaloMin, max: R.intervaloMax, semente: 0 }
}

/**
 * Decide se dá para postar agora.
 * estado: { enviadosHoje, ultimoMs } (do banco), temFila: há oferta pronta.
 * Devolve { postar, motivo, proximoEm (ms ou null), faixa, intervalo, R }.
 */
export function decide({ agora = Date.now(), cfg = {}, estado = {}, temFila = true, tz = 'America/Sao_Paulo', random = Math.random }) {
  const R = resolveRitmo(cfg)
  const { minutos } = localClock(agora, tz)
  const enviadosHoje = Number(estado.enviadosHoje) || 0
  const ultimoMs = Number(estado.ultimoMs) || 0
  const base = { R, enviadosHoje }

  if (cfg.envioPausado) return { ...base, postar: false, motivo: 'pausado', proximoEm: null }
  if (minutos < hm(R.horaInicio)) return { ...base, postar: false, motivo: 'fora do horário', proximoEm: at(agora, tz, R.horaInicio) }
  if (minutos > hm(R.horaFim)) return { ...base, postar: false, motivo: 'fora do horário', proximoEm: at(agora, tz, R.horaInicio, 1) }
  if (enviadosHoje >= R.postsPorDia) return { ...base, postar: false, motivo: 'limite do dia', proximoEm: at(agora, tz, R.horaInicio, 1) }

  const faixa = faixaDoMomento(R, minutos)
  const intervalo = sorteioEstavel(ultimoMs + faixa.semente, faixa.min, faixa.max)
  const libera = ultimoMs ? ultimoMs + intervalo * 60_000 : 0
  if (agora < libera) return { ...base, postar: false, motivo: 'intervalo', proximoEm: libera, faixa: faixa.nome, intervalo }
  if (!temFila) return { ...base, postar: false, motivo: 'fila vazia', proximoEm: null, faixa: faixa.nome, intervalo }
  if (random() < CHANCE_DE_PULAR) return { ...base, postar: false, motivo: 'pulou a vez', proximoEm: agora + 2 * 60_000, faixa: faixa.nome, intervalo }
  return { ...base, postar: true, motivo: 'na hora', proximoEm: agora, faixa: faixa.nome, intervalo }
}
