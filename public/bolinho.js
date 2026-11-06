// Bolinho, o mascote do painel: o mesmo do Planejai (bolinha branca, fosca, com olhos que falam).
// O corpo fica parado; quem fala são os olhos: seguem o mouse/dedo, passeiam sozinhos, piscam e mudam
// de forma em cada humor. Ao tocar, ele amassa e reage. JS puro, sem build: bolinho() devolve o SVG em
// texto e a "vida" (piscar, olhar, gestos) é uma só para todos os que estão na tela.
/* exported bolinho, momo, BOLINHO */

const BOLINHO = 'Bolinho'

const B_INK = '#121214'
const B_LX = 45
const B_RX = 75
const B_EY = 78.5
// corpo como no Planejai: topo largo e quase reto, laterais retas, cantos bem arredondados
const B_BODY = 'M60 42 C88 42 102 45.5 102 64 L102 82 C102 100 88 106 60 106 C32 106 18 100 18 82 L18 64 C18 45.5 32 42 60 42 Z'

const B_DOT = { k: 'dot' }
const B_FACES = {
  idle: { l: B_DOT, r: B_DOT },
  greeting: { l: { k: 'happy' }, r: { k: 'happy' } },
  happy: { l: { k: 'happy' }, r: { k: 'happy' } },
  working: { l: B_DOT, r: B_DOT, scan: 'slow' },
  searching: { l: B_DOT, r: B_DOT, scan: 'fast' },
  thinking: { l: { k: 'dot', lid: { out: -2.5, in: -2.5 } }, r: { k: 'dot', lid: { out: -2.5, in: -2.5 } }, gaze: [4, -3.5] },
  curious: { l: { k: 'dot', s: 0.85 }, r: { k: 'dot', s: 1.3 } },
  surprised: { l: { k: 'dot', s: 1.3 }, r: { k: 'dot', s: 1.3 } },
  wink: { l: B_DOT, r: { k: 'happy' } },
  laughing: { l: { k: 'gt' }, r: { k: 'lt' } },
  sleepy: { l: { k: 'dot', lid: { out: 0.6, in: 0.6 } }, r: { k: 'dot', lid: { out: 0.6, in: 0.6 } }, gaze: [0, 1.5] },
  sleeping: { l: { k: 'closed' }, r: { k: 'closed' } },
  sad: { l: { k: 'dot', lid: { out: 0.2, in: -4.5 } }, r: { k: 'dot', lid: { out: 0.2, in: -4.5 } }, gaze: [0, 3] },
  dizzy: { l: { k: 'spiral' }, r: { k: 'spiral' } },
  error: { l: { k: 'line' }, r: { k: 'line' } }
}
// humores antigos do painel (Momo) -> humores do Bolinho
const B_ALIAS = { oi: 'greeting', feliz: 'happy', pensando: 'thinking', alerta: 'surprised', dormindo: 'sleeping', triste: 'sad', erro: 'error' }
const B_POKES = ['happy', 'surprised', 'laughing', 'wink', 'happy', 'curious']

let bSeq = 0

function bEye(shape, x, side, u) {
  const y = B_EY
  const line = `stroke="${B_INK}" stroke-width="2.9" stroke-linecap="round" stroke-linejoin="round" fill="none"`
  switch (shape.k) {
    case 'dot': {
      const k = shape.s ?? 1
      const lid = shape.lid
      let clip = ''
      let use = ''
      if (lid) {
        // pálpebra: corta o olho acima de uma linha (o lado "de dentro" do olho esquerdo é a direita)
        const yl = y + (side === 'l' ? lid.out : lid.in)
        const yr = y + (side === 'l' ? lid.in : lid.out)
        const id = `${u}-lid-${side}`
        clip = `<clipPath id="${id}"><path d="M${x - 9} ${yl} L${x + 9} ${yr} L${x + 9} ${y + 12} L${x - 9} ${y + 12} Z"/></clipPath>`
        use = ` clip-path="url(#${id})"`
      }
      return `<g class="m-eye">${clip}<g${use}>
        <ellipse cx="${x}" cy="${y}" rx="${4.4 * k}" ry="${5.1 * k}" fill="${B_INK}"/>
        <ellipse cx="${x + 1.5 * k}" cy="${y - 2.1 * k}" rx="${1.25 * k}" ry="${1.05 * k}" fill="#fff" opacity=".92"/></g></g>`
    }
    case 'happy': return `<path class="m-eye" d="M${x - 5.6} ${y + 2.2} Q${x} ${y - 6} ${x + 5.6} ${y + 2.2}" ${line}/>`
    case 'closed': return `<path class="m-eye" d="M${x - 5.6} ${y - 1} Q${x} ${y + 5} ${x + 5.6} ${y - 1}" ${line}/>`
    case 'line': return `<path class="m-eye" d="M${x - 5} ${y} L${x + 5} ${y}" ${line}/>`
    case 'gt': return `<path class="m-eye" d="M${x - 4} ${y - 4.4} L${x + 3.8} ${y} L${x - 4} ${y + 4.4}" ${line}/>`
    case 'lt': return `<path class="m-eye" d="M${x + 4} ${y - 4.4} L${x - 3.8} ${y} L${x + 4} ${y + 4.4}" ${line}/>`
    case 'spiral': return `<g class="m-eye m-spin"><path d="M${x} ${y} m-0.4 0 a0.8 0.8 0 1 1 1.6 0 a1.9 1.9 0 1 1 -3.8 0 a3 3 0 1 1 6 0 a4.2 4.2 0 1 1 -8.4 0" stroke="${B_INK}" stroke-width="1.7" stroke-linecap="round" fill="none"/></g>`
    default: return ''
  }
}

