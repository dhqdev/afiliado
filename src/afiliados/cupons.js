// Alerta de cupons: a mensagem "NOVOS CUPONS NO ML" dos grupos grandes, com o cartão do link (imagem grande),
// as categorias em negrito, cada cupom com 🎟️🎟️ CÓDIGO e a regra, e no fim o seu link de afiliado.
// Cada número tem a sua lista (aff_settings "cupons:<número>"). A lista pode ser escrita à mão, colada de outro
// grupo ou atualizada sozinha quando um alerta de cupons aparece num grupo acompanhado.
import { readFile } from 'node:fs/promises'
import { query } from '../db.js'
import { logger } from '../logger.js'
import { UA, convertMercadoLivre, convertMessage, findLinks, safeFetch, storeOf } from './links.js'
import { baixaImagem } from './status-link.js'

const httpError = (status, message) => Object.assign(new Error(message), { status })

export const CHAMADA_PADRAO = '👉 Ative aqui e pesquise pelo produto desejado:'

export const CUPONS_DEFAULT = {
  titulo: 'NOVOS CUPONS NO ML',
  // [{ categoria, codigo, descricao }]
  itens: [],
  chamada: CHAMADA_PADRAO,
  // link que vai no fim (página de cupons, campanha...); converter = vira o seu link de afiliado
  link: 'https://www.mercadolivre.com.br/cupons',
  converter: true,
  // '' = o grupo de destino do número
  grupo: '',
  // imagem do cartão: 'pagina' (a do link), 'propria' (a que você subiu) ou 'padrao' (a amarela do painel)
  imagemModo: 'pagina',
  // pega a lista sozinho quando um alerta de cupons aparece num grupo acompanhado
  autoAtualizar: false,
  // e posta sozinho quando a lista mudar (no máximo uma vez a cada horasEntre)
  autoPostar: false,
  horasEntre: 6
}
const IMAGEM_MODOS = ['pagina', 'propria', 'padrao']
const MAX_ITENS = 40
const MAX_IMAGEM = 2 * 1024 * 1024

const corta = (v, n) => String(v ?? '').replace(/\r/g, '').slice(0, n)

export function normalizeItens(list) {
  if (!Array.isArray(list)) return []
  return list
    .map(i => ({ categoria: corta(i?.categoria, 80).trim(), codigo: corta(i?.codigo, 40).trim().replace(/\s+/g, ''), descricao: corta(i?.descricao, 300).trim() }))
    .filter(i => i.codigo)
    .slice(0, MAX_ITENS)
}

export function normalizeCupons(input = {}, current = CUPONS_DEFAULT) {
  const out = { ...CUPONS_DEFAULT, ...current }
  for (const k of Object.keys(CUPONS_DEFAULT)) {
    if (!(k in input) || input[k] === undefined) continue
    const v = input[k]
    if (k === 'itens') out.itens = normalizeItens(v)
    else if (['converter', 'autoAtualizar', 'autoPostar'].includes(k)) out[k] = v === true || v === 'true' || v === 'on' || v === 1
    else if (k === 'horasEntre') out.horasEntre = Math.min(72, Math.max(1, Math.round(Number(v)) || CUPONS_DEFAULT.horasEntre))
    else if (k === 'imagemModo') out.imagemModo = IMAGEM_MODOS.includes(v) ? v : 'pagina'
    else if (k === 'link') {
      const l = String(v || '').trim()
      out.link = !l || /^https?:\/\/\S+$/i.test(l) ? l.slice(0, 500) : out.link
    } else out[k] = corta(v, k === 'titulo' ? 200 : 300).trim()
  }
  return out
}

/** Os cupons em grupos de categoria seguidos (linha sem categoria fica na de cima). */
export function agrupaCupons(itens = []) {
  const grupos = []
  for (const i of itens) {
    const cat = i.categoria || ''
    const ult = grupos[grupos.length - 1]
    if (ult && (!cat || cat === ult.categoria)) ult.cupons.push(i)
    else grupos.push({ categoria: cat, cupons: [i] })
  }
  return grupos
}

/**
 * O texto do alerta, igual aos grupos grandes:
 *   NOVOS CUPONS NO ML
 *
 *   *Tecnologia e Eletrodomésticos*
 *   🎟️🎟️ *FAVORITO*
 *   10% OFF no site em compras a partir de R$149, limitado a R$200.
 *
 *   👉 Ative aqui e pesquise pelo produto desejado: <link>
 */
