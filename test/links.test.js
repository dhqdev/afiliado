import assert from 'node:assert/strict'
import { test } from 'node:test'
import { amazonAsin, assertPublicUrl, convertMessage, findLinks, mlProductFromHtml, shopeeIds, shopeeSignature, storeOf, tiraConvite, trocaTudo } from '../src/afiliados/links.js'
import { NODE_TYPES, normalizeFlow, presetFlow, saidasDe } from '../src/afiliados/fluxo.js'

const ok = async () => {}

/** fetch de mentira: cada regra é [teste da URL, (url, opts) => Response] */
function fakeFetch(rules, calls = []) {
  return async (url, opts) => {
    calls.push({ url, opts })
    for (const [match, reply] of rules) if (match(url)) return reply(url, opts)
    return new Response('nada', { status: 404 })
  }
}

test('links: acha as lojas pelo host, sem cair em "banana.com"', () => {
  const l = findLinks('veja https://banana.com/a.co e https://amzn.to/x1, https://s.shopee.com.br/abc. e https://meli.la/2Xy https://chat.whatsapp.com/K')
  assert.deepEqual(l.map(x => x.loja), [null, 'amazon', 'shopee', 'mercadolivre', null])
  assert.equal(storeOf('https://amzn.divulgador.link/q'), 'amazon')
  assert.equal(storeOf('https://www.amazon.com.br/dp/B0FPPL35W1'), 'amazon')
  assert.equal(storeOf('https://evil.com/?u=amazon.com.br'), null)
})

test('links: ids de Shopee, ASIN e produto do Mercado Livre', () => {
  assert.deepEqual(shopeeIds('https://shopee.com.br/Nome-i.822103155.22094451403?x=1'), { shopId: '822103155', itemId: '22094451403' })
  assert.deepEqual(shopeeIds('https://shopee.com.br/opaanlp/822103155/22094451403'), { shopId: '822103155', itemId: '22094451403' })
  assert.equal(amazonAsin('https://www.amazon.com.br/gp/aw/d/b076n2s8fv?tag=x'), 'B076N2S8FV')
  const html = '<script>{"id":"show_product","label":"Ir","url":"https:\\u002F\\u002Fwww.mercadolivre.com.br\\u002Fup\\u002FMLBU1468785177?pdp_filters=item_id%3AMLB4261717374"}</script><meta property="og:image" content="https://http2.mlstatic.com/D_NQ_NP_123-O.webp">'
  const p = mlProductFromHtml(html)
  assert.equal(p.itemId, 'MLB4261717374')
  assert.equal(p.relUrl, 'mercadolivre.com.br/up/MLBU1468785177')
  assert.equal(p.imagem, 'https://http2.mlstatic.com/D_NQ_NP_2X_123-O.jpg')
})

test('links: legenda sem convite e troca do mais longo para o mais curto', () => {
  assert.equal(tiraConvite('Oferta!\n\n🔗 Convide amigos: https://chat.whatsapp.com/AbC-1\n\n\nfim'), 'Oferta!\n\nfim')
  assert.equal(trocaTudo('a https://x.co/1 b https://x.co/12', [{ de: 'https://x.co/1', para: 'A' }, { de: 'https://x.co/12', para: 'B' }]), 'a A b B')
  assert.match(shopeeSignature('1', '2', '{}', 's'), /^[a-f0-9]{64}$/)
})

test('links: barra endereço interno vindo de link de terceiro', async () => {
  await assert.rejects(assertPublicUrl('http://127.0.0.1:3000/api'), /interno/)
  await assert.rejects(assertPublicUrl('http://10.0.1.5/'), /interno/)
  await assert.rejects(assertPublicUrl('http://[::1]/'), /interno/)
  await assert.rejects(assertPublicUrl('file:///etc/passwd'), /http/)
})

