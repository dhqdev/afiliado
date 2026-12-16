import assert from 'node:assert/strict'
import { test } from 'node:test'
import { pedidoDeEntrada } from '../src/utils.js'
import { toEventName } from '../src/events.js'
import { AprovaEntrada, LOTE_APROVACAO, esperaDoPedido, noHorario } from '../src/afiliados/entrada.js'
import { AUTO_DEFAULT, normalizeConfig } from '../src/afiliados/service.js'
import { Instance } from '../src/instance-manager.js'

const TZ = 'America/Sao_Paulo'
// 05/11/2026 em São Paulo (UTC-3)
const as = (h, m = 0) => Date.UTC(2026, 10, 5, h + 3, m)

test('pedido de entrada: número, hora e por onde pediu', () => {
  assert.deepEqual(pedidoDeEntrada({ jid: '70072425046185@lid', request_time: '1780000000', request_method: 'invite_link' }),
    { jid: '70072425046185@lid', numero: null, pedidoEm: new Date(1780000000 * 1000).toISOString(), via: 'invite_link' })
  assert.equal(pedidoDeEntrada({ jid: '70072425046185@lid', phone_number: '5511999990000@s.whatsapp.net' }).numero, '5511999990000')
  assert.equal(pedidoDeEntrada({ jid: '5511999990000:3@s.whatsapp.net' }).numero, '5511999990000')
  assert.equal(pedidoDeEntrada({}).pedidoEm, null)
  assert.equal(toEventName('GROUP_JOIN_REQUEST'), 'group.join-request')
})

test('aprovar sozinho: desligado por padrão, só no horário, 2 a 6 min depois', () => {
  assert.equal(AUTO_DEFAULT.aprovarEntrada, false)
  assert.equal(normalizeConfig({ aprovarEntrada: 'true' }, AUTO_DEFAULT, AUTO_DEFAULT).aprovarEntrada, true)
  const cfg = { horaInicio: '08:00', horaFim: '22:00' }
  assert.equal(noHorario(cfg, as(7, 59), TZ), false)
  assert.equal(noHorario(cfg, as(8, 0), TZ), true)
  assert.equal(noHorario(cfg, as(22, 1), TZ), false)
  assert.equal(esperaDoPedido(() => 0), 120_000)
  assert.equal(esperaDoPedido(() => 1), 360_000)
})

test('aprovar sozinho: lote de até 20, o resto fica para depois; fora do horário espera', async () => {
  const respostas = []
  const pedidos = Array.from({ length: 25 }, (_, i) => ({ jid: `${i}@lid` }))
  const inst = {
    status: 'open',
    pedidosDeEntrada: async () => pedidos,
    responderPedidos: async (grupo, lista, acao) => { respostas.push({ grupo, lista, acao }); return lista.map(jid => ({ jid, ok: true })) }
  }
  const a = { name: 'tekvo', cfg: { grupoDestino: '1@g.us', aprovarEntrada: true, horaInicio: '08:00', horaFim: '22:00' } }
  const af = { tz: TZ, manager: { get: () => inst }, automations: () => [a], rodizio: { postador: () => 'tekvo' } }
  const e = new AprovaEntrada(af)
  const agendou = []
  e.agenda = (x, ms) => agendou.push(ms)
  assert.deepEqual(await e.aprova(a, as(3)), { aprovados: 0, motivo: 'fora do horário' })
  assert.equal(respostas.length, 0)
  const r = await e.aprova(a, as(10))
  assert.equal(r.aprovados, LOTE_APROVACAO)
  assert.equal(r.restantes, 5)
  assert.equal(respostas[0].acao, 'approve')
  assert.equal(respostas[0].lista.length, LOTE_APROVACAO)
  assert.equal(agendou.length, 1)
  // pedido novo no grupo de destino agenda; em outro grupo ou cancelado, não
  const e2 = new AprovaEntrada(af)
  const marcados = []
  e2.agenda = (x, ms) => marcados.push([x.name, ms])
  e2.onPedido({ id: '1@g.us', action: 'created' })
  e2.onPedido({ id: '1@g.us', action: 'revoked' })
  e2.onPedido({ id: '2@g.us', action: 'created' })
  assert.equal(marcados.length, 1)
  assert.equal(marcados[0][0], 'tekvo')
})

test('responder pedidos: só approve/reject, sem repetidos, status 200 = ok', async () => {
  const inst = new Instance({ listeners: [] }, { name: 'teste', settings: { timing: {} } })
  const chamadas = []
  inst.sock = { groupRequestParticipantsUpdate: async (jid, lista, acao) => { chamadas.push({ jid, lista, acao }); return [{ jid: lista[0], status: '200' }, { jid: lista[1], status: '409' }] } }
  inst.status = 'open'
  await assert.rejects(inst.responderPedidos('1@g.us', ['a@lid'], 'kick'), /approve ou reject/)
  await assert.rejects(inst.responderPedidos('1@g.us', [], 'approve'), /ao menos um/)
  const r = await inst.responderPedidos('1@g.us', ['a@lid', 'b@lid', 'a@lid'], 'approve')
  assert.deepEqual(chamadas[0].lista, ['a@lid', 'b@lid'])
  assert.deepEqual(r.map(x => x.ok), [true, false])
})