export function textoCupons(cfg = {}, link = '') {
  const blocos = []
  if (cfg.titulo) blocos.push(cfg.titulo)
  for (const g of agrupaCupons(cfg.itens || [])) {
    const cupons = g.cupons.map(c => [`🎟️🎟️ *${c.codigo}*`, c.descricao].filter(Boolean).join('\n'))
    if (g.categoria) cupons[0] = `*${g.categoria}*\n${cupons[0]}`
    blocos.push(...cupons)
  }
  const fim = [cfg.chamada ?? CHAMADA_PADRAO, link].filter(Boolean).join(' ')
  if (fim) blocos.push(fim)
  return blocos.join('\n\n')
}

const TICKET = /^(?:[🎟🎫🏷]️?\s*)+/u
const semMarcas = l => l.replace(/[*_~]/g, '').trim()
const ehCupom = l => TICKET.test(l) || /^cupom\s*:/i.test(l)
const codigoDe = l => {
  const resto = l.replace(TICKET, '').replace(/^cupom\s*:?\s*/i, '').trim()
  const m = resto.match(/^([A-Z0-9][A-Z0-9_-]{2,39})\b/i)
  return m ? m[1].toUpperCase() : ''
}

/**
 * Lê um alerta de cupons (colado ou visto num grupo): título, cupons com categoria e descrição, e o link do fim.
 * Devolve null quando o texto não tem pelo menos minCupons cupons.
 */
export function lerAlertaCupons(texto, { minCupons = 1 } = {}) {
  const linhas = String(texto || '').replace(/\r/g, '').split('\n').map(semMarcas)
  const itens = []
  let titulo = ''
  let categoria = ''
  let i = 0
  const proxima = j => {
    for (let k = j; k < linhas.length; k++) if (linhas[k]) return linhas[k]
    return ''
  }
  for (; i < linhas.length; i++) {
    const l = linhas[i]
    if (!l) continue
    if (ehCupom(l)) {
      const codigo = codigoDe(l)
      // descrição: o resto da linha do cupom (depois do código) e as linhas seguintes até a linha em branco
      const desc = []
      const resto = l.replace(TICKET, '').replace(/^cupom\s*:?\s*/i, '').trim().slice(codigo.length).replace(/^[\s:–—-]+/, '')
      if (resto) desc.push(resto)
      while (i + 1 < linhas.length && linhas[i + 1] && !ehCupom(linhas[i + 1]) && !findLinks(linhas[i + 1]).length) desc.push(linhas[++i])
      if (codigo) itens.push({ categoria, codigo, descricao: desc.join(' ') })
      continue
    }
    if (findLinks(l).length) continue
    // linha solta seguida de um cupom: categoria; antes do primeiro cupom e da primeira categoria: título
    if (ehCupom(proxima(i + 1))) categoria = l.replace(/:$/, '')
    else if (!itens.length && !titulo) titulo = l
  }
  if (itens.length < minCupons) return null
  // o link do fim e a frase antes dele
  let link = ''
  let chamada = ''
  for (let k = linhas.length - 1; k >= 0; k--) {
    const ls = findLinks(linhas[k])
    if (!ls.length) continue
    link = ls[ls.length - 1].url
    chamada = linhas[k].slice(0, linhas[k].indexOf(link)).trim()
    break
  }
  const vistos = new Set()
  return {
    titulo,
    itens: itens.filter(x => !vistos.has(x.codigo) && vistos.add(x.codigo)),
    link,
    chamada
  }
}

const assinatura = itens => itens.map(i => i.codigo).sort().join(',')

const ogDe = (html, prop) => {
  const a = html.match(new RegExp(`<meta[^>]+(?:property|name)=["']${prop}["'][^>]+content=["']([^"']+)["']`, 'i'))
  const b = html.match(new RegExp(`<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${prop}["']`, 'i'))
  return (a?.[1] || b?.[1] || '').replace(/&amp;/g, '&').replace(/\\u002F/gi, '/')
}

const PADRAO_URL = new URL('../../public/cupom-alerta.jpg', import.meta.url)

export class Cupons {
  constructor(af, { fetchImpl, check } = {}) {
    this.af = af
    this.net = { fetchImpl, check }
    this.cache = new Map()
    this.timers = new Map()
  }

  key(name) {
    return `cupons:${name}`
  }

  async state(name) {
    if (this.cache.has(name)) return this.cache.get(name)
    const { rows } = await query('SELECT value FROM aff_settings WHERE key = $1', [this.key(name)])
    const v = rows[0]?.value || {}
    const st = { cfg: normalizeCupons(v.cfg || {}), imagem: v.imagem || null, linkDe: v.linkDe || '', linkAfiliado: v.linkAfiliado || '', ogImagem: v.ogImagem || '', ogTitulo: v.ogTitulo || '', ogDe: v.ogDe || '', ultimoPost: v.ultimoPost || null, capturado: v.capturado || null }
    this.cache.set(name, st)
    return st
  }

