import assert from 'node:assert/strict'
import { test } from 'node:test'
import { confereCookie, lojaKey, validadeMercadoLivre } from '../src/afiliados/cookies.js'
import { AQUECIMENTO, aquecimento, decide, decideStatus, localClock, resolveRitmo, sorteioEstavel } from '../src/afiliados/ritmo.js'
import { AUTO_DEFAULT, CONFIG_DEFAULT, filaOrderSql, normalizeConfig, offerInput, publicConfig } from '../src/afiliados/service.js'

const TZ = 'America/Sao_Paulo'
// 05/11/2026 às 15:00 em São Paulo (UTC-3)
const QUINZE_HORAS = Date.UTC(2026, 10, 5, 18, 0)
const nunca = () => 0.99

test('relógio local no fuso de São Paulo', () => {
  const c = localClock(QUINZE_HORAS, TZ)
  assert.equal(c.dia, '2026-11-05')
  assert.equal(c.minutos, 15 * 60)
  assert.equal(c.offsetMs, -3 * 3600_000)
})

test('ritmo: cauteloso por padrão e personalizado corrige faixas invertidas', () => {
  assert.equal(resolveRitmo({}).modo, 'cauteloso')
  assert.equal(resolveRitmo({}).postsPorDia, 40)
  const r = resolveRitmo({ ritmo: 'personalizado', postsPorDia: 10, intervaloMin: 30, intervaloMax: 5, horaInicio: '25:00' })
  assert.equal(r.postsPorDia, 10)
  assert.equal(r.intervaloMax, 30)
  assert.equal(r.horaInicio, '07:00')
})

test('ritmo: posta na hora quando não há envio anterior', () => {
  const d = decide({ agora: QUINZE_HORAS, cfg: {}, estado: {}, tz: TZ, random: nunca })
  assert.equal(d.postar, true)
  assert.equal(d.motivo, 'na hora')
})

test('ritmo: respeita pausa, horário e limite do dia', () => {
  assert.equal(decide({ agora: QUINZE_HORAS, cfg: { envioPausado: true }, tz: TZ }).motivo, 'pausado')
  const seisDaManha = Date.UTC(2026, 10, 5, 9, 0)
  const d = decide({ agora: seisDaManha, cfg: {}, tz: TZ })
  assert.equal(d.motivo, 'fora do horário')
  assert.equal(d.proximoEm, Date.UTC(2026, 10, 5, 10, 0)) // 07:00 local
  assert.equal(decide({ agora: QUINZE_HORAS, cfg: {}, estado: { enviadosHoje: 40 }, tz: TZ }).motivo, 'limite do dia')
})

test('ritmo: espera o intervalo sorteado depois do último envio', () => {
  const ultimoMs = QUINZE_HORAS - 5 * 60_000
  const d = decide({ agora: QUINZE_HORAS, cfg: {}, estado: { ultimoMs }, tz: TZ, random: nunca })
  assert.equal(d.motivo, 'intervalo')
  assert.ok(d.intervalo >= 25 && d.intervalo <= 45)
  assert.equal(d.proximoEm, ultimoMs + d.intervalo * 60_000)
  const depois = decide({ agora: ultimoMs + 46 * 60_000, cfg: {}, estado: { ultimoMs }, tz: TZ, random: nunca })
  assert.equal(depois.postar, true)
})

test('ritmo: fila vazia e "pulou a vez"', () => {
  assert.equal(decide({ agora: QUINZE_HORAS, cfg: {}, temFila: false, tz: TZ }).motivo, 'fila vazia')
  assert.equal(decide({ agora: QUINZE_HORAS, cfg: {}, tz: TZ, random: () => 0 }).motivo, 'pulou a vez')
})

