import assert from 'node:assert/strict'
import { test } from 'node:test'
import { isIgnored, matchesTrigger, normalizeOptions, defaultOptions, splitText, pickBot } from '../src/chatbots/engine.js'
import { parseTypebot, pickText, typebotMarkdown } from '../src/chatbots/providers.js'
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
  assert.equal(webhookUrlFor({ url: 'https://n8n.x/webhook/wa', byEvents: false }, 'MESSAGES_UPSERT'), 'https://n8n.x/webhook/wa')
  assert.equal(webhookUrlFor({ url: 'https://n8n.x/webhook/wa/', byEvents: true }, 'MESSAGES_UPSERT'), 'https://n8n.x/webhook/wa/messages-upsert')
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

test('gatilhos dos bots', () => {
  const bot = (op, value) => ({ trigger_type: 'keyword', trigger_operator: op, trigger_value: value })
  assert.ok(matchesTrigger(bot('contains', 'menu'), 'Quero o MENU por favor'))
  assert.ok(matchesTrigger(bot('equals', 'oi'), ' Oi '))
  assert.ok(!matchesTrigger(bot('equals', 'oi'), 'oi tudo bem'))
  assert.ok(matchesTrigger(bot('startsWith', 'pedido'), 'Pedido 123'))
  assert.ok(matchesTrigger(bot('endsWith', '?'), 'abre sábado?'))
  assert.ok(matchesTrigger(bot('regex', '^\\d{3}$'), '123'))
  assert.ok(!matchesTrigger(bot('regex', '(['), 'x'))
  assert.ok(matchesTrigger({ trigger_type: 'all' }, ''))
  assert.ok(!matchesTrigger({ trigger_type: 'none' }, 'menu'))
  const bots = [{ id: 1, enabled: true, trigger_type: 'all' }, { id: 2, enabled: true, ...bot('contains', 'pizza') }]
  assert.equal(pickBot(bots, 'quero pizza').id, 2)
  assert.equal(pickBot(bots, 'olá').id, 1)
})

test('opções dos bots e lista de ignorados', () => {
  const o = normalizeOptions({ debounceTime: '-5', splitMessages: 0, ignoreJids: '5511999990000\n@g.us' })
  assert.equal(o.debounceTime, 0)
  assert.equal(o.splitMessages, false)
  assert.equal(o.keywordFinish, defaultOptions().keywordFinish)
  assert.ok(isIgnored(o, '120363000@g.us'))
  assert.ok(isIgnored(o, '5511999990000@s.whatsapp.net'))
  assert.ok(!isIgnored(o, '5511888880000@s.whatsapp.net'))
  assert.deepEqual(splitText('um\n\ndois\n \ntrês'), ['um', 'dois', 'três'])
})

test('respostas dos provedores', () => {
  assert.equal(pickText({ output: 'oi' }), 'oi')
  assert.equal(pickText([{ text: 'a' }, { text: 'b' }]), 'a\n\nb')
  assert.equal(pickText({ data: { answer: 'x' } }), 'x')
  assert.equal(typebotMarkdown('Olá **Maria**, tudo *bem*? [site](https://a.b)'), 'Olá *Maria*, tudo _bem_? site: https://a.b')
  const t = parseTypebot({ messages: [{ type: 'text', content: { markdown: 'Escolha:' } }, { type: 'image', content: { url: 'https://i/x.png' } }], input: { items: [{ content: 'Pizza' }, { content: 'Lanche' }] } })
  assert.deepEqual(t.replies, [{ text: 'Escolha:' }, { mediaType: 'image', url: 'https://i/x.png' }, { text: '1. Pizza\n2. Lanche' }])
  assert.equal(t.ended, false)
  assert.equal(parseTypebot({ messages: [] }).ended, true)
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
