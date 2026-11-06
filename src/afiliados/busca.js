// Busca própria: o painel procura ofertas sozinho no Mercado Livre, na Shopee e na Amazon, gera o seu link,
// escreve a legenda (IA pelo OpenRouter ou um modelo fixo) e põe na fila do número. É opcional e fica à parte
// da captura dos grupos: tem configuração e relógio próprios e só escreve na fila (quem posta continua igual).
import { query } from '../db.js'
import { logger } from '../logger.js'
import { OpenRouter, legendaModelo } from './ia.js'
import { UA, amazonAsin, convertAmazon, convertMercadoLivre, convertShopee, hojeSp, safeFetch, shopeeGraphql } from './links.js'
import { hm, localClock } from './ritmo.js'
import { config } from '../config.js'

const httpError = (status, message) => Object.assign(new Error(message), { status })
const LOJAS = ['mercadolivre', 'shopee', 'amazon']
const HTML_HEADERS = {
  'User-Agent': UA,
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7'
}

export const BUSCA_DEFAULT = {
  // começa desligada: só roda quando a pessoa liga
  ativo: false,
  lojas: [...LOJAS],
  // uma busca por linha; cada rodada usa a próxima (vazio = ofertas do dia, onde a loja tem)
  termos: '',
  intervaloMinutos: 60,
  porRodada: 3,
  descontoMinimo: 20,
  precoMinimo: 0,
  precoMaximo: 0,
  bloquear: '',
  naoRepetirDias: 7,
  // não busca mais quando a fila do número já tem isso de ofertas esperando
  filaMaxima: 15,
  soNoHorario: true,
  usarIa: true,
  instrucoesIa: ''
}
const NUM = { intervaloMinutos: [15, 1440], porRodada: [1, 10], descontoMinimo: [0, 95], precoMinimo: [0, 100_000], precoMaximo: [0, 100_000], naoRepetirDias: [1, 90], filaMaxima: [1, 200] }
const BOOL = ['ativo', 'soNoHorario', 'usarIa']

export function normalizeBusca(input = {}, current = BUSCA_DEFAULT) {
  const out = { ...BUSCA_DEFAULT, ...current }
  for (const k of Object.keys(BUSCA_DEFAULT)) {
    if (!(k in input) || input[k] === undefined) continue
    const v = input[k]
    if (BOOL.includes(k)) out[k] = v === true || v === 'true' || v === 'on' || v === 1
    else if (k in NUM) {
      const n = Number(v)
      if (Number.isFinite(n)) out[k] = Math.min(NUM[k][1], Math.max(NUM[k][0], Math.round(n)))
    } else if (k === 'lojas') {
      out[k] = (Array.isArray(v) ? v : String(v || '').split(',')).map(s => String(s).trim()).filter(s => LOJAS.includes(s))
    } else out[k] = String(v ?? '').slice(0, 2000)
  }
  return out
}

const linhas = txt => String(txt || '').split('\n').map(s => s.trim()).filter(Boolean)

// ---------- leitura das páginas ----------

