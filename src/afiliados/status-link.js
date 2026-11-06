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
const temPreco = l => /R\$\s*\d/i.test(l)
const ehPropaganda = l => /cupom|%\s*off|frete|loja (verificada|oficial)|site oficial|link|clique|corre|aproveite|promo[cç][aã]o/i.test(l)
const tudoMaiusculo = l => l === l.toUpperCase() && /[A-ZÀ-Ú]/.test(l)

/** Nome do produto para o cartão: a linha mais "de produto" da legenda (sem link, preço ou chamada). */
export function tituloDaLegenda(legenda) {
  const linhas = String(legenda || '').split('\n').map(limpaLinha)
    .filter(l => l.length >= 6 && !temLink(l) && !temPreco(l) && !ehPropaganda(l))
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

/** Preço de antes e de agora que a legenda traz ("De R$78" e "Por R$66", na mesma linha ou não), já formatados. */
export function precosDaLegenda(legenda) {
  const texto = String(legenda || '').split('\n').map(limpaLinha).filter(l => !temLink(l)).join('\n')
  const num = '([\\d.,]*\\d)'
  const de = texto.match(new RegExp(`\\bde\\s*:?\\s*R\\$\\s*${num}`, 'i'))?.[1]
  const por = texto.match(new RegExp(`\\b(?:por|apenas|só|hoje|agora)\\s*:?\\s*R\\$\\s*${num}`, 'i'))?.[1]
  if (de || por) return { de: fmtPreco(de), por: fmtPreco(por) }
  // sem "de"/"por": dois preços = o maior é o de antes; um só = o de agora
  const todos = [...texto.matchAll(/R\$\s*([\d.,]*\d)/gi)].map(m => fmtPreco(m[1])).filter(Boolean)
  if (todos.length >= 2) {
    const n = x => Number(x.replace(/[^\d,]/g, '').replace(',', '.'))
    const [maior, menor] = [...todos].sort((x, y) => n(y) - n(x))
    return { de: maior, por: menor }
  }
  return { de: '', por: todos[0] || '' }
}

/** Preço e loja para a segunda linha do cartão: "De R$ 149,00 por R$ 54,00 | Mercado Livre". */
export function descricaoDaLegenda(legenda, loja = '') {
  const { de, por } = precosDaLegenda(legenda)
  let preco = ''
  if (de && por && de !== por) preco = `De ${de} por ${por}`
  else if (por || de) preco = `Por ${por || de}`
  const nome = NOME_LOJA[loja] || ''
  return [preco, nome].filter(Boolean).join(' | ')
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
 * Sem nome de produto ou sem link, volta a legenda como veio.
 */
export function layoutOferta(legenda, { link = '' } = {}) {
  const titulo = tituloDaLegenda(legenda)
  if (!titulo || !link) return String(legenda || '')
  const { de, por } = precosDaLegenda(legenda)
  const agora = por || de
  const cupom = String(legenda || '').split('\n').map(limpaLinha).find(l => /cupom/i.test(l) && !temLink(l))
  const blocos = [
    `🛒 ${titulo}`,
    [de && por && de !== por ? `❌ ~De: ${de}~` : '', agora ? `💸 *Por ${agora}* 🚨🔥` : ''].filter(Boolean).join('\n'),
    cupom ? `🎟️ ${cupom.length > 60 ? `${cupom.slice(0, 57).trimEnd()}...` : cupom}` : '',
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
