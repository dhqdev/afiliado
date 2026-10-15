import assert from 'node:assert/strict'
import { test } from 'node:test'
import { INSTANCE_NAME_RE, messageText, toDate, toJid, toPlain, fromPlain } from '../src/utils.js'

test('toJid normaliza números e mantém JIDs', () => {
  assert.equal(toJid('+55 (11) 99999-0000'), '5511999990000@s.whatsapp.net')
  assert.equal(toJid('120363000000000000@g.us'), '120363000000000000@g.us')
  assert.equal(toJid(''), '')
})

test('nome de conexão', () => {
  assert.ok(INSTANCE_NAME_RE.test('vendas_01'))
  assert.ok(!INSTANCE_NAME_RE.test('com espaço'))
  assert.ok(!INSTANCE_NAME_RE.test('../x'))
})

test('messageText lê texto e legenda', () => {
  assert.equal(messageText({ message: { conversation: 'oi' } }), 'oi')
  assert.equal(messageText({ message: { imageMessage: { caption: 'foto' } } }), 'foto')
  assert.equal(messageText({ message: { ephemeralMessage: { message: { extendedTextMessage: { text: 'efêmera' } } } } }), 'efêmera')
})

test('toPlain/fromPlain preservam Buffers', () => {
  const plain = toPlain({ a: Buffer.from('xyz'), n: 5 })
  assert.deepEqual(plain.a, { type: 'Buffer', data: Buffer.from('xyz').toString('base64') })
  assert.ok(Buffer.isBuffer(fromPlain(plain).a))
  assert.equal(toDate(1700000000).toISOString(), '2023-11-14T22:13:20.000Z')
})
