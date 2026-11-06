import assert from 'node:assert/strict'
import { test } from 'node:test'
import { agrupaCupons, lerAlertaCupons, normalizeCupons, textoCupons } from '../src/afiliados/cupons.js'
import { paginaMl } from '../src/afiliados/links.js'

const ALERTA = `NOVOS CUPONS NO ML

Tecnologia e Eletrodomésticos
🎟️🎟️ FAVORITO
10% OFF no site em compras a partir de R$149, limitado a R$200.

🎟️🎟️ OFFNOML
10% OFF no site em compras a partir de R$149, limitado a R$200.

*Moda*
🎟️🎟️ *MODASEMPRE*
12% OFF no site em compras a partir de R$79, limitado a R$60.

Saúde
🎟️🎟️ SAUDEMELI
10% OFF no site em compras a partir de R$79, limitado a R$40.

👉 Ative aqui e pesquise pelo produto desejado: https://meli.la/2q9hZMz`

test('cupons: lê o alerta dos grupos grandes', () => {
  const r = lerAlertaCupons(ALERTA)
  assert.equal(r.titulo, 'NOVOS CUPONS NO ML')
  assert.equal(r.itens.length, 4)
  assert.deepEqual(r.itens[1], { categoria: 'Tecnologia e Eletrodomésticos', codigo: 'OFFNOML', descricao: '10% OFF no site em compras a partir de R$149, limitado a R$200.' })
  assert.equal(r.itens[2].categoria, 'Moda')
  assert.equal(r.itens[2].codigo, 'MODASEMPRE')
  assert.equal(r.link, 'https://meli.la/2q9hZMz')
  assert.equal(r.chamada, '👉 Ative aqui e pesquise pelo produto desejado:')
})

test('cupons: texto sem cupom não é alerta', () => {
  assert.equal(lerAlertaCupons('Fone bluetooth\nPor R$ 99\nhttps://meli.la/abc'), null)
  assert.equal(lerAlertaCupons('Cupom: FRETE10 em tudo', { minCupons: 2 }), null)
  assert.equal(lerAlertaCupons('Cupom: FRETE10 em tudo').itens[0].codigo, 'FRETE10')
})

test('cupons: monta o texto com categoria em negrito, ingressos e o link no fim', () => {
  const cfg = normalizeCupons({ itens: lerAlertaCupons(ALERTA).itens })
  const t = textoCupons(cfg, 'https://meli.la/MEU')
  assert.ok(t.startsWith('NOVOS CUPONS NO ML\n\n*Tecnologia e Eletrodomésticos*\n🎟️🎟️ *FAVORITO*\n10% OFF'))
  assert.ok(t.includes('limitado a R$200.\n\n🎟️🎟️ *OFFNOML*\n'))
  assert.ok(t.includes('\n\n*Moda*\n🎟️🎟️ *MODASEMPRE*\n'))
  assert.ok(t.endsWith('👉 Ative aqui e pesquise pelo produto desejado: https://meli.la/MEU'))
  // o texto lido de volta dá a mesma lista
  assert.deepEqual(lerAlertaCupons(t).itens, cfg.itens)
})

test('cupons: categoria em branco fica na de cima; limpa o que chega', () => {
  assert.equal(agrupaCupons([{ categoria: 'A', codigo: 'X' }, { categoria: '', codigo: 'Y' }, { categoria: 'B', codigo: 'Z' }]).length, 2)
  const c = normalizeCupons({ itens: [{ codigo: ' ab c ' }, { codigo: '' }], horasEntre: 999, link: 'javascript:alert(1)', imagemModo: 'x' })
  assert.deepEqual(c.itens.map(i => i.codigo), ['abc'])
  assert.equal(c.horasEntre, 72)
  assert.equal(c.link, 'https://www.mercadolivre.com.br/cupons')
  assert.equal(c.imagemModo, 'pagina')
})

test('link de afiliado de página do ML: sem o rastreio de quem divulgou', () => {
  assert.equal(paginaMl('https://www.mercadolivre.com.br/cupons?matt_tool=123&matt_word=x&q=a'), 'mercadolivre.com.br/cupons?q=a')
  assert.equal(paginaMl('https://exemplo.com/cupons'), '')
})
