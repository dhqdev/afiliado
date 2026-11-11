// Status de oferta "com link": texto com fundo colorido e o cartão de prévia do link (foto, nome, preço, site),
// igual aos grupos grandes de ofertas. Quem vê o status toca no cartão ou no link e cai na loja.

import { UA, findLinks, safeFetch } from './links.js'

export const STATUS_FORMATOS = ['link', 'foto']
// cores do fundo do status (o WhatsApp aceita qualquer uma; estas leem bem com letra branca)
export const STATUS_CORES = [
  { v: 'auto', l: 'Uma cor diferente a cada post' },
  { v: '#128c7e', l: 'Verde WhatsApp' },
  { v: '#6510e0', l: 'Roxo' },
  { v: '#1f5fbf', l: 'Azul' },
  { v: '#d9480f', l: 'Laranja' },
  { v: '#c2185b', l: 'Rosa' },
  { v: '#212121', l: 'Preto' }
]
// a roda de cores do "uma cor diferente a cada post"
export const PALETA_STATUS = ['#128c7e', '#6510e0', '#1f5fbf', '#d9480f', '#c2185b', '#2e7d32', '#00838f', '#5e35b1', '#ad1457', '#37474f', '#e65100', '#283593']

/** Próxima cor: sorteada, nunca a mesma da anterior. */
export function proximaCor(anterior = '', random = Math.random) {
  const opcoes = PALETA_STATUS.filter(c => c !== anterior)
  return opcoes[Math.floor(random() * opcoes.length) % opcoes.length]
}
const NOME_LOJA = { mercadolivre: 'Mercado Livre', shopee: 'Shopee', amazon: 'Amazon' }

