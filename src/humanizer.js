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
