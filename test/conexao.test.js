import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DisconnectReason } from 'baileys'
import { WA_TIMINGS, backoffDelay, isConnectionError } from '../src/connection.js'
import { Instance } from '../src/instance-manager.js'

// número ligado e pareado, sem banco: status em memória e religação só registrada
function liveInstance(sock) {
  const inst = new Instance({ listeners: [] }, { name: 'teste', settings: { timing: {} } })
  inst.setStatus = async s => { inst.status = s }
  inst.reconnects = 0
  inst.connect = async () => { inst.reconnects++ }
  inst.wanted = true
  inst.paired = true
  inst.sock = sock
  inst.status = 'open'
  return inst
}
const fakeSock = (pingOk = true) => ({
  ended: false,
  pings: 0,
  ws: { isOpen: true },
  generateMessageTag: () => 'tag',
  query: async () => { fakeSock.last.pings++; if (!pingOk) throw new Error('timeout') },
  end() { this.ended = true },
  get self() { return this }
})

test('espera crescente até 60s, com variação', () => {
  assert.ok(backoffDelay(0) >= 1600 && backoffDelay(0) <= 2400)
  assert.ok(backoffDelay(3) >= 12_800 && backoffDelay(3) <= 19_200)
  assert.ok(backoffDelay(20) <= WA_TIMINGS.backoffMaxMs * 1.2)
})

test('erro de socket morto x erro comum', () => {
  assert.equal(isConnectionError({ output: { statusCode: 428 } }), true)
  assert.equal(isConnectionError(new Error('Connection Closed')), true)
  assert.equal(isConnectionError(new Error('falha ao baixar a mídia')), false)
})

test('antes de enviar: com tráfego recente não pinga; parado, pinga e segue', async () => {
  const sock = fakeSock(true)
  fakeSock.last = sock
  const inst = liveInstance(sock)
  inst.lastRecvAt = Date.now()
  assert.equal(await inst.ready(), sock)
  assert.equal(sock.pings, 0)
  inst.lastRecvAt = Date.now() - 5 * 60_000
  assert.equal(await inst.ready(), sock)
  assert.equal(sock.pings, 1)
  assert.ok(Date.now() - inst.lastRecvAt < 1000)
})

test('antes de enviar: ping sem resposta derruba, religa e espera a conexão voltar', async () => {
  const sock = fakeSock(false)
  fakeSock.last = sock
  const inst = liveInstance(sock)
  inst.lastRecvAt = 0
  await assert.rejects(inst.ready(1200), /reconectando/)
  assert.equal(sock.ended, true)
  assert.equal(inst.sock, null)
  assert.equal(inst.status, 'connecting')
  clearTimeout(inst.reconnectTimer)
})

test('vigia: socket mudo há mais de 90s é derrubado e religado', async () => {
  const sock = fakeSock(true)
  const inst = liveInstance(sock)
  inst.lastRecvAt = Date.now() - WA_TIMINGS.staleMs - 1000
  inst.watchdog()
  assert.equal(sock.ended, true)
  assert.equal(inst.sock, null)
  assert.ok(inst.reconnectTimer)
  await new Promise(r => setTimeout(r, 20))
  assert.equal(inst.reconnects, 1)
  // pausado: o vigia não mexe
  const paused = liveInstance(null)
  paused.wanted = false
  paused.watchdog()
  assert.equal(paused.reconnectTimer, null)
})

test('outra conexão derrubou esta (connectionReplaced): religa depois de um tempo, não desiste', async () => {
  const sock = fakeSock(true)
  const inst = liveInstance(sock)
  const err = Object.assign(new Error('replaced'), { output: { statusCode: DisconnectReason.connectionReplaced } })
  await inst.onConnectionUpdate(sock, { creds: { me: { id: 'x' } } }, { connection: 'close', lastDisconnect: { error: err } })
  assert.equal(inst.status, 'connecting')
  assert.ok(inst.reconnectTimer)
  assert.match(inst.lastError, /Reconectando sozinho/)
  clearTimeout(inst.reconnectTimer)
})