/** Linha sem emoji, sem marcação do WhatsApp (*negrito*, ~riscado~) e com espaços normais. */
export function limpaLinha(s) {
  return String(s || '')
    .replace(/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u{FE0F}|\u{200D}|\u{20E3}/gu, '')
    .replace(/[*_~`]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

const temLink = l => /https?:\/\/|\b[\w-]+\.(la|ly|com|br|to|me|co)\/\S/i.test(l)
const temPreco = l => /R\$\s*\d|\b\d[\d.]*,\d{2}\b/i.test(l)
// linhas que nunca são o nome do produto
const ehPropaganda = l => /cupom|c[óo]digo|%\s*off|frete|loja (verificada|oficial)|site oficial|\blink\b|clique|compre aqui|toque/i.test(l)
// chamadas, avaliações e avisos: só viram nome se não tiver nada melhor (e aí a legenda vai como veio)
const ehChamada = l => /\b(olha|olhem|corr[ea]m?|aproveit|imperd[ií]ve|baixou|menor pre[çc]o|hist[óo]ric|rel[âa]mpago|oferta|achad|promo|garant[ae]|acaba|estoque|chegou|vendid[oa]s?|entregue|avalia|estrelas|bora|gente|pessoal|demais|vale a pena|sem gastar|pre[çc][aã]o|absurd|bug|erro de pre[çc]o|v[áa]rias cores|dispon[íi]ve)/i.test(l)
const tudoMaiusculo = l => l === l.toUpperCase() && /[A-ZÀ-Ú]/.test(l)
const palavras = l => (l.match(/[A-Za-zÀ-ÿ]{2,}/g) || []).length

/** "Mouse Logitech G203 por R$ 99,90 https://..." -> "Mouse Logitech G203" (nome, preço e link na mesma linha). */
function nomeAntesDoPreco(l) {
  const corte = l.replace(/https?:\/\/\S+/g, ' ').split(/\s(?:de|por|apenas|s[óo]|hoje|agora|a partir de)?\s*:?\s*R\$|\s\d[\d.]*,\d{2}\b/i)[0]
  return limpaLinha(corte).replace(/[\s:|–-]+$/, '')
}

/** Nome do produto para o cartão: a linha mais "de produto" da legenda (sem link, preço ou chamada). */
export function tituloDaLegenda(legenda) {
  const todas = String(legenda || '').split('\n').map(limpaLinha).filter(Boolean)
  let linhas = todas.filter(l => l.length >= 6 && !temLink(l) && !temPreco(l) && !ehPropaganda(l))
  // tudo numa linha só: o que vem antes do preço ou do link
  if (!linhas.length) linhas = todas.filter(l => !ehPropaganda(l)).map(nomeAntesDoPreco).filter(l => l.length >= 6)
  linhas = linhas.filter(l => palavras(l) >= 2 && !ehChamada(l))
  if (!linhas.length) return ''
  // nome de produto costuma ser a linha mais longa e não vem toda em maiúsculas (essa é a chamada)
  const nota = l => (tudoMaiusculo(l) ? 0 : 1000) + Math.min(l.length, 120)
  const melhor = [...linhas].sort((a, b) => nota(b) - nota(a))[0]
  return melhor.length > 90 ? `${melhor.slice(0, 87).trimEnd()}...` : melhor
}

/** "149" / "1.299,9" / "54.90" -> "R$ 149,00" (formato brasileiro, sempre com centavos). */
export function fmtPreco(v) {
  let t = String(v || '').replace(/[^\d.,]/g, '')
  if (!t) return ''
  if (t.includes(',')) t = t.replace(/\./g, '').replace(',', '.')
  else if (/\.\d{1,2}$/.test(t)) t = t.replace(/\.(?=\d{3}(\D|$))/g, '')
  else t = t.replace(/\./g, '')
  const n = Number(t)
  if (!Number.isFinite(n) || n <= 0) return ''
  return `R$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

const valor = p => Number(String(p).replace(/[^\d,]/g, '').replace(',', '.')) || 0
// um preço: "R$ 1.299,90", "R$39" ou, sem o R$, só com centavos ("379,90")
const PRECO = '(?:R\\$\\s*([\\d.,]*\\d)|(\\d[\\d.]*,\\d{2})(?![\\d%]))'
// entre a palavra e o preço: espaço, dois-pontos e no máximo uma quebra de linha ("Por:\nR$ 39")
const SEP = '[ \\t]*:?[ \\t]*\\n?[ \\t]*'
const precoDe = m => m && (m[1] || m[2])

/**
 * Tira da conta os valores que não são o preço do produto: parcelas ("10x de R$ 23,90"), cupom e desconto
 * ("cupom de R$ 20 OFF", "economize R$ 50"), frete e cashback.
 */
function semRuido(texto) {
  return texto
    .replace(/\b\d{1,2}[ \t]*x[ \t]*(?:de[ \t]*)?(?:R\$[ \t]*)?[\d.,]*\d(?:[ \t]*sem juros)?/gi, ' ')
    .replace(/\b(?:cupom|c[óo]digo|desconto|economi[az]e?|economia|cashback|frete|off)\b[^\n]{0,25}?R\$[ \t]*[\d.,]*\d(?:[ \t]*off\b)?/gi, ' ')
    .replace(/R\$[ \t]*[\d.,]*\d[ \t]*(?:de[ \t]*)?(?:off|de desconto|desconto|cashback|de frete)\b/gi, ' ')
}

/**
 * Preço de antes e de agora que a legenda traz, já formatados: { de, por, nota }.
 * Entende "De R$78 Por R$66" (na mesma linha ou não), "Antes/Agora", "~R$ 449~ R$ 289", "A partir de",
 * Pix e cartão ("R$ 279 no Pix / R$ 299 no cartão" -> por R$ 279 no Pix) e ignora parcelas, cupom e frete.
 */
export function precosDaLegenda(legenda) {
  const texto = semRuido(String(legenda || '').split('\n').map(limpaLinha).filter(l => !/^https?:\/\/\S+$/.test(l)).join('\n').replace(/https?:\/\/\S+/g, ' '))
  const partir = texto.match(new RegExp(`a partir de[ \\t]*:?[ \\t]*${PRECO}`, 'i'))
  if (partir) return { de: '', por: fmtPreco(precoDe(partir)), nota: 'a partir de' }
  const de = precoDe(texto.match(new RegExp(`(?:\\bde|\\bantes|\\bera|\\bcusta(?:va)?)${SEP}${PRECO}`, 'i')))
  const por = precoDe(texto.match(new RegExp(`(?:\\bpor|\\bapenas|\\bs[óo]|\\bhoje|\\bagora|\\bsai(?: por)?)${SEP}${PRECO}`, 'i')))
  const pix = /\bpix\b/i.test(texto)
  if (de || por) return { de: fmtPreco(de), por: fmtPreco(por), nota: pix && por && !de && /cart[ãa]o|prazo|parcelad/i.test(texto) ? 'no Pix' : '' }
  const todos = [...texto.matchAll(new RegExp(PRECO, 'gi'))].map(m => fmtPreco(precoDe(m))).filter(Boolean)
  if (!todos.length) return { de: '', por: '', nota: '' }
  const ordem = [...new Set(todos)].sort((x, y) => valor(y) - valor(x))
  // à vista no Pix e mais caro no cartão: o preço é o do Pix (o do cartão não é "de")
  if (pix && /cart[ãa]o|prazo|parcelad|boleto/i.test(texto)) {
    const noPix = precoDe(texto.match(new RegExp(`${PRECO}[^\\n\\d]{0,20}\\bpix\\b`, 'i')))
    return { de: '', por: fmtPreco(noPix) || ordem[ordem.length - 1], nota: 'no Pix' }
  }
  // sem "de"/"por": dois preços = o maior é o de antes; um só = o de agora
  if (ordem.length >= 2) return { de: ordem[0], por: ordem[ordem.length - 1], nota: '' }
  return { de: '', por: ordem[0], nota: '' }
}

/** "Por R$ 39,90", "Por R$ 279,90 no Pix" ou "A partir de R$ 49,90". */
function linhaPor({ por, de, nota }) {
  const agora = por || de
  if (!agora) return ''
  return nota === 'a partir de' ? `A partir de ${agora}` : `Por ${agora}${nota ? ` ${nota}` : ''}`
}

/** Preço e loja para a segunda linha do cartão: "De R$ 149,00 por R$ 54,00 | Mercado Livre". */
export function descricaoDaLegenda(legenda, loja = '') {
  const p = precosDaLegenda(legenda)
  const preco = p.de && p.por && p.de !== p.por ? `De ${p.de} por ${p.por}${p.nota ? ` ${p.nota}` : ''}` : linhaPor(p)
  const nome = NOME_LOJA[loja] || ''
  return [preco, nome].filter(Boolean).join(' | ')
}

/** A linha do cupom ("Cupom: XYZ"), juntando o código que veio na linha de baixo ("CUPOM:\nXYZ"). */
export function cupomDaLegenda(legenda) {
  const linhas = String(legenda || '').split('\n').map(limpaLinha).filter(Boolean)
  const i = linhas.findIndex(l => /cupom|c[óo]digo promocional/i.test(l) && !temLink(l))
  if (i < 0) return ''
  let cupom = linhas[i]
  const prox = linhas[i + 1] || ''
  // só "Cupom:" ou "Use o cupom" e o código embaixo
  if (/(cupom|c[óo]digo)\s*:?\s*$/i.test(cupom) && /^[A-Z0-9][A-Z0-9_-]{2,24}$/i.test(prox)) cupom = `${cupom.replace(/\s*:?\s*$/, '')}: ${prox}`
  return cupom.length > 60 ? `${cupom.slice(0, 57).trimEnd()}...` : cupom
}

/**
 * O texto da oferta no layout dos grupos grandes (igual ao "Ofertas dos Parças"):
 *   🛒 Nome do produto
 *
 *   ❌ ~De: R$ 149,00~
 *   💸 *Por R$ 54,00* 🚨🔥
 *
 *   🎟️ cupom (se tiver)
 *
 *   👉🔗 link
 * Sem nome de produto, sem link ou com vários produtos (vários links de loja), volta a legenda como veio.
 */
export function layoutOferta(legenda, { link = '' } = {}) {
  const titulo = tituloDaLegenda(legenda)
  if (!titulo || !link) return String(legenda || '')
  const lojas = new Set(findLinks(legenda).filter(l => l.loja).map(l => l.url))
  if (lojas.size > 1) return String(legenda || '')
  const p = precosDaLegenda(legenda)
  const cupom = cupomDaLegenda(legenda)
  const por = linhaPor(p)
  const blocos = [
    `🛒 ${titulo}`,
    [p.de && p.por && p.de !== p.por ? `❌ ~De: ${p.de}~` : '', por ? `💸 *${por}* 🚨🔥` : ''].filter(Boolean).join('\n'),
    cupom ? `🎟️ ${cupom}` : '',
    `👉🔗 ${link}`
  ]
  return blocos.filter(Boolean).join('\n\n')
}

// o status usa o mesmo layout
export const textoDoStatus = layoutOferta

/** O link que vai no cartão: o de afiliado, se estiver na legenda; senão o primeiro link dela. */
export function linkDoStatus(legenda, linkAfiliado = '') {
  if (linkAfiliado && String(legenda || '').includes(linkAfiliado)) return linkAfiliado
  return findLinks(legenda)[0]?.url || ''
}

/** Baixa a foto do produto pela rede (só endereço público, no máximo 5 MB, só imagem). */
export async function baixaImagem(url, { fetchImpl, check, maxBytes = 5 * 1024 * 1024 } = {}) {
  const res = await safeFetch(url, { headers: { 'User-Agent': UA, Accept: 'image/*' }, timeoutMs: 15_000, fetchImpl, ...(check ? { check } : {}) })
  if (!res.ok) throw new Error(`a foto respondeu ${res.status}`)
  const tipo = res.headers.get('content-type') || ''
  if (tipo && !/^image\//i.test(tipo)) throw new Error(`a foto veio como ${tipo.split(';')[0]}`)
  const tamanho = Number(res.headers.get('content-length') || 0)
  if (tamanho > maxBytes) throw new Error('a foto é grande demais')
  const buf = Buffer.from(await res.arrayBuffer())
  if (buf.length > maxBytes) throw new Error('a foto é grande demais')
  if (!buf.length) throw new Error('a foto veio vazia')
  return buf
}