test('ritmo personalizado: encurta o intervalo para chegar na meta do dia, sem pular a vez', () => {
  const cfg = { ritmo: 'personalizado', postsPorDia: 170, intervaloMin: 5, intervaloMax: 9, picoMin: 3, picoMax: 6, horaInicio: '08:00', horaFim: '21:30' }
  // 15:00 local com 60 postados: faltam 110 em 390 min, ~3,5 min por post (o intervalo pedido é 5 a 9)
  const ultimoMs = QUINZE_HORAS
  const d = decide({ agora: QUINZE_HORAS + 60_000, cfg, estado: { ultimoMs, enviadosHoje: 60 }, tz: TZ, random: () => 0 })
  assert.equal(d.atrasado, true)
  assert.ok(d.intervalo >= 2 && d.intervalo <= 4, `intervalo ${d.intervalo}`)
  const depois = decide({ agora: ultimoMs + d.intervalo * 60_000, cfg, estado: { ultimoMs, enviadosHoje: 60 }, tz: TZ, random: () => 0 })
  assert.equal(depois.postar, true)
  // em dia com a meta, segue o intervalo configurado
  const emDia = decide({ agora: QUINZE_HORAS + 60_000, cfg, estado: { ultimoMs, enviadosHoje: 120 }, tz: TZ, random: nunca })
  assert.equal(emDia.atrasado, false)
  assert.ok(emDia.intervalo >= 5 && emDia.intervalo <= 9)
})

test('aquecimento: número recém-pareado tem teto que sobe por dia e some no 8º dia', () => {
  assert.equal(aquecimento(null, QUINZE_HORAS, TZ), null)
  assert.deepEqual(aquecimento(QUINZE_HORAS - 3600_000, QUINZE_HORAS, TZ), { dia: 1, teto: AQUECIMENTO[0] })
  assert.deepEqual(aquecimento(QUINZE_HORAS - 2 * 86_400_000, QUINZE_HORAS, TZ), { dia: 3, teto: AQUECIMENTO[2] })
  assert.equal(aquecimento(QUINZE_HORAS - 7 * 86_400_000, QUINZE_HORAS, TZ), null)
  // pareado às 23:50 conta como dia 1; às 00:10 do dia seguinte já é o dia 2 (dia do calendário local)
  const meiaNoite = Date.UTC(2026, 10, 6, 3, 0)
  assert.equal(aquecimento(meiaNoite - 10 * 60_000, meiaNoite + 10 * 60_000, TZ).dia, 2)
})

test('ritmo com teto do aquecimento: limite do dia menor e intervalos mais longos', () => {
  const cfg = { ritmo: 'normal' }
  const d = decide({ agora: QUINZE_HORAS, cfg, estado: { enviadosHoje: 15, ultimoMs: QUINZE_HORAS - 3600_000 }, tz: TZ, random: nunca, teto: 15 })
  assert.equal(d.motivo, 'limite do dia')
  assert.equal(d.R.postsPorDia, 15)
  const e = decide({ agora: QUINZE_HORAS, cfg, estado: { enviadosHoje: 3, ultimoMs: QUINZE_HORAS - 60_000 }, tz: TZ, random: nunca, teto: 15 })
  // janela de 15h30 para 15 posts: ~62 min de espaço, bem acima dos 13 a 27 do normal
  assert.ok(e.intervalo >= 46, `intervalo ${e.intervalo}`)
  // teto acima da meta não muda nada
  assert.equal(decide({ agora: QUINZE_HORAS, cfg, estado: {}, tz: TZ, teto: 500 }).R.postsPorDia, 60)
})

test('ritmo: horário de pico usa a faixa curta', () => {
  const meioDia = Date.UTC(2026, 10, 5, 15, 0)
  const d = decide({ agora: meioDia, cfg: {}, estado: { ultimoMs: meioDia - 60_000 }, tz: TZ, random: nunca })
  assert.equal(d.faixa, 'almoço')
  assert.ok(d.intervalo >= 9 && d.intervalo <= 15)
})

test('sorteio estável dá o mesmo valor para a mesma semente', () => {
  assert.equal(sorteioEstavel(12345, 10, 20), sorteioEstavel(12345, 10, 20))
  for (let s = 1; s < 50; s++) {
    const v = sorteioEstavel(s * 1e9, 10, 20)
    assert.ok(v >= 10 && v <= 20)
  }
})

const jwt = exp => `h.${Buffer.from(JSON.stringify({ exp })).toString('base64url')}.s`

test('cookies: loja e validade do Mercado Livre', () => {
  assert.equal(lojaKey('MERCADO LIVRE'), 'mercadolivre')
  assert.equal(lojaKey('Shopee'), 'shopee')
  assert.equal(lojaKey('amz'), 'amazon')
  assert.equal(lojaKey('outra'), null)
  const exp = Math.floor(QUINZE_HORAS / 1000) + 30 * 86400
  assert.equal(validadeMercadoLivre(`ssid=1; nsa_rotok=${jwt(exp)}`), exp * 1000)
})

