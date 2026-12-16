import assert from 'node:assert/strict'
import { test } from 'node:test'
import sharp from 'sharp'
import { alvoDoCanal, canalInfo } from '../src/canais.js'
import { AUTO_DEFAULT, Afiliados, normalizeConfig } from '../src/afiliados/service.js'

test('canal: entende link, código do convite e JID', () => {
  assert.deepEqual(alvoDoCanal('https://whatsapp.com/channel/0029VaABCdefGHIjkl12345X'), { tipo: 'invite', chave: '0029VaABCdefGHIjkl12345X' })
  assert.deepEqual(alvoDoCanal(' https://www.whatsapp.com/channel/0029VaABCdefGHIjkl12345X?utm=1 '), { tipo: 'invite', chave: '0029VaABCdefGHIjkl12345X' })
  assert.deepEqual(alvoDoCanal('0029VaABCdefGHIjkl12345X'), { tipo: 'invite', chave: '0029VaABCdefGHIjkl12345X' })
  assert.deepEqual(alvoDoCanal('120363401234567890@newsletter'), { tipo: 'jid', chave: '120363401234567890@newsletter' })
  assert.deepEqual(alvoDoCanal('120363401234567890'), { tipo: 'jid', chave: '120363401234567890@newsletter' })
  assert.equal(alvoDoCanal(''), null)
  assert.equal(alvoDoCanal('https://chat.whatsapp.com/abc'), null)
  assert.equal(alvoDoCanal('canal'), null)
})

test('canal: dados da consulta (crua) e da criação (achatada)', () => {
  const consulta = canalInfo({
    id: '120363401234567890@newsletter',
    thread_metadata: { name: { text: 'Achados Tekvo' }, description: { text: 'Ofertas' }, invite: '0029VaABC', subscribers_count: '1532', verification: 'UNVERIFIED' },
    viewer_metadata: { role: 'ADMIN', mute: 'OFF' }
  })
  assert.equal(consulta.nome, 'Achados Tekvo')
  assert.equal(consulta.seguidores, 1532)
  assert.equal(consulta.link, 'https://whatsapp.com/channel/0029VaABC')
  assert.equal(consulta.podePostar, true)
  const seguidor = canalInfo({ id: '1@newsletter', thread_metadata: { name: { text: 'X' } }, viewer_metadata: { role: 'SUBSCRIBER' } })
  assert.equal(seguidor.podePostar, false)
  assert.equal(seguidor.seguidores, null)
  const criado = canalInfo({ id: '2@newsletter', name: 'Novo', description: '', invite: 'ZZZ', subscribers: 0 })
  assert.equal(criado.nome, 'Novo')
  assert.equal(criado.seguidores, 0)
  assert.equal(criado.papel, null)
  assert.equal(canalInfo(null), null)
  assert.equal(canalInfo({}), null)
})

test('canal na automação: só JID de canal; sem canal, sem nome', () => {
  const cfg = normalizeConfig({ canalDestino: '120363401234567890@newsletter', canalNome: 'Achados', canalAtivo: 'false' }, AUTO_DEFAULT, AUTO_DEFAULT)
  assert.equal(cfg.canalDestino, '120363401234567890@newsletter')
  assert.equal(cfg.canalNome, 'Achados')
  assert.equal(cfg.canalAtivo, false)
  const ruim = normalizeConfig({ canalDestino: '1203634-0001@g.us', canalNome: 'x' }, AUTO_DEFAULT, AUTO_DEFAULT)
  assert.equal(ruim.canalDestino, '')
  assert.equal(ruim.canalNome, '')
  assert.equal(AUTO_DEFAULT.canalAtivo, true)
})

test('oferta no grupo repete no canal: postOffer agenda, postCanal manda foto com a legenda', async () => {
  const enviados = []
  const marcas = []
  const agendados = []
  const foto = await sharp({ create: { width: 40, height: 30, channels: 3, background: '#c33' } }).jpeg().toBuffer()
  const inst = { name: 'tekvo', send: async (jid, content) => { enviados.push({ jid, content }); return { key: { id: 'M1' } } } }
  const row = { id: 9, status: 'postando', store: 'mercadolivre', caption: 'Meia Soquete Mash\nDe R$ 149 Por R$ 54\nhttps://meli.la/x', link_affiliate: 'https://meli.la/x' }
  const a = { name: 'tekvo', cfg: { grupoDestino: '1@g.us', postFormato: 'original', canalDestino: '1203@newsletter', canalNome: 'Achados', canalAtivo: true } }
  const fake = {
    getOffer: async () => row,
    auto: () => a,
    sendBlocker: () => null,
    manager: { get: () => inst },
    fotoDaOferta: async () => foto,
    markOffer: async () => {},
    count: () => {},
    agendaCanal: (...args) => agendados.push(args),
    marcaCanal: async (id, erro) => marcas.push({ id, erro })
  }
  await Afiliados.prototype.postOffer.call(fake, 9)
  assert.equal(agendados.length, 1)
  const [, , , caption] = agendados[0]
  const out = await Afiliados.prototype.postCanal.call(fake, row, a, inst, caption)
  assert.deepEqual(out, { ok: true })
  const canal = enviados.at(-1)
  assert.equal(canal.jid, '1203@newsletter')
  assert.ok(canal.content.image)
  assert.equal(canal.content.caption, caption)
  assert.equal(marcas.length, 1)
  assert.equal(marcas[0].id, 9)
  assert.equal(marcas[0].erro, undefined)

  // canal desligado: só o grupo
  agendados.length = 0
  a.cfg.canalAtivo = false
  await Afiliados.prototype.postOffer.call(fake, 9)
  assert.equal(agendados.length, 0)

  // número que não é admin do canal: erro legível na oferta, sem derrubar nada
  inst.send = async () => { throw new Error('not-authorized') }
  const falha = await Afiliados.prototype.postCanal.call(fake, row, a, inst, caption)
  assert.equal(falha.ok, false)
  assert.match(falha.erro, /não é administrador do canal Achados/)
  assert.equal(marcas.at(-1).erro, falha.erro)
})
