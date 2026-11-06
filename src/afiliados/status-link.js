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
  return melhor.length > 90 ? `${melhor.slice(0, 87).trimEnd()}...` : melhor
}

/** Preço de antes e de agora que a legenda traz ("De R$78" / "Por R$66"), já no formato "R$ 78". */
export function precosDaLegenda(legenda) {
  const linhas = String(legenda || '').split('\n').map(limpaLinha).filter(l => temPreco(l) && !temLink(l))
  const valor = l => l?.match(/R\$\s*[\d.,]*\d/i)?.[0].replace(/R\$\s*/i, 'R$ ') || ''
  const de = linhas.find(l => /^de\b/i.test(l))
  const por = linhas.find(l => /^(por|apenas|só|hoje)\b/i.test(l)) || linhas.find(l => l !== de)
  return { de: valor(de), por: valor(por) }
}

/** Preço e loja para a segunda linha do cartão: "De R$ 78 por R$ 66 | Mercado Livre". */
export function descricaoDaLegenda(legenda, loja = '') {
  const { de, por } = precosDaLegenda(legenda)
  let preco = ''
  if (de && por) preco = `De ${de} por ${por}`
  else if (por) preco = `Por ${por}`
  else if (de) preco = de
  const nome = NOME_LOJA[loja] || ''
  return [preco, nome].filter(Boolean).join(' | ')
}

/**
 * Texto do status, curto e centrado como nos grupos grandes: nome em negrito, preço riscado e o novo,
 * cupom, loja e o link. Texto curto faz o WhatsApp usar letra maior. Sem nome de produto, volta a legenda.
 */
export function textoDoStatus(legenda, { loja = '', link = '' } = {}) {
  const titulo = tituloDaLegenda(legenda)
  if (!titulo || !link) return String(legenda || '')
  const { de, por } = precosDaLegenda(legenda)
  const linhas = String(legenda || '').split('\n').map(limpaLinha)
  const cupom = linhas.find(l => /cupom/i.test(l) && !temLink(l))
  const selo = NOME_LOJA[loja] || linhas.find(l => /oficial|verificad/i.test(l) && !temLink(l)) || ''
  const blocos = [
    `🛒 *${titulo}*`,
    [de && de !== por ? `❌ ~De: ${de}~` : '', por ? `🔥 *Por: ${por}*` : ''].filter(Boolean).join('\n'),
    [cupom ? `🎟️ ${cupom.length > 60 ? `${cupom.slice(0, 57).trimEnd()}...` : cupom}` : '', selo ? `✅ ${selo}` : ''].filter(Boolean).join('\n'),
    `👉 ${link}`
  ]
  return blocos.filter(Boolean).join('\n\n')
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