test('cookies: confere os campos obrigatórios', () => {
  const exp = Math.floor(QUINZE_HORAS / 1000) + 30 * 86400
  assert.equal(confereCookie('mercadolivre', 'ssid=1', QUINZE_HORAS).ok, false)
  const ml = confereCookie('mercadolivre', `Cookie: ssid=1; nsa_rotok=${jwt(exp)}`, QUINZE_HORAS)
  assert.equal(ml.ok, true)
  assert.equal(ml.cookie.startsWith('ssid='), true)
  const vencido = confereCookie('mercadolivre', `ssid=1; nsa_rotok=${jwt(exp - 60 * 86400)}`, QUINZE_HORAS)
  assert.match(vencido.mensagem, /venceu/)
  assert.equal(confereCookie('amazon', 'session-id=1', QUINZE_HORAS).ok, false)
  assert.equal(confereCookie('amazon', 'session-id=1; session-token=2; at-acbbr=3; ubid-acbbr=4', QUINZE_HORAS).ok, true)
})

test('config: corrige tipos, mantém o segredo em branco e mascara na saída', () => {
  const cfg = normalizeConfig({ postsPorDia: '50', ativo: 'true', grupoDestino: '1203634-0001', numeroAlerta: '+55 (19) 9999-0000', shopeeAppSecret: 'abc' })
  assert.equal(cfg.postsPorDia, 50)
  assert.equal(cfg.ativo, true)
  assert.equal(cfg.grupoDestino, '1203634-0001@g.us')
  assert.equal(cfg.numeroAlerta, '551999990000')
  const mantido = normalizeConfig({ shopeeAppSecret: '' }, cfg)
  assert.equal(mantido.shopeeAppSecret, 'abc')
  const pub = publicConfig(mantido)
  assert.equal(pub.shopeeAppSecret, '')
  assert.equal(pub.shopeeAppSecretDefinido, true)
  // chave antiga do n8n que ainda esteja salva some da configuração
  assert.equal('n8nCapturaUrl' in normalizeConfig({ n8nCapturaUrl: 'https://x' }), false)
  assert.equal(normalizeConfig({ ritmo: 'turbo' }).ritmo, CONFIG_DEFAULT.ritmo)
})

test('oferta: aceita os nomes antigos do fluxo e recusa status inválido', () => {
  const o = offerInput({ marketplace: 'MERCADO LIVRE', status: 'PRONTO', chaveDedupe: 'ml-1', legendaFinal: 'oi', imagemMensagemId: 'ABC' })
  assert.equal(o.store, 'mercadolivre')
  assert.equal(o.status, 'pronta')
  assert.equal(o.caption, 'oi')
  assert.equal(o.media_message_id, 'ABC')
  assert.throws(() => offerInput({ loja: 'shopee', chaveDedupe: 'x', status: 'enviada' }), /status/)
  assert.throws(() => offerInput({ loja: 'shopee' }), /chaveDedupe/)
  assert.throws(() => offerInput({ chaveDedupe: 'x' }), /loja/)
})

test('oferta: erro com objeto inteiro vira só a mensagem', () => {
  const stack = JSON.stringify({ error: { message: 'getaddrinfo ENOTFOUND x', stack: 'Error: ...\n at ...' } })
  assert.equal(offerInput({ loja: 'ml', chaveDedupe: 'a', status: 'erro_afiliado', erro: stack }).error, 'getaddrinfo ENOTFOUND x')
  assert.equal(offerInput({ loja: 'ml', chaveDedupe: 'a', status: 'erro_afiliado', erro: { message: 'cookie vencido' } }).error, 'cookie vencido')
  assert.equal(offerInput({ loja: 'ml', chaveDedupe: 'a', status: 'erro_afiliado', erro: 'texto simples' }).error, 'texto simples')
})

