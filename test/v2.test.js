import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DEFAULT_EVENTS, normalizeEvents, toEventKey, toEventName } from '../src/events.js'
import { normalizeEventsConfig, normalizeSettings } from '../src/instance-manager.js'
import { contactContent, locationContent, mediaContent, pollContent, reactionContent } from '../src/messages.js'
import { proxyUrl, publicProxy } from '../src/proxy.js'
import { webhookUrlFor } from '../src/webhook.js'

test('nomes de evento no formato da Evolution', () => {
  assert.equal(toEventKey('messages.upsert'), 'MESSAGES_UPSERT')
  assert.equal(toEventKey('messages-upsert'), 'MESSAGES_UPSERT')
  assert.equal(toEventName('MESSAGES_UPSERT'), 'messages.upsert')
  assert.equal(toEventName('GROUP_PARTICIPANTS_UPDATE'), 'group-participants.update')
  assert.deepEqual(normalizeEvents(['messages.upsert', 'MESSAGES_UPSERT', 'nao-existe', 'call']), ['MESSAGES_UPSERT', 'CALL'])
  assert.ok(DEFAULT_EVENTS.includes('MESSAGES_UPSERT'))
})

test('webhook por eventos acrescenta o nome do evento na URL', () => {
  assert.equal(webhookUrlFor({ url: 'https://sistema.x/webhook/wa', byEvents: false }, 'MESSAGES_UPSERT'), 'https://sistema.x/webhook/wa')
  assert.equal(webhookUrlFor({ url: 'https://sistema.x/webhook/wa/', byEvents: true }, 'MESSAGES_UPSERT'), 'https://sistema.x/webhook/wa/messages-upsert')
})

test('configuração de eventos valida a URL e normaliza os eventos', () => {
  const ev = normalizeEventsConfig({ webhook: { enabled: true, url: ' https://x.com/h ', events: ['messages.upsert'] } })
  assert.equal(ev.webhook.url, 'https://x.com/h')
  assert.deepEqual(ev.webhook.events, ['MESSAGES_UPSERT'])
  assert.throws(() => normalizeEventsConfig({ webhook: { enabled: true, url: 'ftp://x' } }), /http/)
  // desligado não exige URL
  assert.equal(normalizeEventsConfig({ webhook: { enabled: false } }).webhook.enabled, false)
})

test('configurações de comportamento só aceitam as chaves conhecidas', () => {
  const s = normalizeSettings({ rejectCall: 1, msgCall: 'só texto', alwaysOnline: 0, hacker: true })
  assert.equal(s.rejectCall, true)
  assert.equal(s.msgCall, 'só texto')
  assert.equal(s.alwaysOnline, false)
  assert.equal('hacker' in s, false)
})

test('conteúdo das mensagens', () => {
  const audio = mediaContent({ mediatype: 'audio', media: 'https://x/a.ogg' })
  assert.equal(audio.ptt, true)
  assert.match(audio.mimetype, /ogg/)
  assert.equal(mediaContent({ mediatype: 'document', media: 'https://x/f.pdf' }).fileName, 'arquivo')
  assert.throws(() => mediaContent({ mediatype: 'gif', media: 'x' }), /mediatype/)
  assert.deepEqual(locationContent({ latitude: '-23.5', longitude: -46.6 }).location.degreesLatitude, -23.5)
  assert.match(contactContent([{ fullName: 'Ana; Lima', phoneNumber: '+55 11 99999-0000' }]).contacts.contacts[0].vcard, /waid=5511999990000/)
  assert.throws(() => pollContent({ name: 'x', values: ['só uma'] }))
  assert.equal(reactionContent({ id: 'A', remoteJid: 'j' }, '👍').react.text, '👍')
})

test('proxy: URL e senha escondida', () => {
  assert.equal(proxyUrl({ enabled: true, protocol: 'socks5', host: 'p.x', port: '1080', username: 'u', password: 'p@ss' }), 'socks5://u:p%40ss@p.x:1080')
  assert.equal(proxyUrl({ enabled: false, host: 'p.x', port: 1 }), null)
  const pub = publicProxy({ enabled: true, host: 'p.x', port: '1', password: 'segredo' })
  assert.ok(!pub.password)
  assert.equal(pub.hasPassword, true)
})