const bEyes = (face, u) => bEye(face.l, B_LX, 'l', u) + bEye(face.r, B_RX, 'r', u)

/** Gorro azul de lã com pompom (a roupinha que o Bolinho usa no Planejai). */
/** Boné roxo escrito AFILIADO (aba para a frente, costuras e bordado em relevo). */
function bCap(u) {
  const stitch = 'stroke="rgba(255,255,255,.28)" stroke-width=".7" stroke-dasharray="1.6 1.4" fill="none"'
  return `<g class="m-cap">
    <ellipse cx="60" cy="63" rx="36" ry="6" fill="#000" opacity=".22" filter="url(#${u}-soft)" clip-path="url(#${u}-clip)"/>
    <path d="M24.5 55 C23 31 39 17.5 60 17.5 C81 17.5 97 31 95.5 55 C84 51.5 36 51.5 24.5 55 Z" fill="url(#${u}-cap)"/>
    <path d="M24.5 55 C23 31 39 17.5 60 17.5 C81 17.5 97 31 95.5 55 C84 51.5 36 51.5 24.5 55 Z" fill="url(#${u}-capside)"/>
    <path d="M60 18.5 C49 22 41 36 39.5 52.6" stroke="rgba(0,0,0,.22)" stroke-width=".9" fill="none"/>
    <path d="M60 18.5 C71 22 79 36 80.5 52.6" stroke="rgba(0,0,0,.22)" stroke-width=".9" fill="none"/>
    <path d="M60 18.5 C49 22 41 36 39.5 52.6" ${stitch} transform="translate(1.1 0)"/>
    <path d="M60 18.5 C71 22 79 36 80.5 52.6" ${stitch} transform="translate(-1.1 0)"/>
    <path d="M60 18.5 L60 30" stroke="rgba(0,0,0,.18)" stroke-width=".8"/>
    <path d="M40 27 C45 22 52 20 57 20" stroke="rgba(255,255,255,.45)" stroke-width="2.6" fill="none" stroke-linecap="round" filter="url(#${u}-blur1)"/>
    <ellipse cx="60" cy="18.4" rx="4.2" ry="1.9" fill="url(#${u}-capbtn)"/>
    <g font-family="'Arial Black', 'Helvetica Neue', Arial, sans-serif" font-weight="900" font-size="7.6" letter-spacing=".35" text-anchor="middle">
      <text x="60" y="44.3" fill="rgba(0,0,0,.35)">AFILIADO</text>
      <text x="60" y="43.6" fill="url(#${u}-thread)" stroke="rgba(255,255,255,.35)" stroke-width=".18">AFILIADO</text>
    </g>
    <path d="M21 55.5 C33 50.5 87 50.5 99 55.5 C101 58.5 96 64.5 86 66.5 C72 69.2 48 69.2 34 66.5 C24 64.5 19 58.5 21 55.5 Z" fill="url(#${u}-brim)"/>
    <path d="M24 57.2 C36 53.2 84 53.2 96 57.2" stroke="rgba(255,255,255,.22)" stroke-width="1" fill="none"/>
    <path d="M25 59.8 C37 63.8 83 63.8 95 59.8" ${stitch}/>
    <path d="M28 62.4 C40 66.2 80 66.2 92 62.4" ${stitch}/>
    <path d="M34 66.5 C48 69.2 72 69.2 86 66.5" stroke="rgba(0,0,0,.35)" stroke-width="1.1" fill="none" stroke-linecap="round"/>
  </g>`
}

