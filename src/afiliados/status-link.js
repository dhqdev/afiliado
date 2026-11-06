// Status de oferta "com link": texto com fundo colorido e o cartão de prévia do link (foto, nome, preço, site),
// igual aos grupos grandes de ofertas. Quem vê o status toca no cartão ou no link e cai na loja.

import { UA, findLinks, safeFetch } from './links.js'

export const STATUS_FORMATOS = ['link', 'foto']
// cores do fundo do status (o WhatsApp aceita qualquer uma; estas leem bem com letra branca)
export const STATUS_CORES = [
  { v: '#128c7e', l: 'Verde WhatsApp' },
  { v: '#6510e0', l: 'Roxo' },
  { v: '#1f5fbf', l: 'Azul' },
  { v: '#d9480f', l: 'Laranja' },
  { v: '#c2185b', l: 'Rosa' },
  { v: '#212121', l: 'Preto' }
]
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
const ehPropaganda = l => /cupom|%\s*off|frete|loja verificada|link|clique|corre|aproveite|promo[cç][aã]o/i.test(l)
const tudoMaiusculo = l => l === l.toUpperCase() && /[A-ZÀ-Ú]/.test(l)

/** Nome do produto para o cartão: a linha mais "de produto" da legenda (sem link, preço ou chamada). */
export function tituloDaLegenda(legenda) {
  const linhas = String(legenda || '').split('\n').map(limpaLinha)
    .filter(l => l.length >= 6 && !temLink(l) && !temPreco(l) && !ehPropaganda(l))
  if (!linhas.length) return ''
  // nome de produto costuma ser a linha mais longa e não vem toda em maiúsculas (essa é a chamada)
  const nota = l => (tudoMaiusculo(l) ? 0 : 1000) + Math.min(l.length, 120)
  const melhor = [...linhas].sort((a, b) => nota(b) - nota(a))[0]
  return melhor.length > 100 ? `${melhor.slice(0, 97).trimEnd()}...` : melhor
}

/** Preço e loja para a segunda linha do cartão: "De R$ 78 por R$ 66 | Mercado Livre". */
export function descricaoDaLegenda(legenda, loja = '') {
  const linhas = String(legenda || '').split('\n').map(limpaLinha).filter(l => temPreco(l) && !temLink(l))
  const valor = l => l.match(/R\$\s*[\d.,]+/i)?.[0].replace(/R\$\s*/i, 'R$ ')
  const de = linhas.find(l => /^de\b/i.test(l))
  const por = linhas.find(l => /^(por|apenas|só|hoje)\b/i.test(l)) || linhas.find(l => l !== de)
  let preco = ''
  if (de && por && valor(de) && valor(por)) preco = `De ${valor(de)} por ${valor(por)}`
  else if (por && valor(por)) preco = `Por ${valor(por)}`
  else if (de && valor(de)) preco = valor(de)
  const nome = NOME_LOJA[loja] || ''
  return [preco, nome].filter(Boolean).join(' | ')
}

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
