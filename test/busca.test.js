import assert from 'node:assert/strict'
import { test } from 'node:test'
import { BUSCA_DEFAULT, amazonBuscaDoHtml, mlBuscaDoHtml, mlIdDaUrl, normalizeBusca, precoBr, shopeeDaApi } from '../src/afiliados/busca.js'
import { OpenRouter, legendaModelo, limpaTextoIa, promptDaOferta } from '../src/afiliados/ia.js'

const ML_HTML = `
<ol><li class="ui-search-layout__item"><div class="poly-card poly-card--list">
  <div class="poly-card__portada"><img class="poly-component__picture" data-src="https://http2.mlstatic.com/D_Q_NP_2X_123-MLB1-E.webp" src="data:image/gif;base64,R0"></div>
  <div class="poly-card__content"><h3 class="poly-component__title-wrapper"><a href="https://www.mercadolivre.com.br/fone-bluetooth/p/MLB123456?pdp_filters=x&amp;y=1" class="poly-component__title">Fone Bluetooth &amp; Microfone</a></h3>
  <div class="poly-component__price"><s class="andes-money-amount andes-money-amount--previous andes-money-amount--cents-comma" aria-label="Antes: 249 reais com 90 centavos"><span class="andes-money-amount__currency-symbol">R$</span><span class="andes-money-amount__fraction">249</span><span class="andes-money-amount__cents">90</span></s>
  <div class="poly-price__current"><span class="andes-money-amount andes-money-amount--cents-superscript" aria-label="Agora: 1.129 reais"><span class="andes-money-amount__currency-symbol">R$</span><span class="andes-money-amount__fraction">1.129</span></span><span class="andes-money-amount__discount">48% OFF</span></div></div>
  <div class="poly-component__shipping">Frete grátis</div></div></div></li>
<li class="ui-search-layout__item"><div class="poly-card"><a class="poly-component__title" href="https://click1.mercadolivre.com.br/mclics/clicks/external/MLB/count?a=1">Patrocinado</a><span class="andes-money-amount__fraction">10</span></div></li>
<li class="ui-search-layout__item"><div class="poly-card"><a href="https://produto.mercadolivre.com.br/MLB-998877665-air-fryer-_JM" class="poly-component__title">Air Fryer</a>
  <div class="poly-price__current"><span class="andes-money-amount"><span class="andes-money-amount__fraction">299</span><span class="andes-money-amount__cents">00</span></span></div></div></li></ol>`

test('Mercado Livre: lê os cartões da busca, sem patrocinado', () => {
  const r = mlBuscaDoHtml(ML_HTML)
  assert.equal(r.length, 2)
  assert.equal(r[0].id, 'MLB123456')
  assert.equal(r[0].titulo, 'Fone Bluetooth & Microfone')
  assert.equal(r[0].link, 'https://www.mercadolivre.com.br/fone-bluetooth/p/MLB123456?pdp_filters=x&y=1')
  assert.equal(r[0].preco, 1129)
  assert.equal(r[0].precoAntigo, 249.9)
  assert.equal(r[0].desconto, 48)
  assert.equal(r[0].freteGratis, true)
  assert.match(r[0].imagem, /^https:\/\/http2\.mlstatic\.com\/.+\.jpg$/)
  assert.equal(r[1].id, 'MLB998877665')
  assert.equal(r[1].preco, 299)
  assert.equal(r[1].desconto, 0)
})

test('Mercado Livre: id pelo endereço', () => {
  assert.equal(mlIdDaUrl('https://www.mercadolivre.com.br/x/p/MLB19?wid=MLB555'), 'MLB555')
  assert.equal(mlIdDaUrl('https://produto.mercadolivre.com.br/MLB-123456789-x'), 'MLB123456789')
})

const AMZ_HTML = `
<div role="listitem" data-asin="B0ABCDEF12" data-index="1" data-component-type="s-search-result" class="s-result-item">
  <img class="s-image" src="https://m.media-amazon.com/images/I/71abc._AC_UL320_.jpg" alt="">
  <h2 aria-label="Echo Dot 5ª geração" class="a-size-base-plus"><span>Echo Dot 5ª geração</span></h2>
  <span>4,7 de 5 estrelas</span>
  <span class="a-price" data-a-size="xl"><span class="a-offscreen">R$&nbsp;299,00</span><span aria-hidden="true">R$299</span></span>
  <span class="a-price a-text-price" data-a-strike="true"><span class="a-offscreen">R$&nbsp;429,90</span></span>
</div>
<div data-component-type="s-search-result" data-asin="B0SPONSOR1" class="AdHolder"><h2><span>Patrocinado</span></h2><span class="a-price"><span class="a-offscreen">R$ 10,00</span></span></div>`

