// Leitura das legendas capturadas: cada grupo escreve de um jeito, o post sai sempre no mesmo layout.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cupomDaLegenda, descricaoDaLegenda, layoutOferta, precosDaLegenda, tituloDaLegenda } from '../src/afiliados/status-link.js'
import { mlProductFromHtml } from '../src/afiliados/links.js'

const L = 'https://meli.la/AAA'
const precos = t => {
  const p = precosDaLegenda(t)
  return [p.de, p.por, p.nota]
}

test('legenda: o formato do Promos Clube do Homem sai no layout dos grupos grandes', () => {
  const leg = `CAMISA BOA SEM GASTAR UM ABSURDO\n_várias cores disponíveis_\n\nCamisa Masculina Slim De Malha Eco Com Botões De Madeira (P ao GG)\n\nDe R$ 59 Por R$ 39\nCupom: *CLIENTEVIP* 🎟️\n\nLoja Verificada no ML\n${L}`
  assert.equal(layoutOferta(leg, { link: L }),
    `🛒 Camisa Masculina Slim De Malha Eco Com Botões De Madeira (P ao GG)\n\n❌ ~De: R$ 59,00~\n💸 *Por R$ 39,00* 🚨🔥\n\n🎟️ Cupom: CLIENTEVIP\n\n👉🔗 ${L}`)
})

test('legenda: parcelas, cupom em reais e frete não viram o preço', () => {
  assert.deepEqual(precos('Smart TV 50" Samsung 4K\n💰 R$ 2.199,00 à vista\n💳 ou 10x de R$ 239,90 sem juros'), ['', 'R$ 2.199,00', ''])
  assert.deepEqual(precos('Tênis Nike Revolution 7\nDe ~R$ 399,99~ por R$ 249,99\n🎟️ Cupom de R$ 20 OFF: NIKE20'), ['R$ 399,99', 'R$ 249,99', ''])
  assert.deepEqual(precos('Kit Panelas Tramontina\nPor R$ 299,90\nFrete grátis acima de R$ 79'), ['', 'R$ 299,90', ''])
  assert.deepEqual(precos('Fone JBL\nR$ 199\nEconomize R$ 200'), ['', 'R$ 199,00', ''])
})

test('legenda: Antes/Agora, riscado sem palavra, emojis no lugar de De/Por e preço sem R$', () => {
  assert.deepEqual(precos('Fone JBL Tune 520BT\n\nAntes: R$ 399,00\nAgora: R$ 199,00'), ['R$ 399,00', 'R$ 199,00', ''])
  assert.deepEqual(precos('Garrafa Stanley 1,4L\n~R$ 449~\nR$ 289'), ['R$ 449,00', 'R$ 289,00', ''])
  assert.deepEqual(precos('Cafeteira Oster\n❌ R$ 999,00\n✅ R$ 649,00'), ['R$ 999,00', 'R$ 649,00', ''])
  assert.deepEqual(precos('Panela Electrolux 6L\nDe 599,90 por 379,90'), ['R$ 599,90', 'R$ 379,90', ''])
  assert.deepEqual(precos('Produto Legal\nDe:\nR$ 59\nPor:\nR$ 39'), ['R$ 59,00', 'R$ 39,00', ''])
})

test('legenda: Pix x cartão e "a partir de"', () => {
  assert.deepEqual(precos('Air Fryer Mondial 4L\n\nR$ 279,90 no Pix\nR$ 299,90 no cartão'), ['', 'R$ 279,90', 'no Pix'])
  assert.deepEqual(precos('Kit 3 Cuecas Lupo\nA partir de R$ 49,90'), ['', 'R$ 49,90', 'a partir de'])
  assert.equal(descricaoDaLegenda('Kit 3 Cuecas Lupo\nA partir de R$ 49,90', 'mercadolivre'), 'A partir de R$ 49,90 | Mercado Livre')
  assert.match(layoutOferta(`Air Fryer Mondial 4L Family\nR$ 279,90 no Pix\nR$ 299,90 no cartão\n${L}`, { link: L }), /💸 \*Por R\$ 279,90 no Pix\* 🚨🔥/)
})

test('legenda: nome do produto mesmo com chamada, avaliação ou tudo numa linha', () => {
  assert.equal(tituloDaLegenda('⭐⭐⭐⭐⭐ 4,9 (12 mil avaliações)\n+10 mil vendidos\nCaneca Térmica Inox 500ml Com Tampa\nR$ 39,90'), 'Caneca Térmica Inox 500ml Com Tampa')
  assert.equal(tituloDaLegenda('Echo Dot 5ª geração com Alexa\nVendido e entregue pela Amazon com frete grátis Prime e muito mais'), 'Echo Dot 5ª geração com Alexa')
  assert.equal(tituloDaLegenda(`Mouse Logitech G203 por R$ 99,90 ${L}`), 'Mouse Logitech G203')
  assert.equal(tituloDaLegenda('MENOR PREÇO HISTÓRICO 📉\nBaixou muito!\nSSD Kingston NV2 1TB M.2 NVMe\nde R$ 499 por R$ 329'), 'SSD Kingston NV2 1TB M.2 NVMe')
  // sem nome de produto: a legenda vai como veio (melhor que um post com "🛒 olha isso")
  assert.equal(tituloDaLegenda(`olha isso 😱\n${L}`), '')
  assert.equal(layoutOferta(`olha isso 😱\n${L}`, { link: L }), `olha isso 😱\n${L}`)
})

