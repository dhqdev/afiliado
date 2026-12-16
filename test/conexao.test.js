import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DisconnectReason } from 'baileys'
import { WA_TIMINGS, backoffDelay, escalonamento, esperaBloqueio, isConnectionError } from '../src/connection.js'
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

test('espera do bloqueio: começa em horas e dobra a cada bloqueio seguido, até 24 h', () => {
  const h = ms => ms / 3600_000
  assert.equal(h(esperaBloqueio(1)), 3)
  assert.equal(h(esperaBloqueio(2)), 6)
  assert.equal(h(esperaBloqueio(3)), 12)
  assert.equal(h(esperaBloqueio(4)), 24)
  assert.equal(h(esperaBloqueio(9)), 24)
  assert.equal(h(esperaBloqueio(1, 5)), 5)
})

test('caiu (rede) religa na hora; bloqueado (403) espera horas e ninguém insiste antes', async () => {
  const sock = fakeSock(true)
  const inst = liveInstance(sock)
  inst.save = async () => {}
  const caiu = Object.assign(new Error('lost'), { output: { statusCode: DisconnectReason.connectionLost } })
  await inst.onConnectionUpdate(sock, { creds: { me: { id: 'x' } } }, { connection: 'close', lastDisconnect: { error: caiu } })
  assert.equal(inst.status, 'connecting')
  assert.ok(inst.reconnectTimer)
  clearTimeout(inst.reconnectTimer)
  inst.reconnectTimer = null

  const sock2 = fakeSock(true)
  inst.sock = sock2
  inst.status = 'open'
  const bloq = Object.assign(new Error('forbidden'), { output: { statusCode: DisconnectReason.forbidden } })
  const antes = Date.now()
  await inst.onConnectionUpdate(sock2, { creds: { me: { id: 'x' } } }, { connection: 'close', lastDisconnect: { error: bloq } })
  assert.equal(inst.status, 'close')
  assert.equal(inst.wanted, true)
  assert.equal(inst.bloqueado, true)
  assert.equal(inst.bloqueios, 1)
  assert.ok(inst.bloqueadoAte - antes >= 3 * 3600_000 - 1000)
  assert.match(inst.lastError, /bloqueou o número/)
  assert.ok(inst.bloqueioTimer)
  assert.equal(inst.view().bloqueadoAte !== null, true)
  // o vigia e a religação comum não mexem enquanto espera
  inst.watchdog()
  inst.scheduleReconnect('teste')
  assert.equal(inst.reconnectTimer, null)

  // tentou de novo e bloqueou outra vez logo: a espera dobra
  inst.bloqueadoAte = Date.now() - 1
  await inst.onConnectionUpdate(null, { creds: { me: { id: 'x' } } }, { connection: 'close', lastDisconnect: { error: bloq } })
  assert.equal(inst.bloqueios, 2)
  assert.ok(inst.bloqueadoAte - Date.now() >= 6 * 3600_000 - 1000)

  // o fim da espera conecta sozinho
  inst.bloqueadoAte = Date.now() + 5
  inst.agendaDesbloqueio()
  await new Promise(r => setTimeout(r, 1100))
  assert.equal(inst.reconnects, 1)
  clearTimeout(inst.bloqueioTimer)
})

test('reinício: religa um número de cada vez, com variação no intervalo', () => {
  assert.deepEqual(escalonamento(0, 10_000), [])
  assert.deepEqual(escalonamento(3, 0), [0, 0, 0])
  assert.deepEqual(escalonamento(3, 10_000, () => 0.5), [0, 10_000, 20_000])
  const d = escalonamento(20, 10_000)
  assert.equal(d[0], 0)
  for (let i = 1; i < d.length; i++) {
    const gap = d[i] - d[i - 1]
    assert.ok(gap >= 7_000 && gap <= 13_000, `intervalo ${gap}`)
  }
})

test('reinício: na fila o vigia não religa antes da hora; Pausar e Conectar tiram da fila', async () => {
  const inst = liveInstance(null)
  inst.sock = null
  inst.status = 'close'
  inst.wanted = false
  await inst.religarDepois(60_000)
  assert.equal(inst.status, 'connecting')
  assert.ok(inst.religaEm > Date.now())
  assert.ok(inst.view().religaEm)
  inst.watchdog()
  assert.equal(inst.reconnectTimer, null)
  assert.equal(inst.reconnects, 0)
  // Pausar no meio: sai da fila e não conecta mais sozinho
  await inst.stop()
  assert.equal(inst.religaEm, null)
  assert.equal(inst.religaTimer, null)
  // de novo na fila; Conectar fura a fila (é pedido de quem está no painel)
  await inst.religarDepois(60_000)
  await Instance.prototype.connect.call(Object.assign(inst, { openSocket: async () => { inst.reconnects++ } }))
  assert.equal(inst.religaEm, null)
  assert.equal(inst.reconnects, 1)
  // sem atraso: conecta na hora, sem passar pela fila
  const outro = liveInstance(null)
  outro.status = 'close'
  outro.religarDepois(0)
  assert.equal(outro.reconnects, 1)
  assert.equal(outro.religaEm, null)
})
