// Comportamento "humano" no envio: fila por conexão, limite de ritmo, digitando/gravando,
// leitura antes de responder e online só enquanto está ativo. Tudo isso reduz a chance de o
// WhatsApp marcar o número como automação (restrição ou banimento).
import { sleep } from './utils.js'

/** Inteiro aleatório entre min e max (inclusive). */
export function rand(min, max) {
  const lo = Math.min(min, max)
  const hi = Math.max(min, max)
  return Math.floor(lo + Math.random() * (hi - lo + 1))
}

/**
 * Quanto tempo "digitando" para um texto: tamanho / velocidade, com ±20% de variação,
 * preso entre typingMinMs e typingMaxMs.
 */
export function typingDuration(text, { typingCharsPerSec, typingMinMs, typingMaxMs }, random = Math.random) {
  const chars = String(text || '').length
  const base = (chars / Math.max(1, typingCharsPerSec)) * 1000
  const jittered = base * (0.8 + random() * 0.4)
  return Math.round(Math.min(typingMaxMs, Math.max(typingMinMs, jittered)))
}

/**
 * Limite de envios por conexão: intervalo mínimo entre envios e teto por minuto e por hora.
 * Quando o teto é atingido, espera (não descarta) até abrir vaga.
 */
export class RateLimiter {
  constructor({ minIntervalMs = 0, perMinute = 0, perHour = 0 } = {}, now = Date.now) {
    this.minIntervalMs = minIntervalMs
    this.perMinute = perMinute
    this.perHour = perHour
    this.now = now
    this.sent = [] // timestamps da última hora
  }

  /** Quantos ms faltam para poder enviar agora (0 = pode). */
  waitTime() {
    const now = this.now()
    this.sent = this.sent.filter(t => now - t < 3600_000)
    let wait = 0
    const last = this.sent[this.sent.length - 1]
    if (last !== undefined && this.minIntervalMs) wait = Math.max(wait, last + this.minIntervalMs - now)
    const lastMinute = this.sent.filter(t => now - t < 60_000)
    if (this.perMinute && lastMinute.length >= this.perMinute) {
      wait = Math.max(wait, lastMinute[lastMinute.length - this.perMinute] + 60_000 - now)
    }
    if (this.perHour && this.sent.length >= this.perHour) {
      wait = Math.max(wait, this.sent[this.sent.length - this.perHour] + 3600_000 - now)
    }
    return Math.max(0, wait)
  }

  async acquire() {
    for (let w = this.waitTime(); w > 0; w = this.waitTime()) await sleep(w)
    this.sent.push(this.now())
  }
}

/** Executa tarefas uma de cada vez, em ordem. Recusa quando a fila passa de maxPending. */
export class SerialQueue {
  constructor(maxPending = 100) {
    this.maxPending = maxPending
    this.pending = 0
    this.tail = Promise.resolve()
  }

  run(task) {
    if (this.maxPending && this.pending >= this.maxPending) {
      const err = new Error(`fila de envio cheia (${this.pending} mensagens aguardando); tente de novo mais tarde`)
      err.status = 429
      return Promise.reject(err)
    }
    this.pending++
    const result = this.tail.then(task)
    this.tail = result.catch(() => {}).finally(() => this.pending--)
    return result
  }
}

/** Conta "contatos frios" (quem nunca falou com o número) por dia. */
export class DailyCounter {
  constructor(now = () => new Date()) {
    this.now = now
    this.day = null
    this.count = 0
  }

  today() {
    const d = this.now()
    const key = `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`
    if (key !== this.day) {
      this.day = key
      this.count = 0
    }
    return this.count
  }

  add() {
    this.today()
    this.count++
  }
}

/**
 * Ritmos prontos para o comportamento humano de cada conexão (aba Comportamento do painel).
 * "natural" usa os valores das variáveis de ambiente; os outros sobrescrevem só os tempos.
 */
export const PACE_PRESETS = {
  rapido: {
    label: 'Rápido',
    desc: 'Atendimento ágil: responde em 1 a 2 segundos e digita depressa. Bom para quem já conversa com o número.',
    values: { reactionMinMs: 700, reactionMaxMs: 1800, typingCharsPerSec: 18, typingMinMs: 900, typingMaxMs: 7000, readingCharsPerSec: 40, autoReadMinMs: 1000, autoReadMaxMs: 4000, offlineAfterMs: 30000 }
  },
  natural: {
    label: 'Natural',
    desc: 'O equilíbrio padrão: parece uma pessoa com o celular na mão.',
    values: {}
  },
  calmo: {
    label: 'Calmo',
    desc: 'Mais devagar e mais seguro: ideal para número novo ou aquecendo. Leva de 5 a 25 segundos por resposta.',
    values: { reactionMinMs: 3000, reactionMaxMs: 8000, typingCharsPerSec: 8, typingMinMs: 2500, typingMaxMs: 20000, readingCharsPerSec: 15, autoReadMinMs: 5000, autoReadMaxMs: 30000, offlineAfterMs: 60000 }
  }
}