test('status: desligado, horário, limite e espaçamento ao longo do dia', () => {
  const cfg = { statusAtivo: true, statusPorDia: 10 }
  assert.equal(decideStatus({ agora: QUINZE_HORAS, cfg: {}, tz: TZ }).motivo, 'desligado')
  assert.equal(decideStatus({ agora: Date.UTC(2026, 10, 5, 9, 0), cfg, tz: TZ }).motivo, 'fora do horário')
  assert.equal(decideStatus({ agora: QUINZE_HORAS, cfg, estado: { feitosHoje: 10, ultimoMs: QUINZE_HORAS - 3600_000 }, tz: TZ }).motivo, 'limite do dia')
  // primeiro do dia já liberado às 15h
  assert.equal(decideStatus({ agora: QUINZE_HORAS, cfg, estado: {}, tz: TZ }).postar, true)
  // janela 07:00–22:30 = 930 min / 10 = 93 min em média (65 a 121)
  const ultimoMs = QUINZE_HORAS - 30 * 60_000
  const d = decideStatus({ agora: QUINZE_HORAS, cfg, estado: { feitosHoje: 3, ultimoMs }, tz: TZ })
  assert.equal(d.motivo, 'intervalo')
  const espera = (d.proximoEm - ultimoMs) / 60_000
  assert.ok(espera >= 65 && espera <= 121, `espera ${espera}`)
  assert.equal(decideStatus({ agora: ultimoMs + 122 * 60_000, cfg, estado: { feitosHoje: 3, ultimoMs }, tz: TZ }).postar, true)
})

test('captura: mensagem que o próprio número manda pelo celular num grupo acompanhado entra no fluxo', async () => {
  const { Afiliados } = await import('../src/afiliados/service.js')
  const recebidas = []
  const auto = { name: 'tekvo', engine: 'interno', cfg: { ativo: true, grupoDestino: 'destino@g.us' } }
  const fake = {
    config: { ativo: true },
    cfgDe: () => ({ ativo: true }),
    automations: () => [auto],
    fedBy: () => [auto],
    count: () => {},
    engine: { onMessage: (a, msg) => recebidas.push(msg) }
  }
  const inst = { name: 'tekvo', watchedGroups: new Map([['teste@g.us', 'Test grupo']]) }
  const base = { isGroup: true, watched: true, text: 'Camiseta https://meli.la/2yJwzwp', id: 'X1' }
  Afiliados.prototype.maybeCapture.call(fake, inst, { ...base, chat: 'teste@g.us', fromMe: true })
  assert.equal(recebidas.length, 1)
  assert.equal(recebidas[0].grupoNome, 'Test grupo')
  // o grupo de destino nunca é capturado, nem o que chega de grupo não acompanhado
  Afiliados.prototype.maybeCapture.call(fake, inst, { ...base, chat: 'destino@g.us', fromMe: true })
  Afiliados.prototype.maybeCapture.call(fake, inst, { ...base, chat: 'teste@g.us', watched: false })
  assert.equal(recebidas.length, 1)
})

test('status com link: nome e preço do cartão saem da legenda', async () => {
  const { tituloDaLegenda, descricaoDaLegenda, linkDoStatus } = await import('../src/afiliados/status-link.js')
  const leg = 'TRICOT É SINÔNIMO QUALIDADE\nvárias opções de cores\n\n*Camiseta Masculina Básica Canelada (M ao GG)*\n\nDe ~R$78~ ❌\nPor *R$66* ✅\nAplique o cupom 5%OFF\n\nLoja Verificada no ML\n🛒 https://meli.la/2B4QTLh'
  assert.equal(tituloDaLegenda(leg), 'Camiseta Masculina Básica Canelada (M ao GG)')
  assert.equal(descricaoDaLegenda(leg, 'mercadolivre'), 'De R$ 78,00 por R$ 66,00 | Mercado Livre')
  assert.equal(linkDoStatus(leg, 'https://meli.la/2B4QTLh'), 'https://meli.la/2B4QTLh')
  assert.equal(linkDoStatus('sem link nenhum'), '')
})