function bBeanie(u) {
  const ribs = [40, 46, 53, 60, 67, 74, 80].map(x =>
    `<path d="M${x + (x - 60) * 0.1} 36 Q${x + (x - 60) * 0.2} 46 ${x + (x - 60) * 0.28} 55" stroke="rgba(255,255,255,.16)" stroke-width="2.2" fill="none" stroke-linecap="round"/>`).join('')
  const cuff = Array.from({ length: 14 }, (_, i) => `<rect x="${25.5 + i * 5.1}" y="54" width="2.6" height="9" rx="1.3" fill="rgba(0,0,0,.14)"/>`).join('')
  const pom = [[60, 22, 7], [55, 25, 5], [65, 25, 5], [60, 27, 5]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="url(#${u}-white)"/>`).join('')
  return `<g transform="translate(0 -6.5)">
    <path d="M28 61 C27 38 42 27 60 27 C78 27 93 38 92 61 Z" fill="url(#${u}-blue)"/>${ribs}
    <path d="M40 34 C46 30 54 29 58 30" stroke="rgba(255,255,255,.5)" stroke-width="2.4" fill="none" stroke-linecap="round"/>
    <rect x="22" y="52" width="76" height="13" rx="6.5" fill="url(#${u}-bluecuff)"/>${cuff}
    <g>${pom}<circle cx="58" cy="19.5" r="2" fill="#fff"/></g></g>`
}

function bDefs(u) {
  return `<defs>
    <radialGradient id="${u}-body" cx="0.6" cy="0.2" r="0.95" fx="0.62" fy="0.18">
      <stop offset="0" stop-color="#ffffff"/><stop offset="0.35" stop-color="#f3f3f5"/><stop offset="0.7" stop-color="#dcdce0"/><stop offset="1" stop-color="#b9b9bf"/></radialGradient>
    <linearGradient id="${u}-shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0.5" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0.12"/></linearGradient>
    <linearGradient id="${u}-side" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#000" stop-opacity="0.08"/><stop offset="0.25" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity="0"/></linearGradient>
    <clipPath id="${u}-clip"><path d="${B_BODY}"/></clipPath>
    <radialGradient id="${u}-white" cx="0.38" cy="0.3" r="0.8"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#d9d8e0"/></radialGradient>
    <linearGradient id="${u}-blue" x1="0" y1="0" x2="0.4" y2="1"><stop offset="0" stop-color="#79a5fb"/><stop offset="1" stop-color="#3557c9"/></linearGradient>
    <linearGradient id="${u}-bluecuff" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4b6fdc"/><stop offset="1" stop-color="#2c47a6"/></linearGradient>
    <linearGradient id="${u}-cap" x1="0.2" y1="0" x2="0.6" y2="1"><stop offset="0" stop-color="#9a5cff"/><stop offset="0.55" stop-color="#6510e0"/><stop offset="1" stop-color="#4a0aa8"/></linearGradient>
    <linearGradient id="${u}-capside" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#000" stop-opacity=".28"/><stop offset="0.22" stop-color="#000" stop-opacity="0"/><stop offset="0.72" stop-color="#000" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".3"/></linearGradient>
    <linearGradient id="${u}-brim" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#7b33f0"/><stop offset="0.6" stop-color="#5a0fcc"/><stop offset="1" stop-color="#3c0890"/></linearGradient>
    <radialGradient id="${u}-capbtn" cx="0.4" cy="0.3" r="0.8"><stop offset="0" stop-color="#a874ff"/><stop offset="1" stop-color="#4a0aa8"/></radialGradient>
    <linearGradient id="${u}-thread" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff"/><stop offset="1" stop-color="#dcd6ea"/></linearGradient>
    <filter id="${u}-blur1" x="-20%" y="-50%" width="140%" height="200%"><feGaussianBlur stdDeviation=".9"/></filter>
    <filter id="${u}-shadow" x="-50%" y="-200%" width="200%" height="500%"><feGaussianBlur stdDeviation="3.2"/></filter>
    <filter id="${u}-contact" x="-50%" y="-300%" width="200%" height="700%"><feGaussianBlur stdDeviation="1.6"/></filter>
    <filter id="${u}-soft" x="-30%" y="-60%" width="160%" height="220%"><feGaussianBlur stdDeviation="4"/></filter>
  </defs>`
}

const bWearsHat = () => document.documentElement.dataset.bolinhoHat !== 'off'

/**
 * O Bolinho em SVG (texto). mood: humor (aceita os nomes antigos: oi, feliz, pensando, alerta, dormindo).
 * opts.crop: caixa justa no corpo (para a barra e ícones); opts.still: sem vida (miniaturas).
 */
function bolinho(mood = 'idle', size = 64, opts = {}) {
  const m = B_FACES[B_ALIAS[mood] || mood] ? (B_ALIAS[mood] || mood) : 'idle'
  const face = B_FACES[m]
  const u = `bo${++bSeq}`
  const hat = opts.hat ?? bWearsHat()
  // recorte justo no corpo; com o boné, a caixa cresce para cima na mesma proporção
  const top = hat ? 10 : 34
  const ch = 114 - top
  const cw = (ch * 104) / 80
  const box = opts.crop ? `${(60 - cw / 2).toFixed(1)} ${top} ${cw.toFixed(1)} ${ch}` : '0 0 120 120'
  const h = opts.crop ? Math.round((size * 80) / 104) : size
  const gaze = face.gaze ? ` style="transform:translate(${face.gaze[0]}px,${face.gaze[1]}px)"` : ''
  const cls = ['mascote', opts.still && 'm-still', size < 48 && 'm-small', face.scan && `m-scan-${face.scan}`, opts.className].filter(Boolean).join(' ')
  return `<svg class="${cls}" data-mood="${m}" data-u="${u}" width="${size}" height="${h}" style="width:${size}px;height:${h}px" viewBox="${box}" role="img" aria-label="${BOLINHO}">
    ${bDefs(u)}
    <g class="m-shadows">
      <ellipse class="m-shadow" cx="60" cy="108.5" rx="40" ry="4" fill="#000" opacity=".22" filter="url(#${u}-shadow)"/>
      <ellipse class="m-shadow" cx="60" cy="106.4" rx="30" ry="2.4" fill="#000" opacity=".42" filter="url(#${u}-contact)"/>
    </g>
    <g class="m-lean"><g class="m-act"><g class="m-life">
      ${opts.still ? '' : `<g class="m-hands">
        <ellipse class="m-hand m-hand-l" cx="22" cy="90" rx="8.5" ry="7" fill="url(#${u}-body)" stroke="#000" stroke-opacity=".08" stroke-width=".8"/>
        <ellipse class="m-hand m-hand-r" cx="98" cy="90" rx="8.5" ry="7" fill="url(#${u}-body)" stroke="#000" stroke-opacity=".08" stroke-width=".8"/></g>`}
      <g class="m-squish">
        <path d="${B_BODY}" fill="url(#${u}-body)"/>
        <path d="${B_BODY}" fill="url(#${u}-shade)"/>
        <path d="${B_BODY}" fill="url(#${u}-side)"/>
        <g clip-path="url(#${u}-clip)">
          <ellipse cx="70" cy="52" rx="24" ry="9" fill="#fff" opacity=".75" filter="url(#${u}-soft)"/>
          <ellipse cx="58" cy="106" rx="32" ry="4.5" fill="#fff" opacity=".45" filter="url(#${u}-soft)"/>
        </g>
        <path d="${B_BODY}" fill="none" stroke="#000" stroke-opacity=".07" stroke-width=".8"/>
        <g class="m-look"${gaze}><g class="m-eyes${face.scan ? ' m-scanning' : ''}"><g class="m-blink">${bEyes(face, u)}</g></g></g>
        ${hat ? bCap(u) : ''}
      </g>
    </g></g></g>
  </svg>`
}

/** Nome antigo (Momo): o resto do painel continua chamando momo(humor, tamanho). */
const momo = (mood, size) => bolinho(mood, size)

// ---------------- vida: uma só para todos os Bolinhos da tela ----------------

const B_RANGE_X = 6.5
const B_RANGE_Y = 4.5
const bCalm = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
const B_GESTURES = {
  hop: [[
    { transform: 'translateY(0) scale(1, 1)', offset: 0, easing: 'ease-out' },
    { transform: 'translateY(0) scale(1.06, 0.92)', offset: 0.16, easing: 'cubic-bezier(.2,.7,.3,1)' },
    { transform: 'translateY(-14px) scale(0.96, 1.06)', offset: 0.45, easing: 'cubic-bezier(.5,0,.8,.4)' },
    { transform: 'translateY(0) scale(1.07, 0.92)', offset: 0.72, easing: 'ease-out' },
    { transform: 'translateY(0) scale(0.99, 1.02)', offset: 0.86 },
    { transform: 'translateY(0) scale(1, 1)', offset: 1 }
  ], 620],
  sway: [[
    { transform: 'rotate(0deg)', easing: 'ease-in-out' }, { transform: 'rotate(-5deg)', easing: 'ease-in-out' },
    { transform: 'rotate(4deg)', easing: 'ease-in-out' }, { transform: 'rotate(-2deg)', easing: 'ease-in-out' }, { transform: 'rotate(0deg)' }
  ], 1300],
  lookAround: [[
    { transform: 'translateX(0) rotate(0deg)', easing: 'ease-in-out' },
    { transform: 'translateX(-2px) rotate(-3deg)', offset: 0.25, easing: 'ease-in-out' },
    { transform: 'translateX(-2px) rotate(-3deg)', offset: 0.42, easing: 'ease-in-out' },
    { transform: 'translateX(2px) rotate(3deg)', offset: 0.65, easing: 'ease-in-out' },
    { transform: 'translateX(2px) rotate(3deg)', offset: 0.82, easing: 'ease-in-out' },
    { transform: 'translateX(0) rotate(0deg)', offset: 1 }
  ], 1800],
  startle: [[
    { transform: 'translateY(0) scale(1, 1)', easing: 'ease-out' },
    { transform: 'translateY(-7px) scale(0.95, 1.07)', offset: 0.3, easing: 'ease-in' },
    { transform: 'translateY(0) scale(1.04, 0.96)', offset: 0.65, easing: 'ease-out' },
    { transform: 'translateY(0) scale(1, 1)', offset: 1 }
  ], 480],
  shake: [[
    { transform: 'translateX(0)' }, { transform: 'translateX(-3px)' }, { transform: 'translateX(3px)' },
    { transform: 'translateX(-2px)' }, { transform: 'translateX(1px)' }, { transform: 'translateX(0)' }
  ], 380]
}

const bAlive = () => [...document.querySelectorAll('svg.mascote:not(.m-still)')].filter(s => s.isConnected && s.getBoundingClientRect().width)

function bPlay(svg, kind) {
  if (bCalm()) return
  const g = svg.querySelector('.m-act')
  const [frames, ms] = B_GESTURES[kind]
  g?.animate(frames, { duration: ms, easing: 'linear' })
}

function bWave(svg) {
  const h = svg.querySelector('.m-hands')
  if (!h || bCalm()) return
  h.classList.remove('m-waving')
  void h.getBoundingClientRect()
  h.classList.add('m-waving')
}

function bSetFace(svg, mood) {
  const face = B_FACES[mood] || B_FACES.idle
  const blink = svg.querySelector('.m-blink')
  if (!blink) return
  blink.innerHTML = bEyes(face, svg.dataset.u)
  svg.querySelector('.m-eyes')?.classList.toggle('m-scanning', !!face.scan)
  svg.classList.remove('m-scan-slow', 'm-scan-fast')
  if (face.scan) svg.classList.add(`m-scan-${face.scan}`)
  const look = svg.querySelector('.m-look')
  if (look) look.style.transform = face.gaze ? `translate(${face.gaze[0]}px,${face.gaze[1]}px)` : ''
}

/** Quando um Bolinho aparece: o humor pede um gesto (oi acena e pula, feliz pula, surpreso leva um susto). */
function bGreet(svg) {
  if (svg.dataset.greeted) return
  svg.dataset.greeted = '1'
  const m = svg.dataset.mood
  if (m === 'greeting') { bPlay(svg, 'hop'); setTimeout(() => bWave(svg), 250) } else if (m === 'happy' || m === 'laughing') bPlay(svg, 'hop')
  else if (m === 'surprised') bPlay(svg, 'startle')
  else if (m === 'error') bPlay(svg, 'shake')
  else if (m === 'searching' || m === 'curious') bPlay(svg, 'lookAround')
}

;(function bolinhoLife() {
  let lastMove = 0
  let raf = 0
  // olhar: segue o ponteiro; o corpo inclina de leve para o lado dele, como quem presta atenção
  window.addEventListener('pointermove', e => {
    lastMove = Date.now()
    cancelAnimationFrame(raf)
    raf = requestAnimationFrame(() => {
      for (const svg of bAlive()) {
        const face = B_FACES[svg.dataset.mood] || B_FACES.idle
        if (face.gaze || face.scan) continue
        const r = svg.getBoundingClientRect()
        const dx = e.clientX - (r.left + r.width / 2)
        const dy = e.clientY - (r.top + r.height * 0.62)
        const d = Math.hypot(dx, dy) || 1
        const k = Math.min(1, d / (r.width * 1.6))
        const look = svg.querySelector('.m-look')
        if (look) look.style.transform = `translate(${((dx / d) * B_RANGE_X * k).toFixed(2)}px,${((dy / d) * B_RANGE_Y * k).toFixed(2)}px)`
        const lean = svg.querySelector('.m-lean')
        if (lean) lean.style.transform = `rotate(${((dx / d) * k * 4).toFixed(2)}deg)`
      }
    })
  }, { passive: true })

  // parado, os olhos passeiam sozinhos (pulinhos rápidos como olhos de verdade)
  setInterval(() => {
    if (document.hidden || Date.now() - lastMove < 2500) return
    for (const svg of bAlive()) {
      const face = B_FACES[svg.dataset.mood] || B_FACES.idle
      if (face.gaze || face.scan || Math.random() < 0.5) continue
      const look = svg.querySelector('.m-look')
      const lean = svg.querySelector('.m-lean')
      if (lean) lean.style.transform = ''
      if (!look) continue
      look.style.transform = Math.random() < 0.3 ? '' : `translate(${((Math.random() * 2 - 1) * B_RANGE_X).toFixed(2)}px,${((Math.random() * 2 - 1) * B_RANGE_Y * 0.8).toFixed(2)}px)`
    }
  }, 1300)

  // piscar: intervalo aleatório para cada um, às vezes duas vezes seguidas
  const blink = (svg, twice) => {
    const g = svg.querySelector('.m-blink')
    if (!g) return
    g.classList.add('m-blinking')
    setTimeout(() => {
      g.classList.remove('m-blinking')
      if (twice) setTimeout(() => blink(svg, false), 140)
    }, 130)
  }
  setInterval(() => {
    if (document.hidden) return
    const now = Date.now()
    for (const svg of bAlive()) {
      bGreet(svg)
      if (svg.dataset.mood === 'sleeping') continue
      const next = Number(svg.dataset.nextBlink || 0)
      if (!next) { svg.dataset.nextBlink = now + 1200 + Math.random() * 2000; continue }
      if (now < next) continue
      blink(svg, Math.random() < 0.25)
      svg.dataset.nextBlink = now + 2200 + Math.random() * 3800
    }
  }, 200)

  // de vez em quando ele faz alguma coisa sozinho (pulinho, balança, olha em volta, acena)
  const idle = () => {
    if (!document.hidden && !bCalm()) {
      const list = bAlive().filter(s => ['idle', 'happy', 'greeting'].includes(s.dataset.mood))
      const svg = list[Math.floor(Math.random() * list.length)]
      if (svg) {
        const r = Math.random()
        if (r < 0.35) bPlay(svg, 'hop')
        else if (r < 0.6) bPlay(svg, 'sway')
        else if (r < 0.85) bPlay(svg, 'lookAround')
        else bWave(svg)
      }
    }
    setTimeout(idle, 9000 + Math.random() * 12000)
  }
  setTimeout(idle, 5000 + Math.random() * 8000)

  // toque: amassa como uma bolinha de silicone e reage; cinco toques seguidos deixam ele tonto
  const pokes = new WeakMap()
  document.addEventListener('pointerdown', e => {
    const svg = e.target.closest?.('svg.mascote:not(.m-still)')
    if (!svg) return
    const now = Date.now()
    const list = (pokes.get(svg) || []).filter(t => now - t < 2000)
    list.push(now)
    pokes.set(svg, list)
    const sq = svg.querySelector('.m-squish')
    if (sq) {
      const n = Number(sq.dataset.n || 0) + 1
      sq.dataset.n = n
      sq.classList.remove('m-squish-0', 'm-squish-1')
      sq.classList.add(`m-squish-${n % 2}`)
    }
    const mood = list.length >= 5 ? 'dizzy' : B_POKES[Math.floor(Math.random() * B_POKES.length)]
    bSetFace(svg, mood)
    if (mood === 'happy' || mood === 'laughing') bPlay(svg, 'hop')
    else if (mood === 'surprised') bPlay(svg, 'startle')
    clearTimeout(svg._pokeT)
    svg._pokeT = setTimeout(() => bSetFace(svg, svg.dataset.mood), mood === 'dizzy' ? 2200 : 1100)
  })
})()
