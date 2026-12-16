// Ritmo de postagem das ofertas: quando o número postador pode mandar a próxima.
// Funções puras (sem banco): o fluxo de cada número pergunta aqui se é hora de postar.

export const PRESETS = {
  cauteloso: { postsPorDia: 40, intervaloMin: 25, intervaloMax: 45, picoMin: 9, picoMax: 15 },
  normal: { postsPorDia: 60, intervaloMin: 13, intervaloMax: 27, picoMin: 6, picoMax: 11 },
  // ~9 min entre posts fora do pico e ~5 nos picos: dá os 100 na janela padrão (07:00–22:30)
  acelerado: { postsPorDia: 100, intervaloMin: 7, intervaloMax: 12, picoMin: 4, picoMax: 7 }
}

export const MODOS_RITMO = [...Object.keys(PRESETS), 'personalizado']

// horários de pico (almoço e noite): o intervalo encurta
export const PICOS = [
  { nome: 'almoço', de: '11:30', ate: '14:00' },
  { nome: 'noite', de: '20:00', ate: '21:30' }
]

// número recém-pareado: teto de posts por dia nos primeiros 7 dias (dia 1, dia 2...). Número novo postando no volume
// cheio logo de cara é um dos sinais mais fortes de robô/spam; o teto sobe aos poucos e some no 8º dia.
export const AQUECIMENTO = [15, 25, 35, 50, 65, 80, 100]

/** Aquecimento do número pareado em pareadoEm (ms): { dia (1-7), teto } ou null (já aquecido ou sem a data). */
export function aquecimento(pareadoEm, agora = Date.now(), tz = 'America/Sao_Paulo') {
  if (!pareadoEm || pareadoEm > agora) return null
  const d0 = localClock(pareadoEm, tz).dia
  const d1 = localClock(agora, tz).dia
  const dias = Math.round((Date.parse(`${d1}T12:00:00Z`) - Date.parse(`${d0}T12:00:00Z`)) / 86_400_000)
  if (dias < 0 || dias >= AQUECIMENTO.length) return null
  return { dia: dias + 1, teto: AQUECIMENTO[dias] }
}

// menor intervalo entre dois posts quando o número está atrás da meta do dia (minutos)
export const INTERVALO_MINIMO = 2

// chance de pular a vez mesmo estando na hora: abre buracos irregulares na agenda
export const CHANCE_DE_PULAR = 0.1

const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d$/
export const hm = txt => {
  const [h, m] = String(txt).split(':').map(Number)
  return h * 60 + m
}