test('Amazon: lê a busca, sem patrocinado', () => {
  const r = amazonBuscaDoHtml(AMZ_HTML)
  assert.equal(r.length, 1)
  assert.deepEqual({ ...r[0], imagem: undefined }, {
    loja: 'amazon', id: 'B0ABCDEF12', titulo: 'Echo Dot 5ª geração', link: 'https://www.amazon.com.br/dp/B0ABCDEF12',
    preco: 299, precoAntigo: 429.9, desconto: 30, imagem: undefined, avaliacao: '4,7 de 5'
  })
  assert.equal(r[0].imagem, 'https://m.media-amazon.com/images/I/71abc._AC_SL1000_.jpg')
})

test('preço em reais', () => {
  assert.equal(precoBr('R$ 1.299,90'), 1299.9)
  assert.equal(precoBr('R$ 49,9'), 49.9)
  assert.equal(precoBr('R$ 15'), 15)
})

test('Shopee: produtos da API com preço antigo calculado', () => {
  const r = shopeeDaApi([{ itemId: 99, productName: 'Garrafa', priceMin: '50.00', priceDiscountRate: 50, offerLink: 'https://s.shopee.com.br/abc', productLink: 'https://shopee.com.br/x-i.1.99', imageUrl: 'https://cf.shopee.com.br/file/x', sales: 1200, ratingStar: '4.83' }, { itemId: 1 }])
  assert.equal(r.length, 1)
  assert.equal(r[0].linkAfiliado, 'https://s.shopee.com.br/abc')
  assert.equal(r[0].precoAntigo, 100)
  assert.equal(r[0].avaliacao, '4.8 de 5')
})

test('configuração da busca: começa desligada e corrige valores', () => {
  assert.equal(BUSCA_DEFAULT.ativo, false)
  const c = normalizeBusca({ ativo: 'true', lojas: ['shopee', 'xpto'], intervaloMinutos: 1, porRodada: 50, descontoMinimo: '30' })
  assert.equal(c.ativo, true)
  assert.deepEqual(c.lojas, ['shopee'])
  assert.equal(c.intervaloMinutos, 15)
  assert.equal(c.porRodada, 10)
  assert.equal(c.descontoMinimo, 30)
})

const produto = { loja: 'amazon', titulo: 'Echo Dot', preco: 299, precoAntigo: 429.9, desconto: 30 }

test('legenda sem IA: de/por, desconto e o link no fim', () => {
  const t = legendaModelo(produto, 'https://amzn.to/x')
  assert.match(t, /\*Echo Dot\*/)
  assert.match(t, /~De R\$ 429,90~/)
  assert.match(t, /\*Por R\$ 299,00\* \(30% OFF\)/)
  assert.ok(t.endsWith('👉 https://amzn.to/x'))
})

test('texto da IA: tira links e ** de markdown', () => {
  assert.equal(limpaTextoIa('"**Oferta** boa https://outro.link/x"'), '*Oferta* boa')
  const [sys, user] = promptDaOferta(produto, 'tom animado')
  assert.match(sys.content, /Não escreva link/)
  assert.match(user.content, /tom animado/)
  assert.match(user.content, /R\$ 299,00/)
})

test('OpenRouter: manda a chave e o modelo, devolve a legenda com o nosso link', async () => {
  let chamada
  const fetchImpl = async (url, opts) => {
    chamada = { url, opts }
    return { ok: true, status: 200, json: async () => ({ model: 'openai/gpt-4o-mini', choices: [{ message: { content: 'Echo Dot baratinho! https://concorrente.com' } }] }) }
  }
  const ia = new OpenRouter({ chave: 'sk-or-teste', modelo: 'openai/gpt-4o-mini', fetchImpl })
  const r = await ia.legenda(produto, 'https://amzn.to/meu')
  assert.equal(chamada.url, 'https://openrouter.ai/api/v1/chat/completions')
  assert.equal(chamada.opts.headers.Authorization, 'Bearer sk-or-teste')
  assert.equal(JSON.parse(chamada.opts.body).model, 'openai/gpt-4o-mini')
  assert.equal(r.legenda, 'Echo Dot baratinho!\n\n👉 https://amzn.to/meu')
})

test('OpenRouter: chave recusada e sem crédito viram mensagens claras', async () => {
  const resp = status => async () => ({ ok: false, status, json: async () => ({ error: { message: 'x' } }) })
  await assert.rejects(new OpenRouter({ chave: 'k', fetchImpl: resp(401) }).chat([]), /recusou a chave/)
  await assert.rejects(new OpenRouter({ chave: 'k', fetchImpl: resp(402) }).chat([]), /sem crédito/)
  await assert.rejects(new OpenRouter({ chave: '' }).chat([]), /falta a chave/)
})
