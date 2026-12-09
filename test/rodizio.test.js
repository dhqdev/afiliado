import { test } from 'node:test'
import assert from 'node:assert/strict'
import { decideTroca, normalizaRodizio, proximoDaFila, saudeDoNumero } from '../src/afiliados/rodizio.js'

const MIN = 60_000

test('rodízio: próximo da fila dá a volta e pula quem não está pronto', () => {
  const fila = ['a', 'b', 'c', 'd']
  const pronto = n => n !== 'c'
  assert.equal(proximoDaFila(fila, 'b', pronto), 'd')
  assert.equal(proximoDaFila(fila, 'd', pronto), 'a')
  assert.equal(proximoDaFila(fila, null, pronto), 'a')
  assert.equal(proximoDaFila(fila, 'a', () => false), null)
  assert.equal(proximoDaFila(['a'], 'a', () => true), null)
})

test('rodízio: saúde do número da vez', () => {
  assert.equal(saudeDoNumero({ status: 'open' }).ok, true)
  assert.deepEqual(saudeDoNumero({ status: 'connecting' }).imediato, false)
  assert.equal(saudeDoNumero({ status: 'logged_out' }).imediato, true)
  assert.equal(saudeDoNumero({ status: 'close', wanted: false }).imediato, true)
  assert.equal(saudeDoNumero({ status: 'close', wanted: true, lastError: 'forbidden (403)' }).imediato, true)
  assert.equal(saudeDoNumero(null).imediato, true)
  // bloqueado pelo WhatsApp: sai da vez na hora e avisa quando volta a tentar
  const bloq = saudeDoNumero({ status: 'close', wanted: true, bloqueado: true, bloqueadoAte: Date.now() + 3 * 3600_000 })
  assert.equal(bloq.imediato, true)
  assert.match(bloq.motivo, /bloqueado pelo WhatsApp/)
  const falhando = saudeDoNumero({ status: 'open' }, 'Timed Out')
  assert.equal(falhando.ok, false)
  assert.equal(falhando.imediato, false)
})

test('rodízio: espera a tolerância quando o número cai, troca na hora quando é deslogado', () => {
  const base = { numeros: ['a', 'b', 'c'], atual: 'a', toleranciaMin: 60, pronto: n => n !== 'a' }
  const caiu = saudeDoNumero({ status: 'connecting' })
  const agora = 10 * 60 * MIN
  const espera = decideTroca({ ...base, saude: caiu, problemaDesde: agora - 59 * MIN, agora })
  assert.equal(espera.acao, 'esperar')
  assert.equal(espera.trocaEm, agora + MIN)
  assert.deepEqual(decideTroca({ ...base, saude: caiu, problemaDesde: agora - 60 * MIN, agora }), { acao: 'troca', para: 'b' })
  assert.deepEqual(decideTroca({ ...base, saude: saudeDoNumero({ status: 'logged_out' }), problemaDesde: agora, agora }), { acao: 'troca', para: 'b' })
  assert.equal(decideTroca({ ...base, saude: { ok: true }, problemaDesde: null, agora }).acao, 'nada')
  assert.equal(decideTroca({ ...base, pronto: () => false, saude: caiu, problemaDesde: 0, agora }).acao, 'sem_reserva')
})

test('rodízio: sem número da vez, começa pelo primeiro conectado da fila', () => {
  const d = decideTroca({ numeros: ['a', 'b'], atual: null, saude: { ok: false }, agora: 0, toleranciaMin: 60, pronto: n => n === 'b' })
  assert.deepEqual(d, { acao: 'inicio', para: 'b' })
  // o da vez saiu da fila
  assert.equal(decideTroca({ numeros: ['b'], atual: 'a', saude: { ok: true }, agora: 0, toleranciaMin: 60, pronto: () => true }).acao, 'inicio')
})

test('rodízio: configuração normalizada', () => {
  const c = normalizaRodizio({ numeros: ['a', ' b ', 'a', ''], toleranciaMin: '30', ativo: 'true' })
  assert.deepEqual(c.numeros, ['a', 'b'])
  assert.equal(c.toleranciaMin, 30)
  assert.equal(c.ativo, true)
  assert.equal(normalizaRodizio({ toleranciaMin: -5 }).toleranciaMin, 60)
  assert.equal(normalizaRodizio({ ativo: false }, { ativo: true, toleranciaMin: 15, numeros: ['x'] }).ativo, false)
})

test('rodízio: o da vez deslogado e só reserva com envio falhando: passa para ela mesmo assim', () => {
  const d = decideTroca({ numeros: ['a', 'b'], atual: 'a', saude: saudeDoNumero({ status: 'logged_out' }), agora: 0, toleranciaMin: 60, pronto: () => false, conectado: n => n === 'b' })
  assert.deepEqual(d, { acao: 'troca', para: 'b' })
})
