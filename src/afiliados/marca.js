// Marca d'água de outros grupos na foto capturada: os grupos de ofertas põem uma "pílula" escura com o @ deles
// (ex.: "@achadosmasculinos") em cima da foto. Aqui a gente acha essa pílula e escreve a sua marca por cima,
// do mesmo tamanho e no mesmo lugar. Não achou (ou a marca é de outro jeito), a foto vai como veio.
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const FONTE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'assets', 'fonts', 'DejaVuSans-Bold.ttf')
const LARGURA_ANALISE = 360
// cor da sua tarja (o roxo da Tekvo)
const COR_TARJA = '#6510e0'

async function carregaSharp() {
  try {
    return (await import('sharp')).default
  } catch {
    return null
  }
}

/**
 * Procura a pílula da marca d'água: bloco escuro bem mais largo que alto (3 a 16 vezes), com texto claro dentro,
 * de 12% a 75% da largura da foto. Devolve { x, y, w, h } em pixels da foto original, ou null.
 */
export async function achaMarca(image) {
  const sharp = await carregaSharp()
  if (!sharp) return null
  const meta = await sharp(image, { failOn: 'none' }).metadata()
  const W0 = meta.width
  const H0 = meta.height
  if (!W0 || !H0) return null
  // sempre na mesma escala (foto pequena é ampliada): a tarja fica com a mesma espessura em pixels
  const esc = LARGURA_ANALISE / W0
  const W = Math.max(1, Math.round(W0 * esc))
  const H = Math.max(1, Math.round(H0 * esc))
  const { data: rgb } = await sharp(image, { failOn: 'none' }).rotate().resize(W, H, { fit: 'fill' }).removeAlpha().raw().toBuffer({ resolveWithObject: true })
  const data = new Uint8Array(W * H)
  const escuro = new Uint8Array(W * H)
  for (let i = 0; i < W * H; i++) {
    const r = rgb[i * 3]
    const g = rgb[i * 3 + 1]
    const b = rgb[i * 3 + 2]
    data[i] = Math.round(0.299 * r + 0.587 * g + 0.114 * b)
    // a tarja é preta "neutra": um tecido azul-marinho ou marrom escuro ao lado não se mistura com ela
    escuro[i] = data[i] < 55 && Math.max(r, g, b) - Math.min(r, g, b) < 24 ? 1 : 0
  }
  // tira 1 px da borda do escuro: sombra fina ou costura encostada na tarja não gruda nela
  const nucleo = new Uint8Array(W * H)
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const i = y * W + x
      nucleo[i] = escuro[i] && escuro[i - 1] && escuro[i + 1] && escuro[i - W] && escuro[i + W] ? 1 : 0
    }
  }
  // componentes ligados de pixels escuros
  const visto = new Uint8Array(W * H)
  const pilha = new Int32Array(W * H)
  let melhor = null
  for (let start = 0; start < W * H; start++) {
    if (!nucleo[start] || visto[start]) continue
    let topo = 0
    pilha[topo++] = start
    visto[start] = 1
    let n = 0
    let x0 = W
    let y0 = H
    let x1 = 0
    let y1 = 0
    while (topo) {
      const p = pilha[--topo]
      n++
      const x = p % W
      const y = (p - x) / W
      if (x < x0) x0 = x
      if (x > x1) x1 = x
      if (y < y0) y0 = y
      if (y > y1) y1 = y
      for (const q of [p - 1, p + 1, p - W, p + W]) {
        if (q < 0 || q >= W * H || visto[q] || !nucleo[q]) continue
        if ((q === p - 1 && x === 0) || (q === p + 1 && x === W - 1)) continue
        visto[q] = 1
        pilha[topo++] = q
      }
    }
    const w = x1 - x0 + 1
    const h = y1 - y0 + 1
    if (w < W * 0.12 || w > W * 0.75 || h < 6 || h > H * 0.16) continue
    const prop = w / h
    if (prop < 3 || prop > 16) continue
    // dentro do retângulo: quase tudo escuro (a pílula) e o resto claro (as letras)
    let soma = 0
    let furos = 0
    for (let y = y0; y <= y1; y++) {
      for (let x = x0; x <= x1; x++) {
        const v = data[y * W + x]
        if (!escuro[y * W + x]) {
          furos++
          soma += v
        }
      }
    }
    const area = w * h
    const cheio = n / area
    const letras = furos / area
    if (cheio < 0.5 || letras < 0.04 || letras > 0.45 || soma / Math.max(furos, 1) < 90) continue
    if (!melhor || area > melhor.area) melhor = { x0, y0, w, h, area }
  }
  if (!melhor) return null
  const k = 1 / esc
  // uma folguinha para cobrir a borda arredondada e o antisserrilhado
  const pad = 3
  const x = Math.max(0, Math.floor((melhor.x0 - pad) * k))
  const y = Math.max(0, Math.floor((melhor.y0 - pad) * k))
  return { x, y, w: Math.min(W0 - x, Math.ceil((melhor.w + pad * 2) * k)), h: Math.min(H0 - y, Math.ceil((melhor.h + pad * 2) * k)) }
}

const escXml = s => String(s).replace(/[<>&"']/g, c => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', '"': '&quot;', "'": '&apos;' })[c])

/** A sua pílula: fundo roxo arredondado e o texto branco centralizado, do tamanho da que estava lá. */
async function pilula(sharp, texto, w, h) {
  const fundo = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect x="0" y="0" width="${w}" height="${h}" rx="${Math.round(h / 3)}" ry="${Math.round(h / 3)}" fill="${COR_TARJA}"/></svg>`)
  const letra = await sharp({
    text: { text: `<span foreground="white">${escXml(texto)}</span>`, fontfile: FONTE, font: 'DejaVu Sans Bold', rgba: true, width: Math.max(1, Math.round(w * 0.86)), height: Math.max(1, Math.round(h * 0.62)), align: 'centre' }
  }).png().toBuffer()
  const m = await sharp(letra).metadata()
  return sharp(fundo)
    .composite([{ input: letra, left: Math.max(0, Math.round((w - m.width) / 2)), top: Math.max(0, Math.round((h - m.height) / 2)) }])
    .png()
    .toBuffer()
}

/**
 * Troca a marca d'água de outro grupo pela sua. texto vazio = não mexe.
 * Devolve { buffer, trocou, onde } (trocou = false quando não achou marca: a foto volta igual).
 */
export async function trocaMarca(image, texto) {
  const marca = String(texto || '').trim()
  if (!marca || !Buffer.isBuffer(image) || !image.length) return { buffer: image, trocou: false }
  const sharp = await carregaSharp()
  if (!sharp) return { buffer: image, trocou: false }
  const onde = await achaMarca(image)
  if (!onde) return { buffer: image, trocou: false }
  const nova = await pilula(sharp, marca, onde.w, onde.h)
  const buffer = await sharp(image, { failOn: 'none' }).rotate().composite([{ input: nova, left: onde.x, top: onde.y }]).jpeg({ quality: 90 }).toBuffer()
  return { buffer, trocou: true, onde }
}