/** Modo (cauteloso | normal | acelerado | personalizado) + limites efetivos, a partir da configuração do painel. */
export function resolveRitmo(cfg = {}) {
  const modo = MODOS_RITMO.includes(cfg.ritmo) ? cfg.ritmo : 'cauteloso'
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
 * Status do WhatsApp: N ofertas por dia espalhadas na janela de funcionamento.
 * estado: { feitosHoje, ultimoMs } (status postados hoje e o último). Devolve { postar, motivo, proximoEm }.
 */
export function decideStatus({ agora = Date.now(), cfg = {}, estado = {}, tz = 'America/Sao_Paulo' }) {
  const R = resolveRitmo(cfg)
  const porDia = Math.max(1, Math.min(Number(cfg.statusPorDia) || 10, 30))
  const feitos = Number(estado.feitosHoje) || 0
  const ultimoMs = Number(estado.ultimoMs) || 0
  const { minutos } = localClock(agora, tz)
  const ini = hm(R.horaInicio)
  const fim = hm(R.horaFim)
  if (!cfg.statusAtivo) return { postar: false, motivo: 'desligado', proximoEm: null, porDia, feitos }
  if (cfg.envioPausado) return { postar: false, motivo: 'pausado', proximoEm: null, porDia, feitos }
  if (minutos < ini) return { postar: false, motivo: 'fora do horário', proximoEm: at(agora, tz, R.horaInicio), porDia, feitos }
  if (minutos > fim || feitos >= porDia) {
    return { postar: false, motivo: feitos >= porDia ? 'limite do dia' : 'fora do horário', proximoEm: at(agora, tz, R.horaInicio, 1), porDia, feitos }
  }
  // espaço médio entre um status e outro, com 30% de variação para não ficar em hora marcada
  const espaco = Math.max(20, (fim - ini) / porDia)
  let libera
  if (ultimoMs && feitos > 0) {
    libera = ultimoMs + sorteioEstavel(ultimoMs + 104_729, espaco * 0.7, espaco * 1.3) * 60_000
  } else {
    // primeiro do dia: um pouco depois de abrir a janela
    libera = at(agora, tz, R.horaInicio) + sorteioEstavel(Math.floor(agora / 86_400_000), 15, Math.max(20, espaco / 2)) * 60_000
  }
  if (agora < libera) return { postar: false, motivo: 'intervalo', proximoEm: libera, porDia, feitos }
  return { postar: true, motivo: 'na hora', proximoEm: agora, porDia, feitos }
}

/**
 * Decide se dá para postar agora.
 * estado: { enviadosHoje, ultimoMs } (do banco), temFila: há oferta pronta.
 * Devolve { postar, motivo, proximoEm (ms ou null), faixa, intervalo, R }.
 */
export function decide({ agora = Date.now(), cfg = {}, estado = {}, temFila = true, tz = 'America/Sao_Paulo', random = Math.random, teto = null }) {
  const R = resolveRitmo(cfg)
  // aquecimento: menos posts no dia, espalhados pela janela inteira (os intervalos crescem na mesma proporção)
  if (teto && teto < R.postsPorDia) {
    const espaco = Math.max(1, (hm(R.horaFim) - hm(R.horaInicio)) / teto)
    R.postsPorDia = teto
    R.intervaloMin = Math.max(R.intervaloMin, Math.round(espaco * 0.75))
    R.intervaloMax = Math.max(R.intervaloMax, Math.round(espaco * 1.25))
    R.picoMin = Math.max(R.picoMin, Math.round(espaco * 0.5))
    R.picoMax = Math.max(R.picoMax, Math.round(espaco * 0.9))
    R.aquecendo = true
  }
  const { minutos } = localClock(agora, tz)
  const enviadosHoje = Number(estado.enviadosHoje) || 0
  const ultimoMs = Number(estado.ultimoMs) || 0
  const base = { R, enviadosHoje }

  if (cfg.envioPausado) return { ...base, postar: false, motivo: 'pausado', proximoEm: null }
  if (minutos < hm(R.horaInicio)) return { ...base, postar: false, motivo: 'fora do horário', proximoEm: at(agora, tz, R.horaInicio) }
  if (minutos > hm(R.horaFim)) return { ...base, postar: false, motivo: 'fora do horário', proximoEm: at(agora, tz, R.horaInicio, 1) }
  if (enviadosHoje >= R.postsPorDia) return { ...base, postar: false, motivo: 'limite do dia', proximoEm: at(agora, tz, R.horaInicio, 1) }

  const faixa = faixaDoMomento(R, minutos)
  let intervalo = sorteioEstavel(ultimoMs + faixa.semente, faixa.min, faixa.max)
  // posts por dia é a meta (personalizado): se no intervalo escolhido não der para chegar nela até o fim da janela, encurta o
  // intervalo para o ritmo que falta (conta a partir do último post, para todas as sondas darem o mesmo número)
  const desde = ultimoMs && localClock(ultimoMs, tz).dia === localClock(agora, tz).dia ? localClock(ultimoMs, tz).minutos : minutos
  const restantes = R.postsPorDia - enviadosHoje
  const minutosRestantes = hm(R.horaFim) - Math.max(desde, hm(R.horaInicio))
  const necessario = restantes > 0 && minutosRestantes > 0 ? minutosRestantes / restantes : Infinity
  // só no personalizado: nos prontos o número do dia já cabe na janela, e o cauteloso tem que continuar cauteloso
  const atrasado = R.modo === 'personalizado' && !R.aquecendo && intervalo > necessario
  if (atrasado) intervalo = Math.max(INTERVALO_MINIMO, sorteioEstavel(ultimoMs + 31_337, necessario * 0.7, necessario))
  const libera = ultimoMs ? ultimoMs + intervalo * 60_000 : 0
  if (agora < libera) return { ...base, postar: false, motivo: 'intervalo', proximoEm: libera, faixa: faixa.nome, intervalo, atrasado }
  if (!temFila) return { ...base, postar: false, motivo: 'fila vazia', proximoEm: null, faixa: faixa.nome, intervalo }
  // atrás da meta não pula a vez: cada buraco a mais é post que não sai no dia
  if (!atrasado && random() < CHANCE_DE_PULAR) return { ...base, postar: false, motivo: 'pulou a vez', proximoEm: agora + 2 * 60_000, faixa: faixa.nome, intervalo }
  return { ...base, postar: true, motivo: 'na hora', proximoEm: agora, faixa: faixa.nome, intervalo }
}