test('conversão: Amazon (dois saltos sem cookie) e Shopee assinada, numa mensagem só', async () => {
  const calls = []
  const fetchImpl = fakeFetch([
    [u => u.startsWith('https://amzlink.to/'), () => new Response('', { status: 302, headers: { location: 'https://amzn.to/zz' } })],
    [u => u.startsWith('https://amzn.to/'), () => new Response('', { status: 301, headers: { location: 'https://www.amazon.com.br/dp/B0FPPL35W1?tag=outro-20&ref=x' } })],
    [u => u.includes('sitestripe'), () => Response.json({ shortUrl: 'https://amzn.to/meu' })],
    [u => u.startsWith('https://s.shopee.com.br/'), () => new Response('', { status: 301, headers: { location: 'https://shopee.com.br/x-i.111111.222222222?mmp_pid=outro' } })],
    [u => u.includes('open-api.affiliate.shopee'), (u, o) => Response.json({ data: { generateShortLink: { shortLink: 'https://s.shopee.com.br/meu' }, productOfferV2: { nodes: [{ imageUrl: 'https://cf.shopee/foto.jpg' }] } }, query: o.body })]
  ], calls)
  const cfg = { tagAmazon: 'minha-20', marketplaceIdAmazon: '526970', cookieAmazon: 'session-id=1', shopeeAppId: 'app', shopeeAppSecret: 'seg' }
  const r = await convertMessage('Fone https://amzlink.to/a1 e cupom https://s.shopee.com.br/c9', cfg, { fetchImpl, check: ok, buscarFoto: true })
  assert.equal(r.legenda, 'Fone https://amzn.to/meu e cupom https://s.shopee.com.br/meu')
  assert.equal(r.loja, 'amazon')
  assert.equal(r.produtoId, 'B0FPPL35W1')
  assert.equal(r.naoConvertidos.length, 0)
  // o cookie da Amazon só foi para a Amazon (os encurtadores são de terceiros)
  for (const c of calls) if (!c.url.includes('amazon.com.br')) assert.equal(c.opts.headers.Cookie, undefined, c.url)
  assert.equal(calls.find(c => c.url.includes('sitestripe')).opts.headers.Cookie, 'session-id=1')
  assert.match(decodeURIComponent(calls.find(c => c.url.includes('sitestripe')).url), /dp\/B0FPPL35W1\?tag=minha-20/)
  // a URL da Shopee foi limpa (sem o rastreio de quem postou) e a assinatura vai no cabeçalho
  const shopee = calls.find(c => c.url.includes('open-api'))
  assert.match(shopee.opts.body, /shopee\.com\.br\/product\/111111\/222222222/)
  assert.match(shopee.opts.headers.Authorization, /^SHA256 Credential=app,Timestamp=\d+,Signature=[a-f0-9]{64}$/)
})

test('conversão: link que não vira seu fica marcado (e o segundo do Mercado Livre sai da legenda)', async () => {
  const fetchImpl = fakeFetch([[u => u.startsWith('https://amzn.to/'), () => new Response('', { status: 404 })]])
  const r = await convertMessage('A https://amzn.to/x', { tagAmazon: 't-20' }, { fetchImpl, check: ok })
  assert.equal(r.trocas.length, 0)
  assert.equal(r.naoConvertidos[0].erro, 'o link não abriu na Amazon')
  const ml = await convertMessage('A https://meli.la/1 B https://meli.la/2', {}, { fetchImpl, check: ok })
  assert.match(ml.naoConvertidos[0].erro, /cookie/)
  assert.equal(ml.trocas[0].para, '')
  assert.doesNotMatch(ml.legenda, /meli\.la\/2/)
})

test('fluxo: o pronto é válido, toda seta liga nós que existem e gatilho não recebe seta', () => {
  const { flow, bound } = normalizeFlow(presetFlow())
  assert.equal(flow.nodes.length, presetFlow().nodes.length)
  assert.equal(flow.links.length, presetFlow().links.length)
  assert.deepEqual(bound, {})
  const ids = new Set(flow.nodes.map(n => n.id))
  for (const l of flow.links) assert.ok(ids.has(l.from) && ids.has(l.to))
  for (const t of Object.keys(NODE_TYPES)) assert.ok(saidasDe(t).length >= 1)
  const lixo = normalizeFlow({
    nodes: [{ id: 'a', type: 'gatilho.ritmo', params: { ritmo: 'normal', horaInicio: '25:00' } }, { id: 'b', type: 'nao.existe' }, { id: 'c', type: 'logica.se', params: { op: 'xyz' } }],
    links: [{ from: 'c', to: 'a' }, { from: 'a', to: 'c' }, { from: 'c', out: 5, to: 'c' }, { from: 'a', to: 'c' }]
  })
  assert.deepEqual(lixo.flow.nodes.map(n => n.id), ['a', 'c'])
  assert.deepEqual(lixo.flow.links, [{ from: 'a', out: 0, to: 'c' }])
  // ritmo mora na configuração do número; hora inválida é ignorada
  assert.deepEqual(lixo.bound, { ritmo: 'normal' })
  assert.equal(lixo.flow.nodes[1].params.op, 'contem')
})

test('captura: só lojas com a conta de afiliado preenchida', async () => {
  const { lojasConfiguradas } = await import('../src/afiliados/links.js')
  assert.deepEqual(lojasConfiguradas({}), [])
  assert.deepEqual(lojasConfiguradas({ cookieMercadoLivre: 'c', tagMercadoLivre: 't' }), ['mercadolivre'])
  assert.deepEqual(lojasConfiguradas({ cookieMercadoLivre: 'c' }), [])
  assert.deepEqual(lojasConfiguradas({ shopeeAppId: '1', shopeeAppSecret: 's', tagAmazon: 'x-20' }), ['shopee', 'amazon'])
})