test('status com link: sai como texto com o cartão do link na cor escolhida', async () => {
  const { Afiliados } = await import('../src/afiliados/service.js')
  const enviados = []
  const inst = { name: 'tekvo', sendStatus: async (body, opts) => { enviados.push({ body, opts }); return { recipients: 12 } } }
  const a = { name: 'tekvo', cfg: { statusFormato: 'link', statusCor: '#6510e0' } }
  const fake = { manager: { get: () => inst }, count: () => {} }
  const row = { id: 7, store: 'mercadolivre', caption: 'Camiseta Canelada Tricot\nPor R$66\nhttps://meli.la/abc', link_affiliate: 'https://meli.la/abc' }
  const out = await Afiliados.prototype.postStatus.call(fake, row, a)
  assert.equal(out.ok, true)
  assert.equal(out.formato, 'link')
  const { body } = enviados[0]
  assert.equal(body.type, 'text')
  assert.equal(body.backgroundColor, '#6510e0')
  assert.equal(body.linkPreview.url, 'https://meli.la/abc')
  assert.equal(body.linkPreview.title, 'Camiseta Canelada Tricot')
  assert.equal(body.linkPreview.description, 'Por R$ 66,00 | Mercado Livre')
})

test('status de oferta vai para o status do grupo de destino por padrão', async () => {
  const { Afiliados } = await import('../src/afiliados/service.js')
  const chamadas = []
  const inst = {
    name: 'tekvo',
    sendGroupStatus: async (grupo, body) => { chamadas.push(['grupo', grupo, body]); return { recipients: 0 } },
    sendStatus: async body => { chamadas.push(['numero', null, body]); return { recipients: 5 } }
  }
  const fake = { manager: { get: () => inst }, count: () => {} }
  const row = { id: 8, store: 'shopee', caption: 'Fone Bluetooth\nhttps://s.shopee.com.br/abc', link_affiliate: 'https://s.shopee.com.br/abc' }
  const noGrupo = await Afiliados.prototype.postStatus.call(fake, row, { name: 'tekvo', cfg: { grupoDestino: '123@g.us' } })
  assert.equal(noGrupo.onde, 'grupo')
  assert.deepEqual(chamadas[0].slice(0, 2), ['grupo', '123@g.us'])
  const noNumero = await Afiliados.prototype.postStatus.call(fake, row, { name: 'tekvo', cfg: { grupoDestino: '123@g.us', statusOnde: 'numero' } })
  assert.equal(noNumero.onde, 'numero')
  assert.equal(chamadas[1][2].allContacts, true)
})

test('status com link: texto curto e formatado, e cor diferente a cada post', async () => {
  const { textoDoStatus, proximaCor } = await import('../src/afiliados/status-link.js')
  const leg = 'TRICOT É SINÔNIMO QUALIDADE\n*Camiseta Canelada Tricot (M ao GG)*\nDe ~R$78~ ❌\nPor *R$66* ✅\nAplique o cupom 5%OFF no anúncio\nhttps://meli.la/abc'
  assert.equal(textoDoStatus(leg, { loja: 'mercadolivre', link: 'https://meli.la/abc' }),
    '🛒 Camiseta Canelada Tricot (M ao GG)\n\n❌ ~De: R$ 78,00~\n💸 *Por R$ 66,00* 🚨🔥\n\n🎟️ Aplique o cupom 5%OFF no anúncio\n\n👉🔗 https://meli.la/abc')
  for (let i = 0; i < 20; i++) assert.notEqual(proximaCor('#128c7e', () => i / 20), '#128c7e')
})

test('oferta no grupo: layout dos grupos grandes, preços com centavos mesmo na mesma linha', async () => {
  const { layoutOferta, descricaoDaLegenda, fmtPreco } = await import('../src/afiliados/status-link.js')
  const leg = 'KIT DE MEIAS NO PREÇÃO\n\nKit com 10 Pares Meia Invisível Soquete Algodão Mash\n\nDe R$ 149 Por R$ 54\n\nLoja Oficial Blog Moda no ML\nhttps://meli.la/2S9kAH1'
  assert.equal(layoutOferta(leg, { link: 'https://meli.la/2S9kAH1' }),
    '🛒 Kit com 10 Pares Meia Invisível Soquete Algodão Mash\n\n❌ ~De: R$ 149,00~\n💸 *Por R$ 54,00* 🚨🔥\n\n👉🔗 https://meli.la/2S9kAH1')
  assert.equal(descricaoDaLegenda(leg, 'mercadolivre'), 'De R$ 149,00 por R$ 54,00 | Mercado Livre')
  assert.equal(fmtPreco('1.299,9'), 'R$ 1.299,90')
  assert.equal(fmtPreco('54.90'), 'R$ 54,90')
  assert.equal(layoutOferta('sem nome nem link'), 'sem nome nem link')
})

