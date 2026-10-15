import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DailyCounter, RateLimiter, SerialQueue, rand, typingDuration } from '../src/humanizer.js'

const cfg = { typingCharsPerSec: 10, typingMinMs: 1000, typingMaxMs: 8000 }

test('typingDuration acompanha o tamanho do texto e respeita os limites', () => {
  assert.equal(typingDuration('oi', cfg, () => 0.5), 1000)
  assert.equal(typingDuration('x'.repeat(50), cfg, () => 0.5), 5000)
  assert.equal(typingDuration('x'.repeat(50), cfg, () => 0), 4000)
  assert.equal(typingDuration('x'.repeat(500), cfg, () => 1), 8000)
})

test('rand fica dentro do intervalo', () => {
  for (let i = 0; i < 200; i++) {
    const n = rand(5, 9)
    assert.ok(n >= 5 && n <= 9)
  }
})

test('RateLimiter: intervalo mínimo e teto por minuto', () => {
  let now = 0
  const rl = new RateLimiter({ minIntervalMs: 1000, perMinute: 3 }, () => now)
  assert.equal(rl.waitTime(), 0)
  rl.sent.push(now)
  assert.equal(rl.waitTime(), 1000)
  now = 1000
  rl.sent.push(now)
  now = 2000
  rl.sent.push(now)
  now = 3000
  // 3 envios no último minuto: libera quando o primeiro (t=0) completar 60s
  assert.equal(rl.waitTime(), 57_000)
  now = 60_000
  assert.equal(rl.waitTime(), 0)
})

test('RateLimiter: teto por hora', () => {
  let now = 0
  const rl = new RateLimiter({ perHour: 2 }, () => now)
  rl.sent.push(0, 10_000)
  now = 20_000
  assert.equal(rl.waitTime(), 3_580_000)
})

test('SerialQueue executa em ordem e recusa quando cheia', async () => {
  const q = new SerialQueue(2)
  const order = []
  const a = q.run(async () => {
    await new Promise(r => setTimeout(r, 20))
    order.push('a')
  })
  const b = q.run(async () => order.push('b'))
  await assert.rejects(q.run(async () => {}), err => err.status === 429)
  await Promise.all([a, b])
  assert.deepEqual(order, ['a', 'b'])
  await q.run(async () => order.push('c'))
  assert.deepEqual(order, ['a', 'b', 'c'])
})

test('DailyCounter zera na virada do dia', () => {
  let d = new Date(2026, 9, 15, 23, 59)
  const c = new DailyCounter(() => d)
  c.add()
  c.add()
  assert.equal(c.today(), 2)
  d = new Date(2026, 9, 16, 0, 1)
  assert.equal(c.today(), 0)
})