test('legenda: cupom com o código na linha de baixo e mensagem com vários produtos', () => {
  assert.equal(cupomDaLegenda('Perfume Malbec\nPor R$ 159,90\n🎟️ CUPOM:\nBOTI15'), 'CUPOM: BOTI15')
  assert.equal(cupomDaLegenda('Aplique o cupom 5%OFF no anúncio'), 'Aplique o cupom 5%OFF no anúncio')
  const lista = 'Kit de ofertas do dia\n1. Fone Bluetooth Lenovo R$ 49 https://meli.la/A1\n2. Mouse Gamer Redragon R$ 89 https://meli.la/B2'
  assert.equal(layoutOferta(lista, { link: 'https://meli.la/A1' }), lista)
})

test('legenda: nome do produto vem da página do Mercado Livre (para legenda que não traz)', () => {
  const html = '<meta property="og:url" content="https://produto.mercadolivre.com.br/MLB-123456-camisa"><meta property="og:title" content="Camisa Polo Masculina Piquet &amp; Bordada | Mercado Livre">'
  assert.equal(mlProductFromHtml(html).titulo, 'Camisa Polo Masculina Piquet & Bordada')
  // página de perfil de outro afiliado: o título é dele, não do produto
  const perfil = '<script>{"id":"show_product","url":"https://www.mercadolivre.com.br/p/MLB999"}</script><meta property="og:title" content="Achados do Fulano">'
  assert.equal(mlProductFromHtml(perfil).titulo, '')
})

test('painel ao vivo: escrita nas ofertas e no fluxo vira aviso, leitura não', async () => {
  const { comAvisos, ouvir } = await import('../src/painel-eventos.js')
  const avisos = []
  const solta = ouvir(a => avisos.push(a.tipo))
  const q = comAvisos(async sql => ({ rowCount: /nada/.test(sql) ? 0 : 1 }))
  await q('SELECT * FROM aff_offers')
  await q("UPDATE aff_offers SET status = 'enviada' WHERE id = 1")
  await q('DELETE FROM aff_offers WHERE id = 1 -- nada')
  await q('INSERT INTO aff_flow_runs (x) VALUES (1)')
  solta()
  assert.deepEqual(avisos, ['ofertas', 'fluxo'])
})

test('foto do grupo: a tarja com o @ do outro grupo vira a sua marca; foto sem tarja fica igual', async () => {
  const fs = await import('node:fs')
  const { achaMarca, trocaMarca } = await import('../src/afiliados/marca.js')
  const com = fs.readFileSync(new URL('./fixtures/marca-achadosmasculinos.png', import.meta.url))
  const onde = await achaMarca(com)
  // a tarja "@achadosmasculinos" fica embaixo, à esquerda do meio
  assert.ok(onde && onde.x > 20 && onde.x < 60 && onde.y > 230 && onde.y < 260 && onde.w > 110 && onde.h < 45, JSON.stringify(onde))
  const r = await trocaMarca(com, '@achadostekvo')
  assert.equal(r.trocou, true)
  const sem = fs.readFileSync(new URL('./fixtures/sem-marca.png', import.meta.url))
  const igual = await trocaMarca(sem, '@achadostekvo')
  assert.equal(igual.trocou, false)
  assert.equal(igual.buffer, sem)
  assert.equal((await trocaMarca(com, '')).trocou, false)
  // tarja encostada numa camiseta azul-marinho (o escuro do tecido não pode grudar nela)
  const escura = await achaMarca(fs.readFileSync(new URL('./fixtures/marca-sobre-tecido-escuro.png', import.meta.url)))
  assert.ok(escura && escura.x < 60 && escura.y > 840 && escura.y < 890 && escura.w > 330 && escura.w < 420 && escura.h < 110, JSON.stringify(escura))
  // tarja grudada numa cueca preta (vira uma mancha só com o tecido): acha pela faixa do texto, embaixo,
  // e não confunde com nada encostado na borda da foto
  const colada = await achaMarca(fs.readFileSync(new URL('./fixtures/marca-colada-em-tecido-preto.png', import.meta.url)))
  assert.ok(colada && colada.x < 40 && colada.y > 250 && colada.y < 300 && colada.w > 100 && colada.h < 50, JSON.stringify(colada))
})