test('oferta no grupo: sai como texto com o cartão do link e a foto', async () => {
  const { Afiliados } = await import('../src/afiliados/service.js')
  const enviados = []
  const foto = Buffer.from('foto')
  const inst = {
    name: 'tekvo',
    linkPreviewFor: async p => ({ ...p, highQualityThumbnail: {} }),
    send: async (grupo, content) => { enviados.push({ grupo, content }); return { key: { id: 'M1' } } }
  }
  const row = { id: 3, status: 'postando', store: 'mercadolivre', caption: 'Meia Soquete Mash\nDe R$ 149 Por R$ 54\nhttps://meli.la/x', link_affiliate: 'https://meli.la/x', image_url: 'https://http2.mlstatic.com/x.jpg' }
  const a = { name: 'tekvo', cfg: { grupoDestino: '1@g.us' } }
  const fake = {
    getOffer: async () => row,
    auto: () => a,
    sendBlocker: () => null,
    manager: { get: () => inst },
    fotoDaOferta: async () => foto,
    markOffer: async () => {},
    count: () => {}
  }
  const out = await Afiliados.prototype.postOffer.call(fake, 3)
  assert.equal(out.via, 'cartão do link, grande')
  const { content } = enviados[0]
  assert.match(content.text, /^🛒 Meia Soquete Mash/)
  assert.equal(content.linkPreview.image, foto)
  assert.equal(content.linkPreview.description, 'De R$ 149,00 por R$ 54,00 | Mercado Livre')
})

test('oferta no grupo: com botões sai com a foto e os botões Abrir e Copiar', async () => {
  const { Afiliados } = await import('../src/afiliados/service.js')
  const enviados = []
  const foto = Buffer.from('foto')
  const inst = { name: 'tekvo', send: async (grupo, content) => { enviados.push({ grupo, content }); return { key: { id: 'M1' } } } }
  const row = { id: 4, status: 'postando', store: 'mercadolivre', caption: 'Meia Soquete Mash\nDe R$ 149 Por R$ 54\nhttps://meli.la/x', link_affiliate: 'https://meli.la/x' }
  const a = { name: 'tekvo', cfg: { grupoDestino: '1@g.us', postFormato: 'botoes' } }
  const fake = { getOffer: async () => row, auto: () => a, sendBlocker: () => null, manager: { get: () => inst }, fotoDaOferta: async () => foto, markOffer: async () => {}, count: () => {} }
  const out = await Afiliados.prototype.postOffer.call(fake, 4)
  assert.equal(out.via, 'botões')
  const { botoes } = enviados[0].content
  assert.match(botoes.text, /^🛒 Meia Soquete Mash[\s\S]*👉🔗 https:\/\/meli\.la\/x$/)
  assert.equal(botoes.image, foto)
  assert.deepEqual(botoes.buttons, [{ text: '🛍️ Abrir Mercado Livre', url: 'https://meli.la/x' }, { text: 'Clique para Copiar', copy: 'https://meli.la/x' }])
})

test('botões: interactiveMessage com cta_url e cta_copy e o nó biz', async () => {
  const { Instance } = await import('../src/instance-manager.js')
  const relayBotoes = Instance.prototype.relayBotoes
  const enviados = []
  const live = { user: { id: '5511999999999:1@s.whatsapp.net' }, relayMessage: async (jid, message, opts) => enviados.push({ jid, message, opts }) }
  const full = await relayBotoes.call({}, live, '1@g.us', { text: 'oi', buttons: [{ text: 'Abrir', url: 'https://meli.la/x' }, { text: 'Copiar', copy: 'https://meli.la/x' }] }, 'ID1')
  assert.equal(full.key.id, 'ID1')
  const { message, opts } = enviados[0]
  const flow = message.interactiveMessage.nativeFlowMessage.buttons
  assert.deepEqual(flow.map(b => b.name), ['cta_url', 'cta_copy'])
  assert.equal(JSON.parse(flow[1].buttonParamsJson).copy_code, 'https://meli.la/x')
  assert.equal(message.interactiveMessage.body.text, 'oi')
  assert.equal(opts.additionalNodes[0].tag, 'biz')
  assert.equal(opts.additionalNodes.length, 1)
})

