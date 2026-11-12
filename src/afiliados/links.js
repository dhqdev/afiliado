// Troca os links das lojas pelos seus (Mercado Livre, Shopee e Amazon).
// Os links vêm de mensagens de grupos de terceiros: tudo o que sai daqui passa por safeFetch (só http/https,
// nada de endereço interno) e cookie de loja só vai para o domínio da própria loja.
import { createHash } from 'node:crypto'
import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'

export const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36'
const HTML_HEADERS = {
  'User-Agent': UA,
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7'
}

// ---------- endereços ----------

/** Host em minúsculas, sem usuário, porta e www. */
export function hostOf(url) {
  const m = String(url || '').match(/^https?:\/\/([^/?#]+)/i)
  if (!m) return ''
  return m[1].toLowerCase().replace(/^[^@]*@/, '').replace(/:\d+$/, '').replace(/^www\./, '')
}

// mercadolivre.com (sem .br) é o do link curto antigo de afiliado: mercadolivre.com/sec/XXXX
const isMl = h => /(^|\.)mercadolivre\.com(\.br)?$/.test(h) || h === 'meli.la' || /(^|\.)mercadolibre\.com$/.test(h)
const isShopee = h => /(^|\.)shopee\.com\.br$/.test(h) || h === 'shope.ee'
const isAmazonHost = h => /(^|\.)amazon\.[a-z.]+$/.test(h)
// Amazon, os encurtadores dela e os de terceiros que aparecem nos grupos (amzn.divulgador.link, amzlink.to...)
const isAmazon = h => !!h && (['a.co', 'amzn.to', 'amzn.eu', 'amzn.asia'].includes(h) || isAmazonHost(h) || /(^|\.)amzn[.-]/.test(h) || /^amz\w*link\./.test(h))

export const LOJA_DO_HOST = [['mercadolivre', isMl], ['shopee', isShopee], ['amazon', isAmazon]]

/** Loja de um link (ou null). */
export function storeOf(url) {
  const h = hostOf(url)
  for (const [loja, test] of LOJA_DO_HOST) if (test(h)) return loja
  return null
}

/** Todos os links da mensagem, sem pontuação colada no fim, sem repetidos. */
export function findLinks(text) {
  const urls = [...String(text || '').matchAll(/https?:\/\/[^\s"'<>]+/gi)].map(m => m[0].replace(/[.,;:!?)\]*_~]+$/, ''))
  return [...new Set(urls)].map(url => ({ url, loja: storeOf(url) }))
}

// ---------- rede ----------

function privateIp(ip) {
  if (isIP(ip) === 4) {
    const [a, b] = ip.split('.').map(Number)
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224
  }
  const v = ip.toLowerCase()
  if (v.startsWith('::ffff:')) return privateIp(v.slice(7))
  return v === '::' || v === '::1' || /^f[cd]/.test(v) || /^fe[89ab]/.test(v)
}

/** Só endereço público: barra localhost, rede interna da stack e afins (o link veio de um desconhecido). */
export async function assertPublicUrl(url) {
  let u
  try {
    u = new URL(url)
  } catch {
    throw new Error('link inválido')
  }
  if (!['http:', 'https:'].includes(u.protocol)) throw new Error('só links http ou https')
  const host = u.hostname.replace(/^\[|\]$/g, '')
  const ips = isIP(host) ? [host] : (await lookup(host, { all: true }).catch(() => [])).map(r => r.address)
  if (!ips.length) throw new Error(`o endereço ${host} não existe`)
  if (ips.some(privateIp)) throw new Error(`o endereço ${host} é interno`)
  return u
}

/**
 * fetch com prazo, sem endereço interno e seguindo redirecionamento na mão (cada salto conferido).
 * cookieFor(host) diz que cookie mandar em cada salto (nenhum por padrão).
 */
export async function safeFetch(url, { method = 'GET', headers = {}, body, follow = true, maxHops = 5, timeoutMs = 20_000, cookieFor, fetchImpl = fetch, check = assertPublicUrl } = {}) {
  let current = url
  for (let hop = 0; ; hop++) {
    await check(current)
    const h = { ...headers }
    const cookie = cookieFor?.(hostOf(current))
    if (cookie) h.Cookie = cookie
    const res = await fetchImpl(current, { method, headers: h, body, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) })
    const loc = res.headers.get('location')
    if (follow && loc && res.status >= 300 && res.status < 400 && hop < maxHops) {
      current = new URL(loc, current).toString()
      method = 'GET'
      body = undefined
      continue
    }
    res.finalUrl = current
    return res
  }
}

/** Para onde um link curto aponta (um salto, sem baixar a página). */
async function location(url, opts) {
  const res = await safeFetch(url, { ...opts, follow: false, headers: { 'User-Agent': UA } })
  const loc = res.headers.get('location')
  return loc ? new URL(loc, url).toString() : ''
}

// ---------- texto ----------

/** Tira convites de grupo (o do grupo de origem divulgaria o concorrente). */
export function tiraConvite(txt) {
  return String(txt || '')
    .replace(/(?:🔗\s*)?convide[\s\S]{0,160}?chat\.whatsapp\.com\/[A-Za-z0-9_-]+/gi, '')
    .replace(/(?:🔗\s*)?https?:\/\/chat\.whatsapp\.com\/[A-Za-z0-9_-]+/gi, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

/** Troca do mais longo para o mais curto (um link prefixo de outro não quebra o maior). */
export function trocaTudo(txt, trocas) {
  let s = String(txt || '')
  for (const t of [...trocas].sort((a, b) => b.de.length - a.de.length)) s = s.split(t.de).join(t.para)
  return s.replace(/[ \t]+$/gm, '').replace(/\n{3,}/g, '\n\n')
}

/** Chave da oferta sem id de produto: o texto sem links (a mesma oferta copiada em vários grupos). */
export function chaveDoTexto(txt) {
  return String(txt || '').toLowerCase().replace(/https?:\/\/\S+/g, '').replace(/[^a-z0-9À-ÿ]+/g, ' ').trim().slice(0, 80)
}

/** Dia em São Paulo (a mesma oferta só entra uma vez por dia). */
export const hojeSp = (ms = Date.now()) => new Date(ms - 3 * 3600_000).toISOString().slice(0, 10)

// ---------- Mercado Livre ----------

const desescapa = s => String(s || '').replace(/\\u002F/gi, '/').replace(/\\\//g, '/')

/** Da página que o link abre: a URL do produto, o id do anúncio e a foto. */
export function mlProductFromHtml(html) {
  let produtoUrl = ''
  // página de "perfil social" (o link de afiliado de outra pessoa): o botão "Ir para produto"
  const show = html.match(/"id"\s*:\s*"show_product"[\s\S]{0,400}?"url"\s*:\s*"([^"]+)"/i)
  if (show) produtoUrl = desescapa(show[1])
  if (!produtoUrl) {
    const og = html.match(/<meta[^>]+property=["']og:url["'][^>]+content=["']([^"']+)["']/i)
    const c = og ? desescapa(og[1]) : ''
    if (/\/up\/MLBU\d+|\/p\/MLB\d+|produto\.mercadolivre\.com\.br\/MLB-\d+/i.test(c)) produtoUrl = c
  }
  let itemId = ''
  if (produtoUrl) {
    const f = produtoUrl.match(/item_id(?:%3A|:)(MLB\d+)/i)
    const w = produtoUrl.match(/[?&#]wid=(MLB\d+)/i)
    const t = produtoUrl.match(/\/(MLB)-(\d+)/i)
    const p = produtoUrl.match(/\/(?:p|up)\/(ML[BU]\d+)/i)
    itemId = f?.[1] || w?.[1] || (t ? t[1] + t[2] : '') || p?.[1] || ''
  }
  let relUrl = ''
  if (produtoUrl) {
    try {
      const u = new URL(produtoUrl.startsWith('http') ? produtoUrl : `https://${produtoUrl}`)
      relUrl = (u.hostname + u.pathname).replace(/^www\./, '')
    } catch {
      relUrl = produtoUrl.replace(/^https?:\/\/(www\.)?/, '').split(/[?#]/)[0]
    }
  }
  let imagem = ''
  const img = html.match(/<meta[^>]+property=["']og:image["'][^>]+content=["']([^"']+)["']/i) || html.match(/<meta[^>]+name=["']image["'][^>]+content=["']([^"']+)["']/i)
  if (img) {
    // .jpg em vez de .webp e a versão 2X (maior resolução)
    imagem = desescapa(img[1]).replace(/\.webp(\?|$)/i, '.jpg$1')
    if (!/_2X_/i.test(imagem)) imagem = imagem.replace(/(D_NQ(?:_NP)?_)/i, '$12X_')
  }
  // nome do produto (só na página do produto: a de perfil social tem o nome de quem divulgou)
  let titulo = ''
  if (produtoUrl && !show) {
    const t = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i)
    titulo = t ? desescapaHtml(desescapa(t[1])).replace(/\s*[|-]\s*Mercado Livre.*$/i, '').trim().slice(0, 200) : ''
  }
  return { produtoUrl, itemId, relUrl, imagem, titulo }
}

const desescapaHtml = s => String(s || '').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')

/** "https://www.mercadolivre.com.br/cupons?x=1" -> "mercadolivre.com.br/cupons?x=1" (só páginas do ML). */
export function paginaMl(url) {
  try {
    const u = new URL(url)
    if (!/(^|\.)mercadoli(vre|bre)\.com(\.br)?$/.test(u.hostname)) return ''
    // sem o rastreio de quem divulgou antes
    for (const k of [...u.searchParams.keys()]) if (/^(matt_|utm_)|^(ref|forceInApp|tracking_id)$/i.test(k)) u.searchParams.delete(k)
    return u.hostname.replace(/^www\./, '') + u.pathname + u.search
  } catch {
    return ''
  }
}

function mergeCookies(original, setCookies = []) {
  const map = new Map()
  for (const c of String(original || '').split(';')) {
    const [k, ...v] = c.trim().split('=')
    if (k) map.set(k.trim(), v.join('='))
  }
  for (const str of setCookies) {
    const [k, ...v] = str.split(';')[0].trim().split('=')
    if (k) map.set(k.trim(), v.join('='))
  }
  return [...map].map(([k, v]) => `${k}=${v}`).join('; ')
}

/**
 * Link de afiliado do Mercado Livre. pagina=true aceita página que não é produto (cupons, campanha, loja):
 * o link vira o da própria página que ele abre.
 */
export async function convertMercadoLivre(link, { cookie = '', tag = '', pagina = false, fetchImpl, check } = {}) {
  if (!cookie) throw new Error('falta o cookie do Mercado Livre')
  if (!tag) throw new Error('falta a tag do Mercado Livre')
  const net = { fetchImpl, check }
  const mlCookie = h => (isMl(h) ? cookie : '')
  const page = await safeFetch(link, { ...net, headers: HTML_HEADERS, cookieFor: mlCookie, timeoutMs: 45_000 })
  const prod = mlProductFromHtml(await page.text())
  if (!prod.relUrl && pagina) prod.relUrl = paginaMl(page.finalUrl || link)
  if (!prod.relUrl) throw new Error(pagina ? 'o link não abriu uma página do Mercado Livre' : 'não achei o produto na página do Mercado Livre')

  const hub = await safeFetch('https://www.mercadolivre.com.br/afiliados/hub', { ...net, headers: { 'User-Agent': UA }, cookieFor: mlCookie })
  const html = await hub.text()
  const meta = html.match(/<meta[^>]+name=["']csrf-token["'][^>]+content=["']([^"']+)["']/i) || html.match(/<meta[^>]+content=["']([^"']+)["'][^>]+name=["']csrf-token["']/i)
  const csrf = meta?.[1] || cookie.match(/_csrf=([^;]+)/)?.[1]?.trim() || ''
  const cookies = mergeCookies(cookie, hub.headers.getSetCookie?.() || [])

  const res = await safeFetch('https://www.mercadolivre.com.br/affiliate-program/api/v2/affiliates/createLink', {
    ...net,
    method: 'POST',
    follow: false,
    headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf, 'User-Agent': UA },
    cookieFor: h => (isMl(h) ? cookies : ''),
    body: JSON.stringify({ itemId: prod.itemId || null, itemAddToList: prod.itemId || null, tag, type: 'product', urls: [prod.relUrl], extraCommission: 'false' })
  })
  const out = await res.json().catch(() => ({}))
  const afiliado = out?.urls?.[0]?.short_url
  if (!afiliado) throw new Error(`o Mercado Livre não gerou o link (${res.status}${out?.message ? `: ${out.message}` : ''}). Cookie vencido?`)
  return { afiliado, produtoId: prod.itemId, imagem: prod.imagem, titulo: prod.titulo }
}

// ---------- Shopee ----------

/** shopId e itemId de uma URL de produto da Shopee (vários formatos). */
export function shopeeIds(url) {
  for (const re of [/-i\.(\d+)\.(\d+)/, /\/(?:product|opaanlp)\/(\d+)\/(\d+)/, /\/(\d{6,})\/(\d{9,})(?:[/?#]|$)/]) {
    const m = String(url || '').match(re)
    if (m) return { shopId: m[1], itemId: m[2] }
  }
  return { shopId: '', itemId: '' }
}

/** Assinatura da API de afiliados: SHA256(appId + timestamp + corpo + segredo). */
export function shopeeSignature(appId, timestamp, body, secret) {
  return createHash('sha256').update(`${appId}${timestamp}${body}${secret}`).digest('hex')
}

export async function shopeeGraphql(query, { appId, secret, fetchImpl, check }) {
  const body = JSON.stringify({ query })
  const ts = String(Math.floor(Date.now() / 1000))
  const res = await safeFetch('https://open-api.affiliate.shopee.com.br/graphql', {
    fetchImpl,
    check,
    method: 'POST',
    follow: false,
    headers: { 'Content-Type': 'application/json', Authorization: `SHA256 Credential=${appId},Timestamp=${ts},Signature=${shopeeSignature(appId, ts, body, secret)}` },
    body
  })
  const out = await res.json().catch(() => ({}))
  if (out?.errors?.length) throw new Error(`Shopee: ${out.errors[0].message}`)
  return out?.data || {}
}

export async function convertShopee(link, { appId = '', secret = '', fetchImpl, check } = {}) {
  if (!appId || !secret) throw new Error('faltam o App ID e o segredo da Shopee')
  const net = { fetchImpl, check }
  // o link curto esconde os ids: o 301 já traz a URL real
  const urlFinal = (await location(link, net).catch(() => '')) || link
  const { shopId, itemId } = shopeeIds(urlFinal)
  // com os ids, a URL limpa (sem o rastreio de quem postou); sem ids é cupom ou campanha
  const origem = shopId && itemId ? `https://shopee.com.br/product/${shopId}/${itemId}` : urlFinal
  const data = await shopeeGraphql(`mutation { generateShortLink(input: { originUrl: ${JSON.stringify(origem)} }) { shortLink } }`, { appId, secret, ...net })
  const afiliado = data?.generateShortLink?.shortLink
  if (!afiliado) throw new Error('a Shopee não gerou o link')
  return { afiliado, produtoId: itemId }
}

export async function shopeePhoto(itemId, { appId, secret, fetchImpl, check }) {
  if (!/^\d+$/.test(String(itemId))) return ''
  const data = await shopeeGraphql(`{ productOfferV2(itemId: ${itemId}, limit: 1) { nodes { productName imageUrl price } } }`, { appId, secret, fetchImpl, check })
  return data?.productOfferV2?.nodes?.[0]?.imageUrl || ''
}

// ---------- Amazon ----------

export function amazonAsin(url) {
  const m = String(url || '').match(/\/(?:dp|gp\/product|gp\/aw\/d|product)\/([A-Z0-9]{10})(?:[/?#]|$)/i)
  return m ? m[1].toUpperCase() : ''
}

export async function convertAmazon(link, { tag = '', marketplaceId = '526970', cookie = '', fetchImpl, check } = {}) {
  if (!tag) throw new Error('falta a tag da Amazon')
  const net = { fetchImpl, check }
  // até dois encurtadores (amzlink.to -> amzn.to -> amazon), sem cookie nenhum: são servidores de terceiros
  let url = link
  for (let i = 0; i < 3 && !isAmazonHost(hostOf(url)); i++) {
    const next = await location(url, net).catch(() => '')
    if (!next) break
    url = next
  }
  // a tag de quem postou e o rastreio ficam para trás: com o ASIN, a URL é refeita do zero
  const asin = amazonAsin(url)
  let limpa = ''
  if (asin) limpa = `https://www.amazon.com.br/dp/${asin}?tag=${encodeURIComponent(tag)}`
  else if (isAmazonHost(hostOf(url))) limpa = `${url.split(/[?#]/)[0]}?tag=${encodeURIComponent(tag)}`
  // o encurtador não abriu: o destino continua com a tag do concorrente
  if (!limpa) throw new Error('o link não abriu na Amazon')

  // "?tag=" já é link de afiliado; o SiteStripe só deixa curto
  let curto = ''
  let aviso = ''
  if (cookie) {
    try {
      const q = new URLSearchParams({ longUrl: limpa, marketplaceId: String(marketplaceId) })
      const res = await safeFetch(`https://www.amazon.com.br/associates/sitestripe/getShortUrl?${q}`, {
        ...net,
        follow: false,
        headers: { accept: 'application/json, text/javascript, */*; q=0.01', 'accept-language': 'pt-BR,pt;q=0.9', referer: 'https://www.amazon.com.br/', 'x-requested-with': 'XMLHttpRequest', 'user-agent': UA },
        cookieFor: h => (isAmazonHost(h) ? cookie : '')
      })
      const out = await res.json().catch(() => ({}))
      curto = out.shortUrl || out.short_url || out.url || out.data?.shortUrl || ''
    } catch {
      curto = ''
    }
  }
  if (!curto) aviso = 'SITESTRIPE_FALHOU: link com ?tag= (comissão garantida), só não ficou curto. Provável cookie da Amazon vencido ou ausente.'
  return { afiliado: curto || limpa, produtoId: asin, aviso }
}

/** Foto boa da página do produto (data-old-hires ou hiRes; .gif é o pixel vazio). */
export function amazonPhotoFromHtml(html) {
  const limpo = String(html || '').replace(/\\\//g, '/')
  for (const re of [/data-old-hires="(https:[^"]+)"/, /"hiRes":"(https:[^"]+)"/, /id="landingImage"[^>]*?src="(https:[^"]+)"/]) {
    const m = limpo.match(re)
    if (m && !/\.gif(\?|$)/i.test(m[1])) return m[1]
  }
  return ''
}

export async function amazonPhoto(asin, { fetchImpl, check }) {
  if (!/^[A-Z0-9]{10}$/.test(asin)) return ''
  const res = await safeFetch(`https://www.amazon.com.br/dp/${asin}`, { fetchImpl, check, headers: HTML_HEADERS, timeoutMs: 30_000 })
  return amazonPhotoFromHtml(await res.text())
}

// ---------- mensagem inteira ----------

export const LOJAS_LINK = ['mercadolivre', 'shopee', 'amazon']

/** Lojas com a conta de afiliado preenchida (as únicas cujas ofertas valem a pena capturar). */
export function lojasConfiguradas(cfg = {}) {
  return [
    cfg.cookieMercadoLivre && cfg.tagMercadoLivre && 'mercadolivre',
    cfg.shopeeAppId && cfg.shopeeAppSecret && 'shopee',
    cfg.tagAmazon && 'amazon'
  ].filter(Boolean)
}

/**
 * Troca todos os links de loja da mensagem pelos seus.
 * cfg: { tagMercadoLivre, tagAmazon, marketplaceIdAmazon, shopeeAppId, shopeeAppSecret, cookieMercadoLivre, cookieAmazon }
 * opts: { lojas (as que convertem), buscarFoto, fetchImpl, check }
 * Devolve { legenda, trocas, naoConvertidos, avisos, loja, produtoId, linkOriginal, linkAfiliado, imagemUrl, titulo }.
 * Mercado Livre: só o primeiro link vira seu (cada um exige abrir a página); os outros saem da legenda.
 */
export async function convertMessage(text, cfg = {}, opts = {}) {
  const lojas = opts.lojas?.length ? opts.lojas : LOJAS_LINK
  const net = { fetchImpl: opts.fetchImpl, check: opts.check }
  const links = findLinks(text).filter(l => l.loja)
  const trocas = []
  const naoConvertidos = []
  const avisos = []
  let produto = null
  const anota = (loja, de, r) => {
    trocas.push({ loja, de, para: r.afiliado })
    if (r.aviso) avisos.push(r.aviso)
    if (r.produtoId && !produto) produto = { loja, de, para: r.afiliado, id: r.produtoId, imagem: r.imagem || '', titulo: r.titulo || '' }
  }
  let mlFeito = false
  for (const { url, loja } of links) {
    if (!lojas.includes(loja)) {
      naoConvertidos.push({ link: url, loja, erro: 'loja desligada neste fluxo' })
      continue
    }
    try {
      if (loja === 'mercadolivre') {
        if (mlFeito) {
          trocas.push({ loja, de: url, para: '' })
          avisos.push(`LINKS_REMOVIDOS: só o primeiro link do Mercado Livre virou seu; este saiu da legenda -> ${url}`)
          continue
        }
        mlFeito = true
        anota(loja, url, await convertMercadoLivre(url, { cookie: cfg.cookieMercadoLivre, tag: cfg.tagMercadoLivre, ...net }))
      } else if (loja === 'shopee') {
        anota(loja, url, await convertShopee(url, { appId: cfg.shopeeAppId, secret: cfg.shopeeAppSecret, ...net }))
      } else {
        anota(loja, url, await convertAmazon(url, { tag: cfg.tagAmazon, marketplaceId: cfg.marketplaceIdAmazon, cookie: cfg.cookieAmazon, ...net }))
      }
    } catch (err) {
      naoConvertidos.push({ link: url, loja, erro: err.message })
    }
  }
  const principal = produto || (trocas.find(t => t.para) ? { ...trocas.find(t => t.para), id: '' } : null)
  let imagemUrl = produto?.imagem || ''
  if (opts.buscarFoto && produto && !imagemUrl) {
    try {
      if (produto.loja === 'shopee') imagemUrl = await shopeePhoto(produto.id, { appId: cfg.shopeeAppId, secret: cfg.shopeeAppSecret, ...net })
      else if (produto.loja === 'amazon') imagemUrl = await amazonPhoto(produto.id, net)
    } catch (err) {
      avisos.push(`FOTO: ${err.message}`)
    }
  }
  return {
    legenda: trocaTudo(text, trocas),
    trocas,
    naoConvertidos,
    avisos,
    loja: principal?.loja || links[0]?.loja || null,
    produtoId: produto?.id || '',
    linkOriginal: principal?.de || links[0]?.url || '',
    linkAfiliado: principal?.para || '',
    imagemUrl,
    // nome do produto na loja (quando a página dá): completa a legenda que veio sem o nome
    titulo: produto?.titulo || ''
  }
}
