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

test('summarizeMessage: conversa com LID usa o número do Alt', async () => {
  const { summarizeMessage } = await import('../src/utils.js')
  const s = summarizeMessage({
    key: { remoteJid: '123456789@lid', remoteJidAlt: '5511999990000@s.whatsapp.net', id: 'ABC', fromMe: false },
    pushName: 'Ana',
    messageTimestamp: 1700000000,
    message: { conversation: 'oi' }
  })
  assert.equal(s.replyTo, '5511999990000@s.whatsapp.net')
  assert.equal(s.phone, '5511999990000')
  assert.equal(s.text, 'oi')
  assert.equal(s.isGroup, false)
  assert.equal(s.hasMedia, false)
  assert.equal(s.timestamp, '2023-11-14T22:13:20.000Z')
})

test('summarizeMessage: grupo responde no grupo e identifica o autor', async () => {
  const { summarizeMessage } = await import('../src/utils.js')
  const s = summarizeMessage({
    key: { remoteJid: '120363000000000000@g.us', participant: '999@lid', participantAlt: '5511888880000@s.whatsapp.net', id: 'X' },
    message: { imageMessage: { caption: 'foto', contextInfo: { stanzaId: 'Q1' } } }
  })
  assert.equal(s.replyTo, '120363000000000000@g.us')
  assert.equal(s.phone, '5511888880000')
  assert.equal(s.mediaType, 'image')
  assert.equal(s.quotedId, 'Q1')
})

test('webhook assina o corpo com HMAC quando há WEBHOOK_TOKEN', async () => {
  const { createHmac } = await import('node:crypto')
  const { config } = await import('../src/config.js')
  const { webhookHeaders } = await import('../src/webhook.js')
  const body = '{"event":"x"}'
  config.webhookToken = ''
  assert.equal(webhookHeaders(body, 'x')['x-ballys-signature'], undefined)
  config.webhookToken = 'segredo'
  const h = webhookHeaders(body, 'x')
  assert.equal(h['x-webhook-token'], 'segredo')
  assert.equal(h['x-ballys-signature'], `sha256=${createHmac('sha256', 'segredo').update(body).digest('hex')}`)
  config.webhookToken = ''
})