const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' }
export const textoHtml = s => String(s || '')
  .replace(/<[^>]+>/g, ' ')
  .replace(/&(#x?[\da-f]+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e.toLowerCase()] ?? m))
  .replace(/\s+/g, ' ')
  .trim()

/** "R$ 1.299,90" -> 1299.9 */
export function precoBr(txt) {
  const m = String(txt || '').replace(/\u00a0/g, ' ').match(/(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{1,2}))?/)
  if (!m) return 0
  return Number(m[1].replace(/\./g, '')) + (m[2] ? Number(m[2].padEnd(2, '0')) / 100 : 0)
}

const descontoDe = (preco, antigo) => (antigo > preco && preco > 0 ? Math.round((1 - preco / antigo) * 100) : 0)

/** Id do anúncio do Mercado Livre pelo endereço (catálogo /p/MLB..., anúncio MLB-123 ou wid=). */
export function mlIdDaUrl(url) {
  const s = String(url || '')
  const w = s.match(/[?&#]wid=(MLB\d+)/i)
  const t = s.match(/\/(MLB)-?(\d{6,})/i)
  const p = s.match(/\/(?:p|up)\/(ML[BU]\d+)/i)
  return (w?.[1] || p?.[1] || (t ? t[1] + t[2] : '')).toUpperCase()
}

/** Resultados de uma busca (ou da página de ofertas) do Mercado Livre: os cartões "poly-card". */
export function mlBuscaDoHtml(html) {
  const out = []
  const partes = String(html || '').split(/<(?:li|div)\b[^>]*class="[^"]*\b(?:poly-card|ui-search-result__wrapper)\b[^"]*"/i).slice(1)
  for (const parte of partes) {
    const c = parte.slice(0, 20_000)
    const a = c.match(/<a\b(?=[^>]*\bclass="[^"]*(?:poly-component__title|ui-search-link__title-card|ui-search-item__group__element)[^"]*")(?=[^>]*\bhref="([^"]+)")[^>]*>([\s\S]*?)<\/a>/i)
    if (!a) continue
    const link = a[1].replace(/&amp;/g, '&')
    // anúncio patrocinado: o link passa por um rastreador e não dá para saber o produto
    if (/click1\.mercadolivre|mclics/i.test(link)) continue
    const titulo = textoHtml(a[2])
    let preco = 0
    let precoAntigo = 0
    for (const m of c.matchAll(/andes-money-amount__fraction[^>]*>([\d.]+)<\/span>(?:\s*<span[^>]*andes-money-amount__cents[^>]*>(\d{1,2})<)?/gi)) {
      const v = Number(m[1].replace(/\./g, '')) + (m[2] ? Number(m[2]) / 100 : 0)
      // o valor riscado ("Antes") é o que está dentro de um andes-money-amount--previous
      const antes = c.slice(Math.max(0, m.index - 500), m.index)
      const caixas = [...antes.matchAll(/class="(andes-money-amount(?=[\s"])[^"]*)"/g)]
      const anterior = /--previous/.test(caixas.at(-1)?.[1] || '')
      if (anterior && !precoAntigo) precoAntigo = v
      else if (!anterior && !preco) preco = v
    }
    const img = c.match(/<img\b[^>]*\bdata-src="(https:\/\/http2\.mlstatic\.com\/[^"]+)"/i) || c.match(/<img\b[^>]*\bsrc="(https:\/\/http2\.mlstatic\.com\/[^"]+)"/i)
    const off = c.match(/(\d{1,2})%\s*OFF/i)
    const id = mlIdDaUrl(link)
    if (!titulo || !preco) continue
    out.push({
      loja: 'mercadolivre',
      id,
      titulo,
      link,
      preco,
      precoAntigo,
      desconto: off ? Number(off[1]) : descontoDe(preco, precoAntigo),
      imagem: img ? img[1].replace(/\.webp(\?|$)/i, '.jpg$1') : '',
      freteGratis: /frete gr[aá]tis/i.test(textoHtml(c.slice(0, 6000)))
    })
  }
  return out
}

/** Resultados da busca da Amazon (sem patrocinados). */
export function amazonBuscaDoHtml(html) {
  const s = String(html || '')
  const inicios = [...s.matchAll(/<div\b(?=[^>]*data-component-type="s-search-result")(?=[^>]*data-asin="([A-Z0-9]{10})")[^>]*>/g)]
  const out = []
  inicios.forEach((m, i) => {
    const c = s.slice(m.index, inicios[i + 1]?.index ?? m.index + 30_000)
    if (/puis-sponsored-label|s-sponsored-label|AdHolder/i.test(c)) return
    const asin = m[1]
    const h2 = c.match(/<h2\b[^>]*>([\s\S]*?)<\/h2>/i)
    const titulo = textoHtml(h2?.[1] || c.match(/<h2\b[^>]*aria-label="([^"]+)"/i)?.[1] || '')
    let preco = 0
    let precoAntigo = 0
    for (const p of c.matchAll(/<span class="a-price( a-text-price)?"[^>]*>\s*<span class="a-offscreen">([^<]+)<\/span>/gi)) {
      if (p[1] && !precoAntigo) precoAntigo = precoBr(p[2])
      else if (!p[1] && !preco) preco = precoBr(p[2])
    }
    const img = c.match(/<img\b(?=[^>]*class="s-image")(?=[^>]*\bsrc="([^"]+)")[^>]*>/i)
    const nota = c.match(/([\d,]+) de 5 estrelas/i)
    if (!titulo || !preco) return
    out.push({
      loja: 'amazon',
      id: asin,
      titulo,
      link: `https://www.amazon.com.br/dp/${asin}`,
      preco,
      precoAntigo,
      desconto: descontoDe(preco, precoAntigo),
      // a miniatura da busca em tamanho grande
      imagem: img ? img[1].replace(/\._[^/]*_\.(jpg|jpeg|png|webp)$/i, '._AC_SL1000_.$1') : '',
      avaliacao: nota ? `${nota[1]} de 5` : null
    })
  })
  return out
}

/** Produtos da API de afiliados da Shopee (o offerLink já é o seu link). */
export function shopeeDaApi(nodes = []) {
  return nodes.map(n => {
    const preco = Number(n.priceMin || n.price) || 0
    const desconto = Number(n.priceDiscountRate) || 0
    return {
      loja: 'shopee',
      id: String(n.itemId || ''),
      titulo: String(n.productName || '').trim(),
      link: n.productLink || '',
      linkAfiliado: n.offerLink || '',
      preco,
      precoAntigo: desconto > 0 && desconto < 100 ? Math.round((preco / (1 - desconto / 100)) * 100) / 100 : 0,
      desconto,
      imagem: n.imageUrl || '',
      vendas: Number(n.sales) || null,
      avaliacao: n.ratingStar ? `${Number(n.ratingStar).toFixed(1)} de 5` : null
    }
  }).filter(p => p.id && p.titulo && p.preco)
}

// ---------- busca em cada loja ----------

export async function buscaMercadoLivre(termo, { cookie = '', fetchImpl, check } = {}) {
  const slug = termo.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  const url = slug ? `https://lista.mercadolivre.com.br/${slug}` : 'https://www.mercadolivre.com.br/ofertas'
  const res = await safeFetch(url, { fetchImpl, check, headers: HTML_HEADERS, timeoutMs: 30_000, cookieFor: h => (/mercadolivre\.com\.br$/.test(h) ? cookie : '') })
  if (res.status >= 400) throw new Error(`o Mercado Livre respondeu ${res.status}`)
  const lista = mlBuscaDoHtml(await res.text())
  if (!lista.length) throw new Error('não achei produtos na página do Mercado Livre (a página mudou ou pediu verificação)')
  return lista
}

export async function buscaAmazon(termo, { fetchImpl, check } = {}) {
  if (!termo) throw new Error('a Amazon precisa de uma palavra para buscar')
  const res = await safeFetch(`https://www.amazon.com.br/s?k=${encodeURIComponent(termo)}`, { fetchImpl, check, headers: HTML_HEADERS, timeoutMs: 30_000 })
  const html = await res.text()
  if (res.status >= 400 || /captcha/i.test(html.slice(0, 20_000))) throw new Error(`a Amazon bloqueou a busca (${res.status}${/captcha/i.test(html) ? ', pediu captcha' : ''}); tenta de novo na próxima rodada`)
  const lista = amazonBuscaDoHtml(html)
  if (!lista.length) throw new Error('não achei produtos na busca da Amazon')
  return lista
}

export async function buscaShopee(termo, { appId, secret, fetchImpl, check, graphql } = {}) {
  if (!appId || !secret) throw new Error('faltam o App ID e o segredo da Shopee (Contas de afiliado)')
  // sem palavra: os mais vendidos; com palavra: os mais vendidos daquela busca
  const kw = termo ? `keyword: ${JSON.stringify(termo)}, ` : ''
  const q = `{ productOfferV2(${kw}sortType: 2, page: 1, limit: 30) { nodes { itemId productName price priceMin priceMax priceDiscountRate imageUrl offerLink productLink sales ratingStar } } }`
  const data = await graphql(q, { appId, secret, fetchImpl, check })
  return shopeeDaApi(data?.productOfferV2?.nodes || [])
}

// ---------- serviço ----------

export class BuscaPropria {
  /** af: o serviço de afiliados (fila, contas, automações). */
  constructor(af, { fetchImpl, check, graphql } = {}) {
    this.af = af
    this.net = { fetchImpl, check }
    this.graphql = graphql || shopeeGraphql
    this.buscas = new Map()
    this.busy = new Set()
  }

  async load() {
    const { rows } = await query('SELECT * FROM aff_searches')
    this.buscas.clear()
    for (const r of rows) this.buscas.set(r.instance_name, { cfg: normalizeBusca(r.config || {}), ultimaEm: r.last_run_at, ultima: r.last_result || null })
  }

  get(name) {
    return this.buscas.get(name) || { cfg: { ...BUSCA_DEFAULT }, ultimaEm: null, ultima: null }
  }

  view(name) {
    const b = this.get(name)
    const a = this.af.auto(name, { required: false })
    // white label: chave e modelo do dono do número (cliente ou plataforma)
    const ia = this.af.cfgDe(this.af.dono(name))
    return {
      numero: name,
      posta: !!a,
      config: b.cfg,
      ultimaEm: b.ultimaEm,
      ultima: b.ultima,
      proximaEm: b.cfg.ativo && a ? new Date(Math.max(Date.now(), (b.ultimaEm ? new Date(b.ultimaEm).getTime() : 0) + b.cfg.intervaloMinutos * 60_000)).toISOString() : null,
      rodando: this.busy.has(name),
      ia: { chave: !!ia.openrouterKey, modelo: ia.openrouterModelo }
    }
  }

  async save(name, input = {}) {
    if (!this.af.manager.get(name)) throw httpError(404, `conexão "${name}" não encontrada`)
    const cfg = normalizeBusca(input, this.get(name).cfg)
    await query(
      `INSERT INTO aff_searches (instance_name, config) VALUES ($1, $2)
       ON CONFLICT (instance_name) DO UPDATE SET config = EXCLUDED.config, updated_at = now()`,
      [name, cfg]
    )
    this.buscas.set(name, { ...this.get(name), cfg })
    return this.view(name)
  }

  async remove(name) {
    await query('DELETE FROM aff_searches WHERE instance_name = $1', [name])
    this.buscas.delete(name)
  }

  /** OpenRouter com a chave do dono (null = dono da plataforma, número = cliente). */
  ia(dono = null) {
    const c = this.af.cfgDe(dono)
    return new OpenRouter({ chave: c.openrouterKey, modelo: c.openrouterModelo, fetchImpl: this.net.fetchImpl, publicUrl: config.publicUrl })
  }

  /** Procura nas lojas ligadas com o termo da vez. Erro de uma loja não derruba as outras. */
  async procurar(cfg, termo, dono = null) {
    const lc = await this.af.linkConfig(dono)
    const erros = []
    const achados = []
    for (const loja of cfg.lojas) {
      try {
        if (loja === 'mercadolivre') achados.push(...(await buscaMercadoLivre(termo, { cookie: lc.cookieMercadoLivre, ...this.net })))
        else if (loja === 'amazon') achados.push(...(await buscaAmazon(termo, this.net)))
        else achados.push(...(await buscaShopee(termo, { appId: lc.shopeeAppId, secret: lc.shopeeAppSecret, graphql: this.graphql, ...this.net })))
      } catch (err) {
        erros.push(`${loja}: ${err.message}`)
      }
    }
    return { achados, erros }
  }

  /** Tira o que não serve (preço, desconto, palavras) e ordena pelo maior desconto. */
  filtrar(lista, cfg) {
    const bloq = linhas(cfg.bloquear).map(s => s.toLowerCase())
    const vistos = new Set()
    return lista
      .filter(p => {
        const k = `${p.loja}:${p.id || p.titulo}`
        if (vistos.has(k)) return false
        vistos.add(k)
        if (p.desconto < cfg.descontoMinimo) return false
        if (cfg.precoMinimo && p.preco < cfg.precoMinimo) return false
        if (cfg.precoMaximo && p.preco > cfg.precoMaximo) return false
        return !bloq.some(w => p.titulo.toLowerCase().includes(w))
      })
      .sort((a, b) => b.desconto - a.desconto)
  }

  /** O mesmo produto já passou por este número nos últimos dias (pela busca ou pelos grupos)? */
  async jaUsado(numero, p, dias) {
    if (!p.id) return false
    const { rows } = await query(
      `SELECT 1 FROM aff_offers WHERE automation = $1 AND store = $2 AND product_id = $3 AND created_at > now() - make_interval(days => $4::int) LIMIT 1`,
      [numero, p.loja, p.id, dias]
    )
    return rows.length > 0
  }

  /** Gera o seu link para o produto achado. */
  async linkDe(p, dono = null) {
    const lc = await this.af.linkConfig(dono)
    if (p.loja === 'shopee') {
      if (p.linkAfiliado) return { afiliado: p.linkAfiliado, produtoId: p.id }
      return convertShopee(p.link, { appId: lc.shopeeAppId, secret: lc.shopeeAppSecret, ...this.net })
    }
    if (p.loja === 'amazon') return convertAmazon(p.link, { tag: lc.tagAmazon, marketplaceId: lc.marketplaceIdAmazon, cookie: lc.cookieAmazon, ...this.net })
    return convertMercadoLivre(p.link, { cookie: lc.cookieMercadoLivre, tag: lc.tagMercadoLivre, ...this.net })
  }

  /** Legenda: IA quando ligada e com chave; se a IA falhar, o modelo fixo (a oferta não se perde). */
  async legendaDe(p, link, cfg, dono = null) {
    if (cfg.usarIa && this.af.cfgDe(dono).openrouterKey) {
      try {
        const r = await this.ia(dono).legenda(p, link, cfg.instrucoesIa)
        return { legenda: r.legenda, via: `IA (${r.modelo})` }
      } catch (err) {
        return { legenda: legendaModelo(p, link), via: 'modelo fixo', aviso: `IA: ${err.message}` }
      }
    }
    return { legenda: legendaModelo(p, link), via: 'modelo fixo' }
  }

  termoDaVez(name, cfg) {
    const ts = linhas(cfg.termos)
    if (!ts.length) return ''
    const i = (this.get(name).ultima?.indice ?? -1) + 1
    return ts[i % ts.length]
  }

  /**
   * Uma rodada: procura, filtra, gera link e legenda e põe na fila do número.
   * teste: não grava nada; mostra o que achou e monta só a primeira oferta.
   */
  async rodar(name, { teste = false, cfg: override } = {}) {
    const a = this.af.auto(name, { required: false })
    if (!a) throw httpError(409, `o ${name} ainda não posta ofertas: ligue em Automação › Envio`)
    const cfg = override ? normalizeBusca(override, this.get(name).cfg) : this.get(name).cfg
    if (!cfg.lojas.length) throw httpError(400, 'escolha pelo menos uma loja')
    // contas de afiliado e chave da IA do dono do número
    const dono = this.af.dono(name)
    if (this.busy.has(name)) throw httpError(409, 'a busca deste número já está rodando')
    this.busy.add(name)
    const t0 = Date.now()
    const termos = linhas(cfg.termos)
    const termo = this.termoDaVez(name, cfg)
    const res = { em: new Date().toISOString(), termo: termo || null, indice: termos.length ? termos.indexOf(termo) : null, teste, achados: 0, aprovados: 0, novas: [], erros: [], avisos: [] }
    try {
      const { achados, erros } = await this.procurar(cfg, termo, dono)
      res.erros.push(...erros)
      res.achados = achados.length
      const bons = this.filtrar(achados, cfg)
      res.aprovados = bons.length
      if (teste) res.lista = bons.slice(0, 12).map(p => ({ loja: p.loja, titulo: p.titulo, preco: p.preco, precoAntigo: p.precoAntigo, desconto: p.desconto, imagem: p.imagem, link: p.link }))
      const meta = teste ? 1 : cfg.porRodada
      let tentativas = 0
      for (const p of bons) {
        if (res.novas.length >= meta || tentativas >= meta * 3) break
        if (await this.jaUsado(name, p, cfg.naoRepetirDias)) continue
        tentativas++
        let link
        try {
          link = await this.linkDe(p, dono)
        } catch (err) {
          res.erros.push(`${p.loja} ${p.id || p.titulo.slice(0, 30)}: ${err.message}`)
          continue
        }
        if (link.aviso) res.avisos.push(link.aviso)
        const produtoId = link.produtoId || p.id || (p.loja === 'amazon' ? amazonAsin(p.link) : '')
        if (produtoId !== p.id && (await this.jaUsado(name, { ...p, id: produtoId }, cfg.naoRepetirDias))) continue
        const leg = await this.legendaDe(p, link.afiliado, cfg, dono)
        if (leg.aviso) res.avisos.push(leg.aviso)
        const imagem = link.imagem || p.imagem || ''
        const resumo = { loja: p.loja, titulo: p.titulo, preco: p.preco, desconto: p.desconto, link: link.afiliado, imagem, legenda: leg.legenda, texto: leg.via }
        if (teste) {
          res.novas.push(resumo)
          continue
        }
        const out = await this.af.addOffer({
          loja: p.loja,
          status: imagem ? 'pronta' : 'sem_imagem',
          chaveDedupe: `${name}|busca:${p.loja}:${produtoId || p.titulo.slice(0, 60)}:${hojeSp()}`,
          legenda: leg.legenda,
          linkOriginal: p.link,
          linkAfiliado: link.afiliado,
          produtoId,
          imagemUrl: imagem,
          origem: 'busca',
          erro: [link.aviso, leg.aviso].filter(Boolean).join(' | ')
        }, name)
        if (out.criada) res.novas.push({ ...resumo, id: out.oferta.id })
      }
    } finally {
      this.busy.delete(name)
    }
    res.ms = Date.now() - t0
    if (!teste) {
      const ultima = { ...res, novas: res.novas.map(n => ({ id: n.id, loja: n.loja, titulo: n.titulo, desconto: n.desconto, texto: n.texto })) }
      await query(
        `INSERT INTO aff_searches (instance_name, config, last_run_at, last_result) VALUES ($1, $2, now(), $3)
         ON CONFLICT (instance_name) DO UPDATE SET last_run_at = now(), last_result = EXCLUDED.last_result`,
        [name, this.get(name).cfg, ultima]
      )
      this.buscas.set(name, { ...this.get(name), ultimaEm: new Date(), ultima })
    }
    return res
  }

  /** Motivo para não rodar agora (ou null). */
  async espera(name, b, now = Date.now()) {
    const a = this.af.auto(name, { required: false })
    if (!a) return 'o número não posta ofertas'
    if (!this.af.donoAtivo(name)) return 'a assinatura do dono venceu'
    if (b.ultimaEm && now - new Date(b.ultimaEm).getTime() < b.cfg.intervaloMinutos * 60_000) return 'aguardando o intervalo'
    if (b.cfg.soNoHorario) {
      const { minutos } = localClock(now, this.af.tz)
      if (minutos < hm(a.cfg.horaInicio || '07:00') || minutos > hm(a.cfg.horaFim || '22:30')) return 'fora do horário do número'
    }
    if ((await this.af.readyCount(a)) >= b.cfg.filaMaxima) return 'a fila já está cheia'
    return null
  }

  /** A cada minuto: roda a busca dos números que estão na hora. */
  async tick(now = Date.now()) {
    for (const [name, b] of this.buscas) {
      if (!b.cfg.ativo || this.busy.has(name)) continue
      try {
        if (await this.espera(name, b, now)) continue
        const r = await this.rodar(name)
        logger.info({ numero: name, termo: r.termo, novas: r.novas.length, erros: r.erros.length }, 'busca própria')
      } catch (err) {
        logger.warn({ err: err.message, numero: name }, 'falha na busca própria')
      }
    }
  }
}