  async persist(name, st) {
    this.cache.set(name, st)
    await query(
      `INSERT INTO aff_settings (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [this.key(name), st]
    )
  }

  async view(name) {
    const st = await this.state(name)
    const a = this.af.auto(name, { required: false })
    const link = this.linkPronto(st)
    return {
      numero: name,
      config: st.cfg,
      grupoDestino: a?.cfg.grupoDestino || '',
      temImagem: !!st.imagem,
      linkAfiliado: link,
      texto: textoCupons(st.cfg, link || st.cfg.link),
      ultimoPost: st.ultimoPost,
      capturado: st.capturado
    }
  }

  async save(name, input = {}) {
    if (!this.af.manager.get(name)) throw httpError(404, `conexão "${name}" não encontrada`)
    const st = await this.state(name)
    st.cfg = normalizeCupons(input, st.cfg)
    await this.persist(name, st)
    return this.view(name)
  }

  /** Imagem própria do cartão (base64 de JPEG/PNG/WebP, até 2 MB) ou null para apagar. */
  async saveImagem(name, base64) {
    const st = await this.state(name)
    if (!base64) st.imagem = null
    else {
      const b = String(base64).replace(/^data:[^,]+,/, '')
      const buf = Buffer.from(b, 'base64')
      if (!buf.length || buf.length > MAX_IMAGEM) throw httpError(400, 'a imagem precisa ter até 2 MB')
      if (!(buf[0] === 0xff && buf[1] === 0xd8) && !(buf[0] === 0x89 && buf[1] === 0x50) && buf.slice(8, 12).toString() !== 'WEBP') throw httpError(400, 'mande uma imagem JPG, PNG ou WebP')
      st.imagem = b
      if (st.cfg.imagemModo !== 'propria') st.cfg.imagemModo = 'propria'
    }
    await this.persist(name, st)
    return this.view(name)
  }

  async imagemPropria(name) {
    const st = await this.state(name)
    return st.imagem ? Buffer.from(st.imagem, 'base64') : null
  }

  linkPronto(st) {
    if (!st.cfg.link) return ''
    if (!st.cfg.converter) return st.cfg.link
    return st.linkDe === st.cfg.link ? st.linkAfiliado : ''
  }

  /** O link do fim já como o seu link de afiliado (gera uma vez e guarda até o link mudar). */
  async linkFinal(name, st) {
    const link = st.cfg.link
    if (!link) return ''
    if (!st.cfg.converter) return link
    if (st.linkDe === link && st.linkAfiliado) return st.linkAfiliado
    const lc = await this.af.linkConfig(this.af.dono(name))
    let afiliado
    const loja = storeOf(link)
    if (loja === 'mercadolivre') {
      const r = await convertMercadoLivre(link, { cookie: lc.cookieMercadoLivre, tag: lc.tagMercadoLivre, pagina: true, ...this.net })
      afiliado = r.afiliado
    } else if (loja) {
      const r = await convertMessage(link, lc, { lojas: [loja], ...this.net })
      if (!r.linkAfiliado) throw new Error(r.naoConvertidos[0]?.erro || 'não deu para gerar o seu link')
      afiliado = r.linkAfiliado
    } else throw new Error('o link precisa ser do Mercado Livre, da Shopee ou da Amazon para virar o seu (ou desligue "Converter")')
    st.linkDe = link
    st.linkAfiliado = afiliado
    await this.persist(name, st)
    return afiliado
  }

  /** Imagem e título do cartão do link: a imagem escolhida, a da página do link ou a amarela do painel. */
  async cartao(name, st, link) {
    let image = null
    let title = st.cfg.titulo || 'Cupons'
    const avisos = []
    if (st.cfg.imagemModo === 'propria' && st.imagem) image = Buffer.from(st.imagem, 'base64')
    if (!image && st.cfg.imagemModo !== 'padrao') {
      try {
        if (st.ogDe !== link) {
          const res = await safeFetch(link, { headers: { 'User-Agent': UA, Accept: 'text/html' }, timeoutMs: 20_000, ...this.net })
          const html = (await res.text()).slice(0, 400_000)
          st.ogImagem = ogDe(html, 'og:image')
          st.ogDe = link
          const t = ogDe(html, 'og:title')
          if (t) st.ogTitulo = t
        }
        if (st.ogTitulo) title = st.ogTitulo
        if (st.ogImagem) image = await baixaImagem(st.ogImagem, this.net)
      } catch (err) {
        avisos.push(`imagem da página: ${err.message}`)
      }
    }
    if (!image) image = await readFile(PADRAO_URL).catch(() => null)
    return { image, title, avisos }
  }

  /** Confere o que falta, gera o link e devolve o texto final (sem postar). */
  async montar(name) {
    const st = await this.state(name)
    if (!st.cfg.itens.length) throw httpError(400, 'a lista de cupons está vazia')
    const link = await this.linkFinal(name, st)
    return { st, link, texto: textoCupons(st.cfg, link) }
  }

  async previa(name) {
    const { link, texto } = await this.montar(name)
    return { ok: true, link, texto }
  }

  /** Posta o alerta no grupo (o do número ou o escolhido aqui), com o cartão do link. */
  async postar(name, { auto = false } = {}) {
    const a = this.af.auto(name, { required: false })
    if (!this.af.donoAtivo(name)) throw httpError(409, 'a assinatura venceu: pague em Assinatura para voltar a postar')
    // no rodízio do grupo, quem posta é o número da vez
    const quem = this.af.rodizio.postador(name)
    const inst = this.af.manager.get(quem)
    if (!inst) throw httpError(404, `a conexão "${quem}" não existe`)
    if (inst.status !== 'open') throw httpError(409, `a conexão "${quem}" está desconectada`)
    const { st, link, texto } = await this.montar(name)
    const grupo = st.cfg.grupo || a?.cfg.grupoDestino
    if (!grupo) throw httpError(400, 'escolha o grupo aqui ou defina o grupo de destino do número em Automação › Envio')
    let content = { text: texto }
    let via = 'só texto'
    const avisos = []
    if (link) {
      try {
        const c = await this.cartao(name, st, link)
        avisos.push(...c.avisos)
        const linkPreview = await inst.linkPreviewFor({ url: link, title: c.title, description: '', image: c.image })
        content = { text: texto, linkPreview }
        via = linkPreview.highQualityThumbnail ? 'cartão do link, imagem grande' : 'cartão do link, imagem pequena'
      } catch (err) {
        avisos.push(`cartão: ${err.message}`)
      }
    }
    const sent = await inst.send(grupo, content)
    st.ultimoPost = { em: new Date().toISOString(), grupo, codigos: assinatura(st.cfg.itens), auto, via, id: sent?.key?.id || null }
    await this.persist(name, st)
    this.af.count(inst.name, 'postadas')
    return { ok: true, via, grupo, avisos, texto, numero: inst.name }
  }

  /**
   * Mensagem de grupo acompanhado: se for um alerta de cupons (2 ou mais), guarda como "visto nos grupos" de cada
   * número que esse grupo alimenta; com autoAtualizar troca a lista, e com autoPostar posta (lista nova, no intervalo).
   */
  async onMessage(inst, data) {
    if (!data?.isGroup || !data.watched || !data.text) return
    if (this.af.automations().some(a => a.cfg.grupoDestino === data.chat)) return
    const lido = lerAlertaCupons(data.text, { minCupons: 2 })
    if (!lido) return
    const nomes = new Set([inst.name, ...this.af.fedBy(inst.name).map(a => a.name)])
    for (const name of nomes) {
      if (this.af.dono(name) !== this.af.dono(inst.name)) continue
      const st = await this.state(name)
      st.capturado = { em: new Date().toISOString(), grupo: inst.watchedGroups?.get(data.chat) || data.chat, por: inst.name, ...lido }
      const mudou = st.cfg.autoAtualizar && assinatura(lido.itens) !== assinatura(st.cfg.itens)
      if (mudou) {
        st.cfg.itens = normalizeItens(lido.itens)
        if (lido.titulo) st.cfg.titulo = corta(lido.titulo, 200)
      }
      await this.persist(name, st)
      if (mudou && st.cfg.autoPostar) this.agenda(name)
    }
  }

  /** Posta sozinho daqui a 1 a 4 min (como uma pessoa), se já passou o intervalo e a lista é nova. */
  agenda(name) {
    if (this.timers.has(name)) return
    const ms = 60_000 + Math.floor(Math.random() * 180_000)
    const t = setTimeout(async () => {
      this.timers.delete(name)
      try {
        const st = await this.state(name)
        const ult = st.ultimoPost
        if (ult?.codigos === assinatura(st.cfg.itens)) return
        if (ult && Date.now() - new Date(ult.em).getTime() < st.cfg.horasEntre * 3600_000) return
        const a = this.af.auto(name, { required: false })
        if (a?.cfg.envioPausado) return
        await this.postar(name, { auto: true })
      } catch (err) {
        logger.warn({ err: err.message, instance: name }, 'falha ao postar o alerta de cupons')
      }
    }, ms)
    t.unref?.()
    this.timers.set(name, t)
  }

  stop() {
    for (const t of this.timers.values()) clearTimeout(t)
    this.timers.clear()
  }
}