test('cartão do link: foto da mensagem de origem e foto quadrada grande', async () => {
  const { Afiliados } = await import('../src/afiliados/service.js')
  const thumb = Buffer.from('thumb-hq')
  const pedidos = []
  const fonte = { downloadLinkThumb: async id => { pedidos.push(id); return thumb } }
  const fake = { manager: { get: nome => (nome === 'leitor' ? fonte : null) }, fotoDoCartaoDeOrigem: Afiliados.prototype.fotoDoCartaoDeOrigem }
  const row = { id: 9, source_message_id: 'ABC', source_instance: 'leitor', image_url: 'https://http2.mlstatic.com/x.jpg' }
  assert.equal(await Afiliados.prototype.fotoDaOferta.call(fake, row, { name: 'tekvo' }), thumb)
  assert.deepEqual(pedidos, ['ABC'])

  const sharp = (await import('sharp')).default
  const { fotoDoCartao } = await import('../src/instance-manager.js')
  const comprida = await sharp({ create: { width: 300, height: 600, channels: 3, background: '#c00' } }).png().toBuffer()
  const pronta = await fotoDoCartao(comprida)
  const meta = await sharp(pronta.buffer).metadata()
  assert.deepEqual([meta.format, meta.width, meta.height, pronta.width], ['jpeg', 1080, 1080, 1080])
  assert.ok(pronta.buffer.length < 600 * 1024)
})

test('fila: ordem de chegada por padrão, escolhida no painel na frente e limpeza por número', () => {
  assert.equal(AUTO_DEFAULT.ordemFila, 'captura')
  assert.equal(filaOrderSql(), 'queue_next DESC NULLS LAST, created_at ASC, id ASC')
  assert.equal(filaOrderSql('recentes'), 'queue_next DESC NULLS LAST, created_at DESC, id DESC')
  const c = normalizeConfig({ ordemFila: 'qualquer', limpezaDias: '1' }, AUTO_DEFAULT, AUTO_DEFAULT)
  assert.equal(c.ordemFila, 'captura')
  assert.equal(c.limpezaDias, 1)
  assert.equal(normalizeConfig({ limpezaDias: 500 }, AUTO_DEFAULT, AUTO_DEFAULT).limpezaDias, 90)
})

test('ritmo acelerado: 100 posts por dia cabem na janela padrão', () => {
  const r = resolveRitmo({ ritmo: 'acelerado' })
  assert.equal(r.modo, 'acelerado')
  assert.equal(r.postsPorDia, 100)
  assert.equal(normalizeConfig({ ritmo: 'acelerado' }, AUTO_DEFAULT, AUTO_DEFAULT).ritmo, 'acelerado')
  // um dia inteiro, de minuto em minuto, como o motor faz (com os pulos de vez sorteados)
  let seed = 7
  const random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647)
  const inicio = Date.UTC(2026, 10, 5, 10, 0) // 07:00 em São Paulo
  let enviadosHoje = 0
  let ultimoMs = 0
  for (let t = inicio; t <= inicio + 16 * 3600_000; t += 60_000) {
    const d = decide({ agora: t, cfg: { ritmo: 'acelerado' }, estado: { enviadosHoje, ultimoMs }, tz: TZ, random })
    if (d.postar) {
      enviadosHoje++
      ultimoMs = t
    }
  }
  assert.equal(enviadosHoje, 100)
})

test('foto do post: a do grupo por padrão (igual a reencaminhar), marca própria e limpeza diária', () => {
  assert.equal(AUTO_DEFAULT.fotoOrigem, 'original')
  assert.equal(normalizeConfig({ fotoOrigem: 'loja' }, AUTO_DEFAULT, AUTO_DEFAULT).fotoOrigem, 'loja')
  assert.equal(normalizeConfig({ fotoOrigem: 'outra' }, AUTO_DEFAULT, AUTO_DEFAULT).fotoOrigem, 'original')
  assert.equal(normalizeConfig({ marcaTexto: '  @achadostekvo ' }, AUTO_DEFAULT, AUTO_DEFAULT).marcaTexto, '@achadostekvo')
  assert.equal(AUTO_DEFAULT.limpezaDias, 1)
})