/** Tempos que dá para ajustar à mão por conexão (o painel monta os campos a partir daqui). */
export const TIMING_FIELDS = [
  { key: 'reactionMinMs', label: 'Tempo para abrir a conversa (mín.)', unit: 's', help: 'Antes de começar a digitar, como quem pega o celular.' },
  { key: 'reactionMaxMs', label: 'Tempo para abrir a conversa (máx.)', unit: 's' },
  { key: 'readingCharsPerSec', label: 'Velocidade de leitura', unit: 'letras/s', help: 'Antes de responder, "lê" o que o cliente mandou: mensagens longas levam mais tempo.' },
  { key: 'typingCharsPerSec', label: 'Velocidade de digitação', unit: 'letras/s', help: 'Uma pessoa digita de 5 a 15 letras por segundo no celular.' },
  { key: 'typingMaxMs', label: '"Digitando..." no máximo', unit: 's', help: 'Teto para textos longos.' },
  { key: 'autoReadMinMs', label: 'Marcar como lida após (mín.)', unit: 's', help: 'Com "Marcar mensagens como lidas" ligado.' },
  { key: 'autoReadMaxMs', label: 'Marcar como lida após (máx.)', unit: 's' },
  { key: 'offlineAfterMs', label: 'Sair do online depois de', unit: 's', help: 'Tempo parado até ficar offline de novo.' }
]

const TIMING_LIMITS = { typingCharsPerSec: [2, 60], readingCharsPerSec: [5, 120] }

/** Limpa os tempos enviados pelo painel/API: só chaves conhecidas, números dentro de limites razoáveis. */
export function normalizeTiming(input = {}) {
  const out = {}
  for (const { key } of TIMING_FIELDS) {
    const v = Number(input?.[key])
    if (input?.[key] === undefined || input?.[key] === null || input?.[key] === '' || !Number.isFinite(v)) continue
    const [lo, hi] = TIMING_LIMITS[key] || [0, 600_000]
    out[key] = Math.round(Math.min(hi, Math.max(lo, v)))
  }
  if (input?.typingPauses !== undefined) out.typingPauses = !!input.typingPauses
  return out
}

/** Tempos valendo para uma conexão: ambiente < ritmo escolhido < ajustes à mão. */
export function effectiveTiming(base, settings = {}) {
  const preset = PACE_PRESETS[settings.pace]?.values || {}
  const t = { readingCharsPerSec: 25, typingPauses: true, ...base, ...preset, ...(settings.timing || {}) }
  // mínimo nunca acima do máximo
  if (t.reactionMinMs > t.reactionMaxMs) t.reactionMaxMs = t.reactionMinMs
  if (t.autoReadMinMs > t.autoReadMaxMs) t.autoReadMaxMs = t.autoReadMinMs
  if (t.typingMinMs > t.typingMaxMs) t.typingMinMs = t.typingMaxMs
  return t
}

/** Quanto tempo "lendo" as mensagens recebidas antes de responder (máx. 8s). */
export function readingDuration(chars, charsPerSec = 25, random = Math.random) {
  if (!chars) return 0
  const base = (chars / Math.max(1, charsPerSec)) * 1000
  return Math.round(Math.min(8000, base * (0.8 + random() * 0.4)))
}

/**
 * Divide um "digitando..." longo em partes com uma pausa no meio, como quem para para pensar
 * ou apaga e reescreve. Devolve [{ state, ms }]. Textos curtos ficam numa parte só.
 */
export function typingPlan(ms, { pauses = true, state = 'composing' } = {}, random = Math.random) {
  if (!pauses || state !== 'composing' || ms < 5000) return [{ state, ms }]
  const first = Math.round(ms * (0.5 + random() * 0.25))
  const pause = Math.round(800 + random() * 1700)
  return [{ state, ms: first }, { state: 'paused', ms: pause }, { state, ms: Math.max(800, ms - first) }]
}
