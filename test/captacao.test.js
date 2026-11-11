import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MENSAGEM_PADRAO, codigoDoLink, montaMensagem, noHorario, normalizeCaptacao, numerosDaLista, pedeSair, primeiroNome, tetoDia } from '../src/afiliados/captacao.js'

const LINK = 'https://chat.whatsapp.com/Gu9S6CCbFSsGMe1CKowL61'

test('captação: mensagem troca nome, grupo e link e sorteia as opções', () => {
  const primeira = () => 0
  const txt = montaMensagem('{Oi|Olá}{, {nome}|}! Vi você no *{grupo}*: {link}', { nome: 'ana paula 🔥', grupo: 'Promo {top|x}', link: LINK }, primeira)
  assert.equal(txt, `Oi, Ana! Vi você no *Promo {top|x}*: ${LINK}`)
})

test('captação: sem nome não sobra vírgula solta', () => {
  const txt = montaMensagem('Oi, {nome}! Tudo bem?', { nome: '' }, () => 0)
  assert.equal(txt, 'Oi! Tudo bem?')
})

test('captação: mensagem padrão sempre leva o link e o SAIR', () => {
  for (let i = 0; i < 20; i++) {
    const txt = montaMensagem(MENSAGEM_PADRAO, { nome: 'Bruno', grupo: 'Achados', link: LINK })
    assert.ok(txt.includes(LINK))
    assert.ok(txt.includes('*SAIR*'))
    assert.ok(!/[{}|]/.test(txt), txt)
  }
})

test('captação: entende quem pede para sair', () => {
  for (const t of ['SAIR', 'sair', ' *Sair*', 'Pare por favor', 'não quero', 'Nao quero mais', 'stop']) assert.ok(pedeSair(t), t)
  for (const t of ['Quero entrar!', 'saindo agora de casa', 'obrigado', '']) assert.ok(!pedeSair(t), t)
})

test('captação: limites ficam dentro do seguro', () => {
  const c = normalizeCaptacao({ limiteDia: 500, intervaloMin: 30, intervaloMax: 5, horaInicio: '25:00' })
  assert.ok(c.limiteDia <= tetoDia())
  assert.equal(c.intervaloMin, 5)
  assert.equal(c.intervaloMax, 30)
  assert.equal(c.horaInicio, '09:00')
  assert.throws(() => normalizeCaptacao({ link: 'https://exemplo.com' }), /convite de grupo/)
})

test('captação: lista de exclusão, código do link, nome e horário', () => {
  assert.deepEqual(numerosDaLista('(11) 99999-0000\n5521988887777, 123'), ['5511999990000', '5521988887777'])
  assert.equal(codigoDoLink(LINK), 'Gu9S6CCbFSsGMe1CKowL61')
  assert.equal(primeiroNome('~ JOÃO silva'), 'João')
  assert.equal(primeiroNome('📱'), '')
  const cfg = { horaInicio: '09:00', horaFim: '20:00' }
  assert.ok(noHorario(cfg, Date.UTC(2026, 10, 5, 18, 0), 'America/Sao_Paulo'))
  assert.ok(!noHorario(cfg, Date.UTC(2026, 10, 5, 2, 0), 'America/Sao_Paulo'))
})
