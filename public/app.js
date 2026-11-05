// Painel Ballys v2: JS puro, sem build. Mesmas abas da Evolution (Dashboard, Configurações, Eventos, Integrações),
// cada campo com a explicação do que faz. A chave e as preferências ficam só no navegador (localStorage).
const $ = (sel, root = document) => root.querySelector(sel)
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)]
const KEY = 'ballys.apikey'
const PREFS_KEY = 'ballys.prefs'

// o que cada status significa, em palavras simples
const STATUS = {
  open: { label: 'Conectado', desc: 'Número ligado e funcionando: recebe e envia mensagens.' },
  qr: { label: 'Aguardando QR', desc: 'Esperando você ler o QR code (ou digitar o código) no celular.' },
  connecting: { label: 'Conectando', desc: 'Abrindo a conexão com o WhatsApp. Leva alguns segundos.' },
  close: { label: 'Desconectado', desc: 'Pausado ou caiu. As credenciais continuam salvas: é só conectar de novo, sem QR.' },
  logged_out: { label: 'Deslogado', desc: 'O aparelho foi removido do WhatsApp. Para voltar, é preciso ler um QR novo.' }
}

const ACCENTS = ['#128c7e', '#25d366', '#2563eb', '#7c3aed', '#db2777', '#ea580c', '#64748b']
const DEFAULT_PREFS = { theme: 'auto', accent: ACCENTS[0], density: 'comfortable', hints: true, poll: 5, brand: 'Ballys' }

let prefs = { ...DEFAULT_PREFS }
try { prefs = { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') } } catch {}
let apiKey = ''
try { apiKey = localStorage.getItem(KEY) || '' } catch {}
let instances = []
let info = null
let pollTimer = null
let paneTimer = null
let modalTimer = null
let route = { view: 'instances' }
const listFilter = { q: '', status: 'all' }
const revealed = new Set() // tokens que o usuário pediu para ver

async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    ...opts,
    headers: { 'content-type': 'application/json', apikey: apiKey, ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined
  })
  if (res.status === 401) {
    logoutPanel()
    throw new Error('chave inválida')
  }
  if (res.status === 204) return null
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `erro ${res.status}`)
  return data
}

function toast(msg) {
  const t = $('#toast')
  t.textContent = msg
  t.hidden = false
  clearTimeout(t._timer)
  t._timer = setTimeout(() => (t.hidden = true), 3500)
}

// ícones de linha (24x24, traço herdado do CSS)
const ICON = {
  zap: 'M13 2 4 14h7l-1 8 9-12h-7z',
  qr: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h2v2h-2zM18 18h2v2h-2zM14 18h2M18 14h2',
  send: 'M22 2 11 13M22 2l-7 20-4-9-9-4z',
  chat: 'M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z',
  link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.5 1.5M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.5-1.5',
  restart: 'M21 12a9 9 0 1 1-2.6-6.4L21 8M21 3v5h-5',
  pause: 'M9 5v14M15 5v14',
  logout: 'M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4M16 17l5-5-5-5M21 12H9',
  trash: 'M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14',
  chevron: 'm9 6 6 6-6 6',
  back: 'm15 18-6-6 6-6',
  alert: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  home: 'M3 11 12 4l9 7M5 10v10h5v-6h4v6h5V10',
  sliders: 'M4 7h10M18 7h2M4 17h4M12 17h8M16 5v4M10 15v4',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.5 2.6 3.8 5.6 3.8 9s-1.3 6.4-3.8 9c-2.5-2.6-3.8-5.6-3.8-9S9.5 5.6 12 3z',
  plug: 'M9 2v5M15 2v5M6 7h12v4a6 6 0 0 1-12 0zM12 17v5',
  layers: 'm12 3 9 5-9 5-9-5zM3 13l9 5 9-5',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  eye: 'M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  eyeOff: 'M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6C3.8 8.4 2 12 2 12s3.6 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  key: 'M15 7a4 4 0 1 1-3.9 5H8v3H5v-3H3V9h8.1A4 4 0 0 1 15 7z',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  plus: 'M12 5v14M5 12h14',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16zM21 21l-4.3-4.3',
  bot: 'M12 8V4M8 4h8M5 8h14v11H5zM9 13h.01M15 13h.01M9 16h6',
  flow: 'M6 3v6M6 15v6M18 9v6M6 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM9 12h6',
  spark: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6',
  cube: 'm12 3 8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12 4 7.5',
  code: 'm16 18 6-6-6-6M8 6l-6 6 6 6',
  headset: 'M3 14v-2a9 9 0 0 1 18 0v2M21 14v3a2 2 0 0 1-2 2h-1v-6h3zM3 14v3a2 2 0 0 0 2 2h1v-6H3z',
  check: 'M20 6 9 17l-5-5',
  play: 'M7 4v16l13-8z',
  story: 'M12 3a9 9 0 0 1 7.8 4.5M20.6 9.6a9 9 0 0 1-.7 6.9M17.8 19.2A9 9 0 0 1 12 21M9.2 20.6a9 9 0 0 1-5.6-5.2M3.2 10.2A9 9 0 0 1 8.6 3.7M12 8v8M8 12h8',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  image: 'M4 5h16v14H4zM4 15l4-4 5 5 3-3 4 4M15.5 9.5h.01'
}
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[name] || ICON.chevron}"/></svg>`

/**
 * Momo, o mascote do Ballys: um mochi (bolinho de arroz) fofinho com um brotinho na cabeça, que explica as coisas
 * e avisa o que precisa de atenção. Humores: oi, feliz, pensando, alerta, dormindo.
 * O corpo usa --momo-body (claro, puxado para a cor de destaque) e o brotinho, a cor de destaque.
 */
function momo(mood = 'oi', size = 40) {
  const ink = 'fill="#2d2a32"'
  const line = 'stroke="#2d2a32" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" fill="none"'
  const glint = (x, y) => `<circle cx="${x}" cy="${y}" r=".9" fill="#fff"/>`
  const eyes = {
    feliz: `<path d="M21.5 37.5q3-3.6 6 0M36.5 37.5q3-3.6 6 0" ${line}/>`,
    dormindo: `<path d="M21.5 37q3 2.4 6 0M36.5 37q3 2.4 6 0" ${line}/>`,
    pensando: `<g class="momo-eyes"><circle cx="25.5" cy="34.6" r="2.5" ${ink}/><circle cx="40.5" cy="34.6" r="2.5" ${ink}/>${glint(26.3, 33.8)}${glint(41.3, 33.8)}</g>`,
    alerta: `<g class="momo-eyes"><circle cx="24.5" cy="36" r="3.1" ${ink}/><circle cx="39.5" cy="36" r="3.1" ${ink}/>${glint(25.5, 35)}${glint(40.5, 35)}</g>`
  }[mood] || `<g class="momo-eyes"><circle cx="24.5" cy="36.4" r="2.6" ${ink}/><circle cx="39.5" cy="36.4" r="2.6" ${ink}/>${glint(25.4, 35.5)}${glint(40.4, 35.5)}</g>`
  const mouth = {
    feliz: `<path d="M28.2 41.6q3.8 4.6 7.6 0z" fill="#2d2a32"/><path d="M30 43.4q2 1.3 4 0" stroke="#ff8fa3" stroke-width="1.4" stroke-linecap="round" fill="none"/>`,
    alerta: `<ellipse cx="32" cy="43" rx="2" ry="2.4" ${ink}/>`,
    pensando: `<path d="M29.5 42.4h5" ${line}/>`,
    dormindo: `<path d="M30.4 42.2q1.6 1.2 3.2 0" ${line}/>`
  }[mood] || `<path d="M28.6 41.2q1.7 1.9 3.4 0q1.7 1.9 3.4 0" ${line}/>`
  const extra = {
    pensando: '<circle cx="53" cy="16" r="2.2" fill="var(--accent)" opacity=".5"/><circle cx="58" cy="10" r="1.5" fill="var(--accent)" opacity=".32"/>',
    alerta: '<path d="M50.5 22.5c0 2-1.3 3.2-2.7 3.2s-2.7-1.2-2.7-3.2 2.7-5.3 2.7-5.3 2.7 3.3 2.7 5.3z" fill="#7cc4f2" opacity=".9"/>',
    feliz: '<path d="M52 18l1 2.4 2.4 1-2.4 1-1 2.4-1-2.4-2.4-1 2.4-1z" fill="#ffc94d"/>',
    dormindo: '<text x="47" y="20" font-size="8" font-weight="700" fill="var(--accent)" opacity=".7" font-family="system-ui">z</text>'
  }[mood] || ''
  return `<svg class="momo momo-${mood}" viewBox="0 0 64 64" style="width:${size}px;height:${size}px" aria-hidden="true">
    <ellipse class="momo-shadow" cx="32" cy="57.5" rx="19" ry="2.6" fill="#000" opacity=".1"/>
    <g class="momo-body">
      <path class="momo-sprout" d="M32 17.5c-.4-3.8 1.6-7.2 6.4-8.4-.2 4.6-2.6 7.6-6.4 8.4zM32 17.5c-.6-3-2.8-5-6-5.2.4 3.2 2.6 5 6 5.2z" fill="var(--accent)"/>
      <path d="M32 16.5c13.6 0 23 10.2 23 23.2 0 11-9.6 16.8-23 16.8S9 50.7 9 39.7C9 26.7 18.4 16.5 32 16.5z" fill="var(--momo-body)" stroke="var(--momo-line)" stroke-width="1.2"/>
      <ellipse cx="21" cy="26.5" rx="4.6" ry="2.4" transform="rotate(-28 21 26.5)" fill="#fff" opacity=".75"/>
      <ellipse cx="18.5" cy="42" rx="3.6" ry="2.3" fill="#ff8fa3" opacity=".55"/><ellipse cx="45.5" cy="42" rx="3.6" ry="2.3" fill="#ff8fa3" opacity=".55"/>
      ${eyes}${mouth}
    </g>${extra}</svg>`
}
const momoBox = (mood, html) => `<div class="momo-say">${momo(mood, 40)}<p>${html}</p></div>`

// o que o Momo diz no topo da lista, conforme o estado das instâncias
function momoSays() {
  const by = st => instances.filter(i => st.includes(i.status))
  const down = by(['close', 'logged_out'])
  const waiting = by(['qr', 'connecting'])
  const names = list => list.slice(0, 2).map(i => `<b>${esc(i.name)}</b>`).join(' e ') + (list.length > 2 ? ` e mais ${list.length - 2}` : '')
  if (!instances.length) return null
  if (down.some(i => i.status === 'logged_out')) {
    const lo = down.filter(i => i.status === 'logged_out')
    return ['alerta', `${names(lo)} ${lo.length > 1 ? 'foram removidas' : 'foi removida'} do WhatsApp no celular. Abra e leia um QR novo.`]
  }
  if (down.length) return ['alerta', `${names(down)} ${down.length > 1 ? 'estão' : 'está'} fora do ar. Abra e use <b>Conectar</b>: a sessão continua salva, não precisa de QR.`]
  if (waiting.length) return ['pensando', `${names(waiting)} ${waiting.length > 1 ? 'estão' : 'está'} esperando o QR. Abra o WhatsApp no celular › Aparelhos conectados e aponte para a tela.`]
  return ['feliz', instances.length === 1
    ? 'Tudo certo: o número está conectado e recebendo mensagens.'
    : `Tudo certo: os ${instances.length} números estão conectados e recebendo mensagens.`]
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const hint = text => `<p class="hint">${text}</p>`
const enc = encodeURIComponent
const isGlobal = () => info?.auth !== 'instance'
const fmtNum = n => Number(n || 0).toLocaleString('pt-BR')
const mask = t => (t ? `${t.slice(0, 4)}${'•'.repeat(12)}${t.slice(-4)}` : '')
const initials = s => esc(String(s || '?').replace(/[^\p{L}\p{N} ]/gu, '').trim().split(/\s+/).map(w => w[0]).join('').slice(0, 2) || '?')

async function copy(text, what = 'Copiado') {
  try {
    await navigator.clipboard.writeText(text)
    toast(what)
  } catch {
    prompt('Copie:', text)
  }
}

function fmtTime(d) {
  if (!d) return ''
  const date = new Date(d)
  const today = new Date()
  return date.toDateString() === today.toDateString()
    ? date.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
    : date.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
}

// --- preferências (Ajustes) ---

function applyPrefs() {
  const d = document.documentElement
  if (prefs.theme === 'auto') delete d.dataset.theme
  else d.dataset.theme = prefs.theme
  d.style.setProperty('--accent', prefs.accent)
  d.dataset.density = prefs.density
  if (prefs.hints) delete d.dataset.hints
  else d.dataset.hints = 'off'
  document.querySelector('meta[name="theme-color"]').content = prefs.accent
  $('#brand-name').textContent = prefs.brand || 'Ballys'
  document.title = `${prefs.brand || 'Ballys'} · Conexões WhatsApp`
}

function savePrefs(patch) {
  prefs = { ...prefs, ...patch }
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)) } catch {}
  applyPrefs()
  if ('poll' in patch) startPolling()
}

// --- login e navegação (rotas no #: #/, #/i/<nome>/<aba>, #/guia, #/ajustes) ---

function showLogin() {
  $('#login-momo').innerHTML = momo('oi', 84)
  $('#login').hidden = false
  $('#tabs').hidden = true
  $('#view').innerHTML = ''
  clearInterval(pollTimer)
  clearInterval(paneTimer)
}

async function showPanel() {
  $('#login').hidden = true
  $('#tabs').hidden = false
  info = await api('/info')
  await refreshInstances()
  // atalhos antigos do app instalado (?aba=guide, ?acao=nova)
  const params = new URLSearchParams(location.search)
  if (params.get('aba') === 'guide') location.hash = '#/guia'
  render()
  if (params.get('acao') === 'nova' && isGlobal()) openCreate()
  if (location.search) history.replaceState(null, '', `/${location.hash}`)
  startPolling()
}

function startPolling() {
  clearInterval(pollTimer)
  if (prefs.poll > 0 && apiKey) pollTimer = setInterval(() => document.hidden || tick().catch(() => {}), prefs.poll * 1000)
}

// atualização periódica: só mexe no que é status (nunca em formulários que você está editando)
async function tick() {
  await refreshInstances()
  if (route.view === 'instances') updateList()
  if (route.view === 'instance') {
    const inst = instances.find(i => i.name === route.name)
    if (inst) updateSideHead(inst)
    if (inst && route.tab === 'dashboard') updateDashboard(inst)
  }
}

function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean).map(p => {
    try { return decodeURIComponent(p) } catch { return p }
  })
  if (parts[0] === 'guia') return { view: 'guide' }
  if (parts[0] === 'ajustes') return { view: 'settings' }
  if (parts[0] === 'i' && parts[1]) return { view: 'instance', name: parts[1], tab: parts[2] || 'dashboard', sub: parts[3] || null }
  return { view: 'instances' }
}

const href = (name, tab, sub) => `#/i/${enc(name)}${tab ? `/${tab}` : ''}${sub ? `/${enc(sub)}` : ''}`

async function render() {
  if (!apiKey) return
  const prev = route
  route = parseRoute()
  clearInterval(paneTimer)
  clearInterval(modalTimer)
  const navView = route.view === 'instance' ? 'instances' : route.view
  for (const t of $$('.tab')) {
    const on = t.dataset.view === navView
    t.classList.toggle('active', on)
    if (on) t.setAttribute('aria-current', 'page')
    else t.removeAttribute('aria-current')
  }
  try {
    if (route.view === 'guide') renderGuide()
    else if (route.view === 'settings') renderSettings()
    else if (route.view === 'instance') await renderInstance(prev)
    else renderInstances()
  } catch (err) {
    toast(err.message)
  }
}
window.addEventListener('hashchange', render)

function logoutPanel() {
  apiKey = ''
  info = null
  try { localStorage.removeItem(KEY) } catch {}
  $('#modal').open && $('#modal').close()
  showLogin()
}

$('#login-form').addEventListener('submit', async e => {
  e.preventDefault()
  apiKey = $('#login-key').value.trim()
  try {
    await api('/instances')
    try { localStorage.setItem(KEY, apiKey) } catch {}
    $('#login-error').hidden = true
    $('#login-key').value = ''
    await showPanel()
  } catch (err) {
    $('#login-error').textContent = err.message
    $('#login-error').hidden = false
  }
})

// --- lista de instâncias ---

async function refreshInstances() {
  instances = await api('/instances')
}

function renderInstances() {
  $('#view').innerHTML = `
    <section class="view">
      <div class="view-head">
        <div><h1>Instâncias</h1><p id="summary" class="muted"></p></div>
        ${isGlobal() ? `<button id="btn-new">${icon('plus')}Instância</button>` : ''}
      </div>
      <div id="momo-say"></div>
      <div class="toolbar">
        <label class="search">${icon('search')}<input id="q" type="search" placeholder="Pesquisar nome ou número" value="${esc(listFilter.q)}" aria-label="Pesquisar"></label>
        <select id="st-filter" aria-label="Status">
          <option value="all">Todos os status</option>
          ${Object.entries(STATUS).map(([k, s]) => `<option value="${k}" ${listFilter.status === k ? 'selected' : ''}>${s.label}</option>`).join('')}
        </select>
      </div>
      <div id="grid" class="grid"></div>
      <div id="empty" class="empty" hidden></div>
    </section>`
  $('#q').addEventListener('input', e => { listFilter.q = e.target.value; updateList() })
  $('#st-filter').addEventListener('change', e => { listFilter.status = e.target.value; updateList() })
  $('#btn-new')?.addEventListener('click', openCreate)
  $('#grid').addEventListener('click', onCardClick)
  updateList()
}

function updateList() {
  const grid = $('#grid')
  if (!grid) return
  const q = listFilter.q.trim().toLowerCase()
  const list = instances.filter(i =>
    (listFilter.status === 'all' || i.status === listFilter.status) &&
    (!q || [i.name, i.phone, i.profileName].some(v => String(v || '').toLowerCase().includes(q))))
  const open = instances.filter(i => i.status === 'open').length
  $('#summary').textContent = instances.length ? `${open} de ${instances.length} conectada${instances.length > 1 ? 's' : ''}` : 'Nenhuma instância'
  const say = momoSays()
  $('#momo-say').innerHTML = say ? momoBox(say[0], say[1]) : ''
  grid.innerHTML = list.map(card).join('')
  const empty = $('#empty')
  empty.hidden = list.length > 0
  if (!instances.length) {
    empty.innerHTML = `${momo('pensando', 72)}<p><strong>Vamos ligar o primeiro número?</strong></p>
      <p class="muted">Crie uma instância, leia o QR code com o celular e eu cuido do resto: mensagens, webhooks, bots e reconexão.</p>
      ${isGlobal() ? '<button id="btn-new-empty">Criar instância</button>' : ''}`
    $('#btn-new-empty')?.addEventListener('click', openCreate)
  } else empty.innerHTML = '<p class="muted">Nenhuma instância com esse filtro.</p>'
}

function avatar(i, cls = '') {
  const pic = i.profilePicUrl ? `<img src="${esc(i.profilePicUrl)}" alt="" referrerpolicy="no-referrer" loading="lazy" onerror="this.remove()">` : ''
  return `<span class="avatar ${cls}"><span>${initials(i.profileName || i.name)}</span>${pic}<span class="dot st-${esc(i.status)}"></span></span>`
}

function tokenRow(i) {
  if (!i.token) return ''
  const shown = revealed.has(i.name)
  return `<div class="token-row" data-name="${esc(i.name)}">
    <code class="tok">${esc(shown ? i.token : mask(i.token))}</code>
    <button class="icon-btn" data-act="eye" title="${shown ? 'Esconder' : 'Mostrar'} token" aria-label="Mostrar token">${icon(shown ? 'eyeOff' : 'eye')}</button>
    <button class="icon-btn" data-act="copy" title="Copiar token" aria-label="Copiar token">${icon('copy')}</button>
  </div>`
}

function card(i) {
  const st = STATUS[i.status] || { label: i.status }
  const err = i.lastError && i.status !== 'open'
  const sub = i.phone ? `+${i.phone}` : st.desc
  const primary = i.status === 'open' ? '' : i.status === 'qr' || i.status === 'connecting'
    ? `<a class="btn small" href="${href(i.name)}">${icon('qr')}Ver QR</a>`
    : `<button class="small" data-act="connect">${icon('zap')}Conectar</button>`
  return `
  <article class="icard" data-name="${esc(i.name)}">
    <header>
      <a class="icard-name" href="${href(i.name)}">${esc(i.name)}</a>
      <a class="icon-btn" href="${href(i.name, 'comportamento')}" title="Configurações" aria-label="Configurações de ${esc(i.name)}">${icon('gear')}</a>
    </header>
    ${tokenRow(i)}
    <a class="icard-profile" href="${href(i.name)}">
      ${avatar(i)}
      <span class="who"><b>${esc(i.profileName || (i.phone ? 'Sem nome' : 'Não pareado'))}</b><small class="${err ? 'warn' : ''}">${err ? `${icon('alert')}${esc(i.lastError)}` : esc(sub)}</small></span>
    </a>
    <footer>
      <span class="pill" title="Contatos">${icon('users')}${fmtNum(i.counts?.contacts)}</span>
      <span class="pill" title="Conversas">${icon('chat')}${fmtNum(i.counts?.chats)}</span>
      <span class="status st-${esc(i.status)}">${esc(st.label)}</span>
      <span class="grow"></span>
      ${primary}
      ${isGlobal() ? `<button class="small danger" data-act="delete" title="Excluir">${icon('trash')}<span class="hide-sm">Excluir</span></button>` : ''}
    </footer>
  </article>`
}

async function onCardClick(e) {
  const b = e.target.closest('button[data-act]')
  if (!b) return
  const name = b.closest('[data-name]').dataset.name
  const i = instances.find(x => x.name === name)
  const act = b.dataset.act
  if (act === 'eye') {
    revealed.has(name) ? revealed.delete(name) : revealed.add(name)
    return updateList()
  }
  if (act === 'copy') return copy(i.token, 'Token copiado')
  b.disabled = true
  try {
    if (act === 'connect') {
      await api(`/instances/${enc(name)}/connect`, { method: 'POST' })
      location.hash = href(name)
    } else if (act === 'delete') await deleteInstance(name)
  } catch (err) {
    toast(err.message)
  } finally {
    b.disabled = false
  }
}

async function deleteInstance(name) {
  if (!confirm(`Excluir "${name}"? Isso desloga o número e apaga a instância, mensagens, contatos e bots. Não tem volta.`)) return false
  await api(`/instances/${enc(name)}`, { method: 'DELETE' })
  toast('Instância excluída')
  await refreshInstances()
  if (route.view === 'instance') location.hash = '#/'
  else updateList()
  return true
}

// --- modais ---

function openModal(title, html, onClose) {
  clearInterval(modalTimer)
  $('#modal-title').textContent = title
  $('#modal-body').innerHTML = html
  const dlg = $('#modal')
  dlg.onclose = () => {
    clearInterval(modalTimer)
    onClose?.()
  }
  if (!dlg.open) dlg.showModal()
  dlg.scrollTop = 0
}
const closeModal = () => $('#modal').open && $('#modal').close()
$('#modal-close').addEventListener('click', closeModal)
// toque fora da caixa fecha
$('#modal').addEventListener('click', e => {
  if (e.target === e.currentTarget) {
    const r = e.currentTarget.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeModal()
  }
})

function openCreate() {
  openModal('Nova instância', `
    <form id="create-form">
      <label class="field"><span>Nome *</span>
        <input name="name" placeholder="ex: vendas" pattern="[A-Za-z0-9_\\-]{1,64}" required autocapitalize="off" autocomplete="off">
        ${hint('Só para você identificar. Letras, números, "-" ou "_". Vai na URL da API: <code>/message/sendText/<b>nome</b></code>.')}
      </label>
      <label class="field"><span>Canal</span>
        <select disabled><option>Baileys (WhatsApp Web)</option></select>
        ${hint('O número funciona como um "aparelho conectado", igual ao WhatsApp Web. O celular continua normal.')}
      </label>
      <label class="field"><span>Token <span class="opt">(opcional)</span></span>
        <input name="token" placeholder="deixe vazio para gerar" autocomplete="off" autocapitalize="off">
        ${hint('A senha só desta instância (cabeçalho <code>apikey</code>). Quem tem o token envia e configura só este número; dá para entrar no painel com ele. Vazio = o Ballys gera um.')}
      </label>
      <label class="field"><span>Número <span class="opt">(opcional)</span></span>
        <input name="pairingPhone" placeholder="5511999990000" inputmode="tel">
        ${hint('Preencha só se não der para ler QR (ex.: o painel está no mesmo celular). Você recebe um código de 8 letras para digitar no WhatsApp.')}
      </label>
      <button type="submit">Criar e conectar</button>
    </form>`)
  $('#create-form').addEventListener('submit', async e => {
    e.preventDefault()
    const f = new FormData(e.target)
    const body = { name: f.get('name').trim(), token: f.get('token').trim() || undefined, pairingPhone: f.get('pairingPhone').trim() || undefined }
    const btn = e.target.querySelector('button[type=submit]')
    btn.disabled = true
    try {
      await api('/instances', { method: 'POST', body })
      await refreshInstances()
      closeModal()
      location.hash = href(body.name)
    } catch (err) {
      toast(err.message)
    } finally {
      btn.disabled = false
    }
  })
}

// --- página da instância: mesmas abas da Evolution ---

const TABS = [
  { items: [['dashboard', 'Dashboard', 'home']] },
  { group: 'Configurações', items: [['comportamento', 'Comportamento', 'sliders'], ['proxy', 'Proxy', 'globe']] },
  { group: 'Eventos', items: [['webhook', 'Webhook', 'link'], ['websocket', 'WebSocket', 'plug'], ['rabbitmq', 'RabbitMQ', 'layers']] },
  {
    group: 'Integrações',
    items: [['typebot', 'Typebot', 'flow'], ['chatwoot', 'Chatwoot', 'headset'], ['openai', 'OpenAI', 'spark'], ['dify', 'Dify', 'cube'],
      ['flowise', 'Flowise', 'flow'], ['n8n', 'n8n', 'zap'], ['evolutionBot', 'Bot HTTP', 'code']]
  },
  { group: 'Conversas', items: [['chat', 'Chat', 'chat'], ['status', 'Status', 'story'], ['grupos', 'Grupos', 'users']] }
]

async function renderInstance(prev) {
  const inst = instances.find(i => i.name === route.name)
  if (!inst) {
    $('#view').innerHTML = `<section class="view"><div class="empty">${momo('pensando', 64)}<p><b>Instância "${esc(route.name)}" não encontrada.</b></p><a class="btn" href="#/">Voltar às instâncias</a></div></section>`
    return
  }
  // mesma instância: troca só o conteúdo da aba (o menu não pisca e mantém a rolagem)
  const same = prev?.view === 'instance' && prev.name === route.name && $('#pane')
  if (!same) {
    $('#view').innerHTML = `
      <div class="ipage">
        <aside class="side">
          <a href="#/" class="back">${icon('back')}Instâncias</a>
          <div class="side-head" id="side-head"></div>
          <nav class="side-nav" id="side-nav">
            ${TABS.map(g => `<div class="side-group">${g.group ? `<p class="side-label">${g.group}</p>` : ''}
              ${g.items.map(([k, label, ic]) => `<a href="${href(inst.name, k)}" data-tab="${k}">${icon(ic)}<span>${label}</span></a>`).join('')}</div>`).join('')}
          </nav>
        </aside>
        <section class="pane" id="pane"></section>
      </div>`
    window.scrollTo({ top: 0 })
  }
  updateSideHead(inst)
  for (const a of $$('#side-nav a')) a.classList.toggle('active', a.dataset.tab === route.tab)
  $('#side-nav a.active')?.scrollIntoView({ block: 'nearest', inline: 'center' })
  const pane = $('#pane')
  pane.innerHTML = '<p class="muted pad">Carregando…</p>'
  const fn = TAB_RENDER[route.tab] || TAB_RENDER.dashboard
  await fn(inst, pane)
  if (same && window.matchMedia('(max-width: 860px)').matches) pane.scrollIntoView({ block: 'start' })
}

function updateSideHead(inst) {
  const el = $('#side-head')
  if (!el) return
  const st = STATUS[inst.status] || { label: inst.status }
  el.innerHTML = `${avatar(inst, 'lg')}<div class="who"><b>${esc(inst.name)}</b><small>${inst.phone ? `+${esc(inst.phone)}` : ''}</small>
    <span class="status st-${esc(inst.status)}">${esc(st.label)}</span></div>`
}

const paneHead = (title, desc, extra = '') =>
  `<div class="pane-head"><div><h2>${title}</h2>${desc ? hint(desc) : ''}</div>${extra}</div>`

// --- campos de formulário (mesmo jeito para configurações, eventos, bots e Chatwoot) ---

const toggleRow = (name, label, help, checked, extra = '') =>
  `<label class="trow ${extra}"><span class="trow-text"><b>${label}</b>${help ? `<small class="hint">${help}</small>` : ''}</span>
    <input type="checkbox" class="switch" name="${esc(name)}" ${checked ? 'checked' : ''}></label>`

function fieldHtml(f, value, { hasSecret = false, creds = [] } = {}) {
  const name = esc(f.key)
  const label = `${esc(f.label)}${f.required ? ' *' : ''}`
  const ph = f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''
  const help = f.help ? hint(esc(f.help)) : ''
  if (f.type === 'toggle') return toggleRow(f.key, esc(f.label), f.help ? esc(f.help) : '', !!value)
  let input
  if (f.type === 'select') {
    input = `<select name="${name}">${f.options.map(([v, l]) => `<option value="${esc(v)}" ${String(value ?? f.options[0][0]) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>`
  } else if (f.type === 'creds') {
    input = `<select name="${name}"><option value="">Escolha…</option>${creds.map(c => `<option value="${c.id}" ${Number(value) === c.id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select>`
  } else if (f.type === 'textarea' || f.type === 'list') {
    const v = Array.isArray(value) ? value.join('\n') : value ?? ''
    input = `<textarea name="${name}" rows="${f.type === 'list' ? 2 : 3}" ${ph}>${esc(v)}</textarea>`
  } else if (f.type === 'secret') {
    input = `<input name="${name}" type="password" autocomplete="new-password" placeholder="${hasSecret ? '•••••••• salva (vazio = manter)' : esc(f.placeholder || '')}">`
  } else if (f.type === 'number') {
    input = `<input name="${name}" type="number" min="0" inputmode="numeric" value="${esc(value ?? '')}" ${ph}>`
  } else {
    input = `<input name="${name}" value="${esc(value ?? '')}" ${ph} autocomplete="off" autocapitalize="off">`
  }
  return `<label class="field"><span>${label}</span>${input}${help}</label>`
}

function readFields(form, fields) {
  const out = {}
  for (const f of fields) {
    const el = form.elements[f.key]
    if (!el) continue
    if (f.type === 'toggle') out[f.key] = el.checked
    else if (f.type === 'number') out[f.key] = el.value === '' ? 0 : Number(el.value)
    else if (f.type === 'list') out[f.key] = el.value.split(/[\n,]/).map(s => s.trim()).filter(Boolean)
    else out[f.key] = f.type === 'textarea' ? el.value : el.value.trim()
  }
  return out
}

/** Liga o envio do formulário: desabilita o botão, mostra erro em toast. */
function onSubmit(form, fn) {
  form.addEventListener('submit', async e => {
    e.preventDefault()
    const btn = e.submitter || form.querySelector('button[type=submit]')
    if (btn) btn.disabled = true
    try {
      await fn(e)
    } catch (err) {
      toast(err.message)
    } finally {
      if (btn) btn.disabled = false
    }
  })
}

const resultBox = (ok, text) => `<div class="result ${ok ? 'ok' : 'bad'}">${ok ? '✓' : '✕'} ${esc(text)}</div>`

// --- Dashboard ---

async function tabDashboard(inst, pane) {
  const curl = `curl -X POST ${location.origin}/message/sendText/${inst.name} \\
  -H "apikey: ${inst.token || 'TOKEN'}" -H "content-type: application/json" \\
  -d '{"number":"5511999990000","text":"Olá!"}'`
  pane.innerHTML = `
    ${paneHead('Dashboard', 'Estado do número, QR code e os dados para usar a API.')}
    <div class="card" id="dash-status"></div>
    <div class="stats" id="dash-stats">${['Contatos', 'Conversas', 'Mensagens', 'Últimas 24h', 'Bots ativos'].map(l => `<div class="stat"><b>–</b><small>${l}</small></div>`).join('')}</div>
    <div class="card">
      <div class="card-title">${icon('key')}<b>Token da instância</b></div>
      ${hint('Use no cabeçalho <code>apikey</code> das chamadas desta instância (rotas no formato da Evolution). Ele só dá acesso a este número.')}
      ${tokenRow(inst) || '<p class="muted">Entre com a API key global para ver o token.</p>'}
      <div class="row-end">${isGlobal() ? '<button class="ghost small" id="btn-regen">Gerar novo token</button>' : ''}</div>
      <details><summary class="hint">Exemplo: enviar uma mensagem</summary><pre>${esc(curl)}</pre></details>
    </div>
    <form class="card" id="send-form">
      <div class="card-title">${icon('send')}<b>Mensagem de teste</b></div>
      ${hint('Confere se o envio funciona. Vai no ritmo humano do Ballys: abre a conversa, mostra "digitando..." e envia. Leva alguns segundos de propósito.')}
      <div class="row">
        <input name="number" placeholder="5511999990000" inputmode="tel" required aria-label="Número">
        <input name="text" value="Teste do Ballys ✅" required aria-label="Mensagem">
      </div>
      <div class="row-end"><button type="submit">${icon('send')}Enviar</button></div>
    </form>
    ${isGlobal() ? `<div class="card danger-zone"><div class="card-title"><b>Zona de perigo</b></div>
      ${hint('Excluir desloga o número e apaga a instância com mensagens, contatos e bots.')}
      <div class="row-end"><button class="danger" id="btn-delete">${icon('trash')}Excluir instância</button></div></div>` : ''}`
  updateDashboard(inst)
  api(`/instances/${enc(inst.name)}/stats`).then(s => {
    const vals = [s.contacts, s.chats, s.messages, s.messages24h, s.botSessions]
    $$('#dash-stats .stat b').forEach((b, i) => (b.textContent = fmtNum(vals[i])))
  }).catch(() => {})
  pane.querySelector('.token-row')?.addEventListener('click', e => {
    const b = e.target.closest('button[data-act]')
    if (!b) return
    if (b.dataset.act === 'copy') return copy(inst.token, 'Token copiado')
    revealed.has(inst.name) ? revealed.delete(inst.name) : revealed.add(inst.name)
    tabDashboard(inst, pane)
  })
  $('#btn-regen')?.addEventListener('click', async () => {
    if (!confirm('Gerar um token novo? O token atual para de funcionar na hora (n8n, sistemas que usam ele).')) return
    try {
      const { token } = await api(`/instances/${enc(inst.name)}/token`, { method: 'POST' })
      inst.token = token
      revealed.add(inst.name)
      toast('Token novo gerado')
      tabDashboard(inst, pane)
    } catch (err) {
      toast(err.message)
    }
  })
  $('#btn-delete')?.addEventListener('click', () => deleteInstance(inst.name).catch(err => toast(err.message)))
  onSubmit($('#send-form'), async e => {
    const f = new FormData(e.target)
    await api(`/instances/${enc(inst.name)}/messages/text`, { method: 'POST', body: { number: f.get('number'), text: f.get('text') } })
    toast('Mensagem enviada')
  })
}

const DASH_ACTIONS = {
  connect: ['zap', 'Conectar', 'Liga o número. Se já foi pareado, reconecta sem QR.'],
  restart: ['restart', 'Reiniciar', 'Fecha e reabre sem deslogar. Resolve a maioria das travadas.'],
  disconnect: ['pause', 'Pausar', 'Para de receber e enviar, mas mantém pareado.'],
  logout: ['logout', 'Deslogar', 'Remove o aparelho do WhatsApp. Para voltar, precisa ler um QR novo.']
}

function updateDashboard(inst) {
  const box = $('#dash-status')
  if (!box) return
  const st = STATUS[inst.status] || { label: inst.status, desc: '' }
  const connected = inst.status === 'open'
  const busy = inst.status === 'qr' || inst.status === 'connecting'
  const acts = [!connected && !busy && 'connect', (connected || busy) && 'restart', (connected || busy) && 'disconnect', (inst.phone || connected) && 'logout'].filter(Boolean)
  const key = `${inst.status}|${inst.phone}|${inst.profileName}|${inst.lastError}|${inst.profilePicUrl}`
  if (box.dataset.key === key) return
  box.dataset.key = key
  box.innerHTML = `
    <div class="dash-top">
      ${avatar(inst, 'xl')}
      <div class="who"><b>${esc(inst.profileName || inst.name)}</b><small>${inst.phone ? `+${esc(inst.phone)}` : 'Ainda não pareado'}</small>
        <span class="status st-${esc(inst.status)}">${esc(st.label)}</span></div>
    </div>
    ${hint(esc(st.desc))}
    ${inst.lastError && !connected ? `<p class="warn-box">${icon('alert')}${esc(inst.lastError)}</p>` : ''}
    ${busy ? '<div class="qr-box" id="qr-box"><p class="muted">Gerando QR code…</p></div>' : ''}
    <div class="row-end wrap">${acts.map(a => `<button class="${a === 'connect' ? '' : a === 'logout' ? 'danger' : 'ghost'} small" data-act="${a}" title="${DASH_ACTIONS[a][2]}">${icon(DASH_ACTIONS[a][0])}${DASH_ACTIONS[a][1]}</button>`).join('')}</div>
    ${!connected && !busy ? `<details class="pair"><summary class="hint">Sem como ler QR? Conectar com código</summary>
      <form id="pair-form" class="row"><input name="phone" placeholder="5511999990000" inputmode="tel" required aria-label="Número"><button type="submit" class="ghost">Gerar código</button></form>
      ${hint('Você recebe um código de 8 letras para digitar em WhatsApp › Aparelhos conectados › Conectar com número de telefone.')}</details>` : ''}`
  box.querySelector('.row-end').addEventListener('click', async e => {
    const b = e.target.closest('button[data-act]')
    if (!b) return
    const act = b.dataset.act
    if (act === 'logout' && !confirm(`Deslogar "${inst.name}"? O aparelho será removido do WhatsApp e será preciso ler o QR de novo.`)) return
    b.disabled = true
    try {
      await api(`/instances/${enc(inst.name)}/${act}`, { method: 'POST' })
      await refreshInstances()
      const fresh = instances.find(i => i.name === inst.name)
      if (fresh) {
        updateSideHead(fresh)
        updateDashboard(fresh)
      }
    } catch (err) {
      toast(err.message)
    } finally {
      b.disabled = false
    }
  })
  const pair = $('#pair-form')
  if (pair) {
    onSubmit(pair, async () => {
      await api(`/instances/${enc(inst.name)}/connect`, { method: 'POST', body: { pairingPhone: pair.phone.value } })
      await refreshInstances()
      updateDashboard(instances.find(i => i.name === inst.name) || inst)
    })
  }
  clearInterval(paneTimer)
  if (busy) {
    const qrTick = async () => {
      const q = $('#qr-box')
      if (!q) return clearInterval(paneTimer)
      try {
        const d = await api(`/instances/${enc(inst.name)}/qr`)
        if (d.status === 'open') {
          q.innerHTML = `${momo('feliz', 72)}<p><b>Conectado!</b></p>`
          clearInterval(paneTimer)
          return tick()
        }
        if (d.pairingCode) {
          q.innerHTML = `<div class="pairing">${esc(d.pairingCode)}</div>
            <ol class="steps"><li>No celular, abra o WhatsApp › <b>Aparelhos conectados</b></li><li><b>Conectar um aparelho</b> › <b>Conectar com número de telefone</b></li><li>Digite o código acima</li></ol>`
        } else if (d.image) {
          q.innerHTML = `<img src="${d.image}" alt="QR code">
            <ol class="steps"><li>No celular, abra o WhatsApp › <b>Aparelhos conectados</b></li><li>Toque em <b>Conectar um aparelho</b> e aponte para o QR</li></ol>
            ${hint('O QR muda sozinho a cada ~20 segundos; esta tela acompanha.')}`
        } else if (d.status === 'close' || d.status === 'logged_out') {
          clearInterval(paneTimer)
          tick()
        }
      } catch {}
    }
    qrTick()
    paneTimer = setInterval(qrTick, 2000)
  }
}

// --- Configurações › Comportamento ---

const SETTINGS_INFO = [
  ['rejectCall', 'Rejeitar ligações', 'Recusa chamadas de voz e vídeo na hora. Use com a mensagem abaixo para avisar o cliente que o atendimento é por texto.'],
  ['msgCall', 'Mensagem ao rejeitar', 'Enviada para quem ligou (só com "Rejeitar ligações" ligado). Em branco = não envia.', 'text'],
  ['groupsIgnore', 'Ignorar grupos', 'Mensagens de grupos não vão para webhook, bots nem Chatwoot (continuam salvas no banco).'],
  ['alwaysOnline', 'Sempre online', 'Fica "online" o tempo todo. ⚠ Nenhuma pessoa fica online 24h: deixe desligado para o número parecer humano; o Ballys entra online só enquanto envia.', 'warn'],
  ['readMessages', 'Marcar mensagens como lidas', 'Os tiques azuis aparecem alguns segundos depois de a mensagem chegar, como se alguém tivesse aberto a conversa. Ajuda o número a parecer usado de verdade.'],
  ['readStatus', 'Ver status dos contatos', 'Marca como vistos os status (stories) dos contatos, alguns segundos ou minutos depois de saírem, como quem passa pelos stories. Desligado é mais discreto.'],
  ['statusEnabled', 'Postar status', 'Libera a aba <b>Status</b> e a rota <code>/message/sendStatus</code> para postar stories neste número. Poste com moderação: poucos por dia.'],
  ['syncFullHistory', 'Sincronizar histórico completo', 'Ao ler o QR, o celular manda as conversas antigas para o banco (o aparelho aparece como macOS). Vale no próximo pareamento.']
]

// ritmo humano: os mesmos cálculos do servidor (src/humanizer.js), só para mostrar a estimativa
const MS_KEYS = k => k.endsWith('Ms')
function paceEstimate(t) {
  const sample = 'Oi! Tudo bem? Temos sim, o pedido chega amanhã de manhã. Quer que eu já separe para você?'
  const typing = len => Math.min(t.typingMaxMs, Math.max(t.typingMinMs, (len / Math.max(1, t.typingCharsPerSec)) * 1000))
  const reading = Math.min(8000, (60 / Math.max(1, t.readingCharsPerSec || 25)) * 1000)
  const lo = (t.reactionMinMs + reading * 0.8 + typing(sample.length) * 0.8) / 1000
  const hi = (t.reactionMaxMs + reading * 1.2 + typing(sample.length) * 1.2) / 1000
  return `Responder uma pergunta curta com uma frase de ${sample.length} letras leva de <b>${lo.toFixed(0)} a ${hi.toFixed(0)} segundos</b>: abre a conversa, lê, marca como lida e digita.`
}

async function tabComportamento(inst, pane) {
  const s = await api(`/instances/${enc(inst.name)}/settings`)
  const paces = info?.paces || {}
  const fields = info?.timingFields || []
  const custom = s.timing || {}
  const shown = k => (custom[k] === undefined ? '' : MS_KEYS(k) ? custom[k] / 1000 : custom[k])
  pane.innerHTML = `
    ${paneHead('Comportamento', 'Como este número se comporta no WhatsApp. Os padrões já são os mais seguros contra banimento.')}
    <form id="set-form" class="stack">
      <div class="card">
        <div class="card-title">${icon('sliders')}<b>Configurações</b></div>
        ${SETTINGS_INFO.map(([k, label, help, kind]) => kind === 'text'
          ? `<label class="field sub ${s.rejectCall ? '' : 'dim'}" id="msgcall"><span>${label}</span><input name="${k}" value="${esc(s[k] || '')}" placeholder="No momento não atendemos ligações. Mande uma mensagem 🙂">${hint(help)}</label>`
          : toggleRow(k, label, help, s[k], kind === 'warn' && s[k] ? 'warn' : '')).join('')}
      </div>
      <div class="card">
        <div class="card-title">${icon('clock')}<b>Ritmo humano</b></div>
        ${hint('Quanto tempo o número leva para abrir a conversa, ler, digitar e sair do online. Responder rápido demais, sempre igual, é o que denuncia um robô.')}
        <div class="pace-pick" id="pace-pick">${Object.entries(paces).map(([k, p]) => `
          <label class="pace ${s.pace === k ? 'on' : ''}"><input type="radio" name="pace" value="${k}" ${s.pace === k ? 'checked' : ''}>
            <b>${esc(p.label)}</b><small>${esc(p.desc)}</small></label>`).join('')}</div>
        <p class="note" id="pace-est"></p>
        ${toggleRow('typingPauses', 'Pausas enquanto digita', 'Em textos longos, o "digitando..." para um instante no meio e volta, como quem pensa ou corrige.', s.timing?.typingPauses ?? true)}
        <details class="adv" ${Object.keys(custom).some(k => k !== 'typingPauses') ? 'open' : ''}>
          <summary><b>Ajustar os tempos à mão</b><span class="hint"> · em branco = usa o ritmo escolhido</span></summary>
          <div class="grid-2 timing-grid">${fields.map(f => `<label class="field"><span>${esc(f.label)} <span class="opt">(${esc(f.unit)})</span></span>
            <input name="t:${f.key}" type="number" min="0" step="${MS_KEYS(f.key) ? '0.1' : '1'}" inputmode="decimal" value="${esc(shown(f.key))}" data-key="${f.key}">
            ${f.help ? hint(esc(f.help)) : ''}</label>`).join('')}</div>
          <div class="row-end"><button type="button" class="ghost small" id="timing-clear">Limpar ajustes</button></div>
        </details>
      </div>
      <div class="row-end sticky-actions"><button type="submit">Salvar</button></div>
    </form>
    ${momoBox('oi', 'Também cuido do resto: uma mensagem por vez, limite de contatos novos por dia e respostas em sequência sem esperar de novo. Os limites do servidor estão em <a href="#/ajustes">Ajustes › Este servidor</a>.')}`
  const form = $('#set-form')
  const timingValues = () => {
    const t = {}
    for (const el of $$('input[data-key]', form)) if (el.value !== '') t[el.dataset.key] = MS_KEYS(el.dataset.key) ? Math.round(Number(el.value) * 1000) : Number(el.value)
    return t
  }
  const placeholders = () => {
    const p = paces[form.pace.value]?.values || {}
    for (const el of $$('input[data-key]', form)) {
      const v = p[el.dataset.key]
      el.placeholder = v === undefined ? '' : MS_KEYS(el.dataset.key) ? String(v / 1000) : String(v)
    }
    $('#pace-est').innerHTML = paceEstimate({ ...p, ...timingValues() })
    for (const l of $$('.pace', form)) l.classList.toggle('on', l.querySelector('input').checked)
  }
  placeholders()
  form.addEventListener('input', e => { if (e.target.name === 'pace' || e.target.dataset.key) placeholders() })
  $('#timing-clear').addEventListener('click', () => { for (const el of $$('input[data-key]', form)) el.value = ''; placeholders() })
  form.rejectCall.addEventListener('change', e => $('#msgcall').classList.toggle('dim', !e.target.checked))
  form.alwaysOnline.addEventListener('change', e => e.target.closest('.trow').classList.toggle('warn', e.target.checked))
  onSubmit(form, async () => {
    const body = Object.fromEntries(SETTINGS_INFO.map(([k, , , kind]) => [k, kind === 'text' ? form[k].value : form[k].checked]))
    body.pace = form.pace.value
    body.timing = { ...timingValues(), typingPauses: form.typingPauses.checked }
    await api(`/instances/${enc(inst.name)}/settings`, { method: 'PUT', body })
    toast('Configurações salvas')
  })
}

// --- Configurações › Proxy ---

async function tabProxy(inst, pane) {
  const p = await api(`/instances/${enc(inst.name)}/proxy`)
  const protocols = info?.proxyProtocols || ['http', 'https', 'socks4', 'socks5']
  pane.innerHTML = `
    ${paneHead('Proxy', 'O tráfego do WhatsApp deste número sai pelo IP do proxy. Útil quando há vários números na mesma VM: o WhatsApp vê IPs diferentes.')}
    <form class="card" id="px-form">
      ${toggleRow('enabled', 'Usar proxy', 'Ligado, a próxima conexão já sai pelo proxy. Prefira proxies residenciais ou móveis do mesmo país do número.', p.enabled)}
      <div class="grid-2">
        <label class="field"><span>Protocolo</span><select name="protocol">${protocols.map(x => `<option ${p.protocol === x ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
        <label class="field"><span>Host *</span><input name="host" value="${esc(p.host || '')}" placeholder="proxy.exemplo.com" autocapitalize="off"></label>
        <label class="field"><span>Porta *</span><input name="port" value="${esc(p.port || '')}" placeholder="8080" inputmode="numeric"></label>
        <label class="field"><span>Usuário</span><input name="username" value="${esc(p.username || '')}" autocomplete="off" autocapitalize="off"></label>
        <label class="field"><span>Senha</span><input name="password" type="password" autocomplete="new-password" placeholder="${p.hasPassword ? '•••••••• salva (vazio = manter)' : ''}"></label>
      </div>
      <div id="px-result"></div>
      <div class="row-end"><button type="button" class="ghost" id="px-test">Testar</button><button type="submit">Salvar</button></div>
    </form>`
  const form = $('#px-form')
  const values = () => ({ enabled: form.enabled.checked, protocol: form.protocol.value, host: form.host.value.trim(), port: form.port.value.trim(), username: form.username.value.trim(), password: form.password.value })
  $('#px-test').addEventListener('click', async e => {
    e.target.disabled = true
    $('#px-result').innerHTML = '<p class="muted">Testando…</p>'
    try {
      const r = await api(`/instances/${enc(inst.name)}/proxy/test`, { method: 'POST', body: values() })
      $('#px-result').innerHTML = resultBox(r.ok, r.ok ? `Funcionando: o IP de saída é ${r.ip} (${r.ms} ms)` : `Falhou: ${r.error}`)
    } catch (err) {
      $('#px-result').innerHTML = resultBox(false, err.message)
    }
    e.target.disabled = false
  })
  onSubmit(form, async () => {
    await api(`/instances/${enc(inst.name)}/proxy`, { method: 'PUT', body: values() })
    const live = instances.find(i => i.name === inst.name)?.status === 'open'
    $('#px-result').innerHTML = live
      ? `<div class="result">Proxy salvo. Ele passa a valer quando a conexão reabrir. <button type="button" class="small ghost" id="px-restart">Reiniciar agora</button></div>`
      : resultBox(true, 'Proxy salvo. Vale na próxima conexão.')
    $('#px-restart')?.addEventListener('click', async () => {
      await api(`/instances/${enc(inst.name)}/restart`, { method: 'POST' }).catch(err => toast(err.message))
      toast('Reiniciando com o proxy')
    })
  })
}

// --- Eventos: Webhook, WebSocket, RabbitMQ ---

function payloadExample(name) {
  return JSON.stringify({
    event: 'messages.upsert',
    instance: name,
    data: {
      key: { remoteJid: '5511999990000@s.whatsapp.net', fromMe: false, id: '3EB0A1B2C3' },
      pushName: 'Cliente',
      message: { conversation: 'Olá!' },
      messageType: 'conversation',
      messageTimestamp: 1767268800,
      text: 'Olá!',
      phone: '5511999990000',
      replyTo: '5511999990000@s.whatsapp.net'
    },
    destination: 'https://seu-n8n.com/webhook/...',
    date_time: '2026-01-01T12:00:00.000Z',
    sender: '5511988887777@s.whatsapp.net',
    server_url: location.origin
  }, null, 2)
}

const EVENT_KINDS = {
  webhook: {
    title: 'Webhook',
    desc: 'Endereço que o Ballys chama (POST com JSON) a cada evento desta instância. É assim que o n8n, o Make ou seu sistema ficam sabendo das mensagens na hora.'
  },
  websocket: {
    title: 'WebSocket',
    desc: 'Uma conexão aberta que recebe os eventos em tempo real, sem precisar de uma URL pública do seu lado. Bom para painéis e apps.'
  },
  rabbitmq: {
    title: 'RabbitMQ',
    desc: 'Publica cada evento numa fila do RabbitMQ. Bom para volume alto: se o seu sistema cair, as mensagens esperam na fila.'
  }
}

const parseHeaders = text => Object.fromEntries(String(text || '').split('\n').map(l => l.split(/:(.*)/s).map(s => s.trim())).filter(([k, v]) => k && v))
const headersText = h => Object.entries(h || {}).map(([k, v]) => `${k}: ${v}`).join('\n')

async function tabEvents(kind, inst, pane) {
  const all = await api(`/instances/${enc(inst.name)}/events`)
  const cfg = { enabled: false, events: [], ...(all[kind] || {}) }
  const catalog = info?.events || {}
  const selected = new Set(cfg.events?.length ? cfg.events : info?.defaultEvents || [])
  const k = EVENT_KINDS[kind]
  const wsUrl = `${location.origin.replace(/^http/, 'ws')}/ws?apikey=${enc(inst.token || 'TOKEN')}&instance=${enc(inst.name)}`
  const rb = info?.rabbitmq || {}
  let specific
  if (kind === 'webhook') {
    specific = `
      <label class="field"><span>URL</span><input name="url" type="url" inputmode="url" value="${esc(cfg.url || '')}" placeholder="https://seu-n8n.com/webhook/whatsapp">
        ${hint('Precisa responder 2xx. Se falhar, o Ballys tenta de novo até 3 vezes.')}</label>
      ${toggleRow('byEvents', 'Webhook por eventos', 'Cada evento vai para um endereço próprio: a URL + o nome do evento, ex.: <code>…/whatsapp/messages-upsert</code>. Útil para separar fluxos no n8n.', cfg.byEvents)}
      ${toggleRow('base64', 'Webhook Base64', 'Mídias (foto, áudio, documento) vão dentro do JSON em base64, sem precisar baixar depois. Deixa cada chamada bem mais pesada.', cfg.base64)}
      <label class="field"><span>Cabeçalhos extras <span class="opt">(opcional)</span></span>
        <textarea name="headers" rows="2" placeholder="Authorization: Bearer abc123">${esc(headersText(cfg.headers))}</textarea>
        ${hint('Um por linha, no formato <code>Nome: valor</code>. Vão em toda chamada, para o destino conferir que veio do Ballys.')}</label>`
  } else if (kind === 'websocket') {
    specific = `<div class="field"><span>Endereço para conectar</span>
      <div class="copy-box"><code>${esc(wsUrl)}</code><button type="button" class="icon-btn" data-copy="${esc(wsUrl)}" aria-label="Copiar">${icon('copy')}</button></div>
      ${hint(`Cada mensagem é um JSON no mesmo formato do webhook. Dá para usar a API key global no lugar do token para ouvir todas as instâncias. Conectados agora: ${fmtNum(info?.websocket?.clients)}.`)}</div>`
  } else {
    specific = `<div class="note">${rb.configured
      ? `RabbitMQ ${rb.connected ? '<b class="ok-text">conectado</b>' : 'configurado (conecta no primeiro evento)'}. Exchange <code>${esc(rb.exchange)}</code> (tipo topic); cada evento sai com a routing key <code>${esc(inst.name)}.messages.upsert</code>, etc. Para consumir, crie uma fila com bind em <code>${esc(inst.name)}.#</code>.${rb.error ? `<br><span class="error">Último erro: ${esc(rb.error)}</span>` : ''}`
      : 'O servidor ainda não tem RabbitMQ. Defina <code>RABBITMQ_URI</code> (ex.: <code>amqp://usuario:senha@rabbitmq:5672</code>) na stack e reinicie; depois ligue aqui.'}</div>`
  }
  pane.innerHTML = `
    ${paneHead(k.title, k.desc)}
    <form class="card" id="ev-form">
      ${toggleRow('enabled', 'Ativado', `Liga o envio dos eventos desta instância por ${k.title}.`, cfg.enabled)}
      ${specific}
      <div class="ev-head"><b>Eventos</b><span class="grow"></span>
        <button type="button" class="ghost small" data-mark="1">Marcar todos</button><button type="button" class="ghost small" data-mark="0">Desmarcar todos</button></div>
      ${hint('Escolha o que avisar. O essencial para atendimento é <code>MESSAGES_UPSERT</code> (mensagem nova). Menos eventos = menos chamadas.')}
      <div class="ev-list">${Object.entries(catalog).map(([key, desc]) => toggleRow(`ev:${key}`, `<code>${esc(key)}</code>`, esc(desc), selected.has(key))).join('')}</div>
      ${kind === 'webhook' && info?.webhook?.global ? `<p class="note">Também existe um <b>webhook global</b> (<code>WEBHOOK_URL</code> da stack) que recebe os eventos de todas as instâncias.</p>` : ''}
      <details><summary class="hint">Ver exemplo do JSON enviado</summary><pre>${esc(payloadExample(inst.name))}</pre></details>
      <div id="ev-result"></div>
      <div class="row-end">${kind === 'webhook' ? '<button type="button" class="ghost" id="wh-test">Testar</button>' : ''}<button type="submit">Salvar</button></div>
    </form>`
  const form = $('#ev-form')
  form.addEventListener('click', e => {
    const m = e.target.closest('[data-mark]')
    if (m) for (const c of $$('.ev-list .switch', form)) c.checked = m.dataset.mark === '1'
    const c = e.target.closest('[data-copy]')
    if (c) copy(c.dataset.copy)
  })
  const chosen = () => $$('.ev-list .switch', form).filter(c => c.checked).map(c => c.name.slice(3))
  $('#wh-test')?.addEventListener('click', async e => {
    e.target.disabled = true
    try {
      const r = await api(`/instances/${enc(inst.name)}/webhook/test`, { method: 'POST', body: { url: form.url.value.trim() || undefined, headers: parseHeaders(form.headers.value) } })
      $('#ev-result').innerHTML = resultBox(r.ok, r.ok ? `Recebido (HTTP ${r.status}, ${r.ms} ms). Procure o evento "webhook.test" no destino.` : `Falhou: ${r.status ? `HTTP ${r.status}` : r.error} (${r.ms} ms)`)
    } catch (err) {
      $('#ev-result').innerHTML = resultBox(false, err.message)
    }
    e.target.disabled = false
  })
  onSubmit(form, async () => {
    const events = chosen()
    if (form.enabled.checked && !events.length) throw new Error('Marque ao menos um evento')
    const body = { enabled: form.enabled.checked, events }
    if (kind === 'webhook') Object.assign(body, { url: form.url.value.trim(), byEvents: form.byEvents.checked, base64: form.base64.checked, headers: parseHeaders(form.headers.value) })
    await api(`/instances/${enc(inst.name)}/events`, { method: 'PUT', body: { [kind]: body } })
    $('#ev-result').innerHTML = ''
    toast(`${k.title} salvo`)
  })
}

// --- Integrações: Typebot, OpenAI, Dify, Flowise, n8n, Bot HTTP (mesmo motor) ---

const SESSION_STATUS = { opened: ['Ativa', 'st-open'], paused: ['Pausada', 'st-qr'], closed: ['Encerrada', 'st-close'] }

function triggerSummary(b) {
  if (b.trigger_type === 'all') return 'Responde todas as conversas'
  if (b.trigger_type === 'none') return 'Só quando iniciado manualmente'
  const ops = info?.bots?.triggerOperators || {}
  return `Quando a mensagem ${ops[b.trigger_operator] || 'contém'} “${b.trigger_value}”`
}

async function tabBots(type, inst, pane) {
  const t = info.bots.types[type]
  const n = enc(inst.name)
  const [bots, sessions, creds] = await Promise.all([
    api(`/instances/${n}/bots?type=${type}`),
    api(`/instances/${n}/bot-sessions`),
    type === 'openai' ? api(`/instances/${n}/openai-creds`) : Promise.resolve([])
  ])
  if (route.sub) {
    const bot = route.sub === 'novo' ? null : bots.find(b => String(b.id) === route.sub)
    return botForm(inst, pane, type, bot, creds)
  }
  const mine = sessions.filter(s => s.type === type)
  pane.innerHTML = `
    ${paneHead(esc(t.label), esc(t.desc), `<a class="btn" href="${href(inst.name, type, 'novo')}">${icon('plus')}Novo bot</a>`)}
    ${type === 'openai' ? credsCard(creds) : ''}
    <div class="card">
      <div class="card-title">${icon('bot')}<b>Bots</b></div>
      ${bots.length ? `<div class="list" id="bot-list">${bots.map(b => `
        <div class="list-row" data-id="${b.id}">
          <a class="grow" href="${href(inst.name, type, String(b.id))}"><b>${esc(b.description || `${t.label} #${b.id}`)}</b><small class="hint">${esc(triggerSummary(b))}</small></a>
          <input type="checkbox" class="switch" data-toggle ${b.enabled ? 'checked' : ''} aria-label="Ativo" title="Ativo">
          <a class="icon-btn" href="${href(inst.name, type, String(b.id))}" aria-label="Editar">${icon('chevron')}</a>
        </div>`).join('')}</div>`
        : `<p class="muted">Nenhum bot ${esc(t.label)} ainda. ${type === 'openai' && !creds.length ? 'Cadastre uma credencial acima e depois crie o bot.' : 'Crie um em <b>Novo bot</b>.'}</p>`}
      ${hint('Ordem de escolha numa conversa nova: primeiro os bots com palavra-chave que combina, depois o que responde "todas". Uma conversa fica com um bot só até encerrar.')}
    </div>
    <div class="card">
      <div class="card-title">${icon('chat')}<b>Sessões</b><span class="grow"></span><span class="hint">${mine.length}</span></div>
      ${hint('Cada conversa que está com um bot. Pause para um humano assumir (o bot para de responder só ali), reative ou encerre.')}
      ${mine.length ? `<div class="list" id="sess-list">${mine.map(s => {
        const [label, cls] = SESSION_STATUS[s.status] || [s.status, '']
        return `<div class="list-row" data-jid="${esc(s.remote_jid)}">
          <span class="grow"><b>${esc(s.push_name || s.remote_jid.split('@')[0])}</b><small class="hint">${esc(s.description || '')} · ${fmtTime(s.updated_at)}</small></span>
          <span class="status ${cls}">${label}</span>
          ${s.status === 'opened' ? '<button class="ghost small" data-st="paused">Pausar</button>' : ''}
          ${s.status === 'paused' ? '<button class="ghost small" data-st="opened">Reativar</button>' : ''}
          ${s.status !== 'closed' ? '<button class="ghost small" data-st="closed">Encerrar</button>' : ''}
        </div>`
      }).join('')}</div>` : '<p class="muted">Nenhuma conversa com bot agora.</p>'}
    </div>`
  $('#bot-list')?.addEventListener('change', async e => {
    if (!e.target.matches('[data-toggle]')) return
    const id = e.target.closest('[data-id]').dataset.id
    try {
      await api(`/instances/${n}/bots/${id}`, { method: 'PUT', body: { enabled: e.target.checked } })
      toast(e.target.checked ? 'Bot ativado' : 'Bot desativado')
    } catch (err) {
      e.target.checked = !e.target.checked
      toast(err.message)
    }
  })
  $('#sess-list')?.addEventListener('click', async e => {
    const b = e.target.closest('[data-st]')
    if (!b) return
    b.disabled = true
    try {
      await api(`/instances/${n}/bot-sessions`, { method: 'POST', body: { remoteJid: b.closest('[data-jid]').dataset.jid, status: b.dataset.st } })
      tabBots(type, inst, pane)
    } catch (err) {
      toast(err.message)
      b.disabled = false
    }
  })
  bindCreds(inst, pane, type)
}

function credsCard(creds) {
  return `<div class="card">
    <div class="card-title">${icon('key')}<b>Credenciais</b></div>
    ${hint('Chaves da OpenAI (ou API compatível) guardadas nesta instância. A chave nunca volta para o painel depois de salva.')}
    ${creds.length ? `<div class="list" id="creds-list">${creds.map(c => `<div class="list-row" data-id="${c.id}"><span class="grow"><b>${esc(c.name)}</b><small class="hint">criada ${fmtTime(c.created_at)}</small></span>
      <button class="icon-btn" data-del aria-label="Apagar">${icon('trash')}</button></div>`).join('')}</div>` : ''}
    <form id="creds-form" class="row">
      <input name="name" placeholder="Nome (ex.: principal)" required aria-label="Nome">
      <input name="apiKey" type="password" placeholder="sk-..." required autocomplete="new-password" aria-label="Chave">
      <button type="submit" class="ghost">Adicionar</button>
    </form>
  </div>`
}

function bindCreds(inst, pane, type) {
  const form = $('#creds-form')
  if (!form) return
  const n = enc(inst.name)
  onSubmit(form, async () => {
    await api(`/instances/${n}/openai-creds`, { method: 'POST', body: { name: form.name.value.trim(), apiKey: form.apiKey.value.trim() } })
    toast('Credencial salva')
    tabBots(type, inst, pane)
  })
  $('#creds-list')?.addEventListener('click', async e => {
    if (!e.target.closest('[data-del]')) return
    if (!confirm('Apagar esta credencial?')) return
    try {
      await api(`/instances/${n}/openai-creds/${e.target.closest('[data-id]').dataset.id}`, { method: 'DELETE' })
      tabBots(type, inst, pane)
    } catch (err) {
      toast(err.message)
    }
  })
}

function botForm(inst, pane, type, bot, creds) {
  const t = info.bots.types[type]
  const n = enc(inst.name)
  const opts = { ...info.bots.defaults, ...(bot?.options || {}) }
  const cfg = bot?.config || {}
  const trig = bot?.trigger_type || 'keyword'
  const ops = info.bots.triggerOperators
  if (route.sub !== 'novo' && !bot) {
    pane.innerHTML = `<p class="muted">Bot não encontrado. <a href="${href(inst.name, type)}">Voltar</a></p>`
    return
  }
  pane.innerHTML = `
    <a class="back" href="${href(inst.name, type)}">${icon('back')}${esc(t.label)}</a>
    ${paneHead(bot ? esc(bot.description || `${t.label} #${bot.id}`) : `Novo bot ${esc(t.label)}`, esc(t.desc))}
    <form id="bot-form" class="stack">
      <div class="card">
        ${toggleRow('enabled', 'Ativo', 'Desligado, o bot não pega conversas novas nem responde as que já tem.', bot ? bot.enabled : true)}
        <label class="field"><span>Descrição</span><input name="description" value="${esc(bot?.description || '')}" placeholder="ex.: Atendimento inicial"></label>
      </div>
      <div class="card">
        <div class="card-title">${icon('zap')}<b>Gatilho</b></div>
        <label class="field"><span>Quando começar</span>
          <select name="triggerType">${Object.entries(info.bots.triggerTypes).map(([k, d]) => `<option value="${k}" ${trig === k ? 'selected' : ''}>${esc(d.split(':')[0])}</option>`).join('')}</select>
          <p class="hint" id="trig-help">${esc(info.bots.triggerTypes[trig])}</p></label>
        <div class="grid-2" id="kw" ${trig === 'keyword' ? '' : 'hidden'}>
          <label class="field"><span>Operador</span><select name="triggerOperator">${Object.entries(ops).map(([k, l]) => `<option value="${k}" ${(bot?.trigger_operator || 'contains') === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></label>
          <label class="field"><span>Palavra-chave</span><input name="triggerValue" value="${esc(bot?.trigger_value || '')}" placeholder="ex.: cardápio"></label>
        </div>
      </div>
      <div class="card">
        <div class="card-title">${icon('plug')}<b>Configuração do ${esc(t.label)}</b></div>
        ${t.fields.map(f => fieldHtml(f, cfg[f.key], { hasSecret: bot?.hasSecret?.[f.key], creds })).join('')}
        ${type === 'openai' && !creds.length ? `<p class="warn-box">${icon('alert')}Cadastre uma credencial em <a href="${href(inst.name, 'openai')}">OpenAI › Credenciais</a> primeiro.</p>` : ''}
      </div>
      <details class="card" ${bot ? '' : 'open'}>
        <summary><b>Opções gerais</b><span class="hint"> · tempo de espera, palavra para sair, pausa quando humano responde…</span></summary>
        ${info.bots.options.map(o => fieldHtml(o, opts[o.key])).join('')}
      </details>
      <div id="bot-result"></div>
      <div class="row-end sticky-actions">
        ${bot ? '<button type="button" class="danger" id="bot-del">Excluir</button><span class="grow"></span>' : ''}
        ${bot && bot.trigger_type === 'none' ? '<button type="button" class="ghost" id="bot-start">Iniciar numa conversa</button>' : ''}
        <button type="submit">${bot ? 'Salvar' : 'Criar bot'}</button>
      </div>
    </form>`
  const form = $('#bot-form')
  form.triggerType.addEventListener('change', e => {
    $('#kw').hidden = e.target.value !== 'keyword'
    $('#trig-help').textContent = info.bots.triggerTypes[e.target.value]
  })
  onSubmit(form, async () => {
    const body = {
      type,
      enabled: form.enabled.checked,
      description: form.description.value.trim(),
      triggerType: form.triggerType.value,
      triggerOperator: form.triggerOperator.value,
      triggerValue: form.triggerValue.value.trim(),
      config: readFields(form, t.fields),
      options: readFields(form, info.bots.options)
    }
    const saved = bot
      ? await api(`/instances/${n}/bots/${bot.id}`, { method: 'PUT', body })
      : await api(`/instances/${n}/bots`, { method: 'POST', body })
    toast(bot ? 'Bot salvo' : 'Bot criado')
    location.hash = bot ? href(inst.name, type) : href(inst.name, type, String(saved.id))
  })
  $('#bot-del')?.addEventListener('click', async () => {
    if (!confirm('Excluir este bot? As conversas com ele são encerradas.')) return
    try {
      await api(`/instances/${n}/bots/${bot.id}`, { method: 'DELETE' })
      toast('Bot excluído')
      location.hash = href(inst.name, type)
    } catch (err) {
      toast(err.message)
    }
  })
  $('#bot-start')?.addEventListener('click', async () => {
    const number = prompt('Número (com DDI e DDD) para iniciar o bot:')
    if (!number) return
    try {
      await api(`/instances/${n}/bots/${bot.id}/start`, { method: 'POST', body: { number } })
      toast('Bot iniciado na conversa')
    } catch (err) {
      toast(err.message)
    }
  })
}

// --- Integrações › Chatwoot ---

async function tabChatwoot(inst, pane) {
  const c = await api(`/instances/${enc(inst.name)}/chatwoot`)
  const fields = info.chatwootFields
  pane.innerHTML = `
    ${paneHead('Chatwoot', 'Atenda o WhatsApp pelo Chatwoot: cada conversa vira uma conversa numa caixa de entrada, e o que o atendente responde lá sai pelo número.')}
    ${!info.publicUrl ? `<p class="warn-box">${icon('alert')}Defina <code>PUBLIC_URL</code> na stack (ex.: <code>https://baileys.tekvosoft.com</code>) para o Chatwoot conseguir devolver as respostas ao Ballys.</p>` : ''}
    <form class="card" id="cw-form">
      ${toggleRow('enabled', 'Ativado', 'Ao salvar ligado, o Ballys confere o acesso e prepara a caixa de entrada.', c.enabled)}
      ${fields.map(f => fieldHtml(f, c[f.key], { hasSecret: c.hasToken })).join('')}
      <div class="field"><span>URL do webhook (para colar no Chatwoot)</span>
        <div class="copy-box"><code>${esc(c.webhookUrl)}</code><button type="button" class="icon-btn" data-copy aria-label="Copiar">${icon('copy')}</button></div>
        ${hint('Com "Criar caixa automaticamente" o Ballys já configura isso. Se criou a caixa à mão: Configurações da caixa › Webhook URL.')}</div>
      ${c.inboxId ? `<p class="note">Caixa de entrada ligada: <b>#${esc(c.inboxId)}</b></p>` : ''}
      <div class="row-end"><button type="submit">Salvar</button></div>
    </form>`
  const form = $('#cw-form')
  form.querySelector('[data-copy]').addEventListener('click', () => copy(c.webhookUrl))
  onSubmit(form, async () => {
    await api(`/instances/${enc(inst.name)}/chatwoot`, { method: 'PUT', body: { enabled: form.enabled.checked, ...readFields(form, fields) } })
    toast('Chatwoot salvo')
    tabChatwoot(inst, pane)
  })
}

// --- Conversas › Chat ---

async function tabChat(inst, pane) {
  const n = enc(inst.name)
  const jid = route.sub
  pane.innerHTML = `
    <div class="chat ${jid ? 'has-open' : ''}">
      <div class="chat-list">
        <label class="search">${icon('search')}<input id="chat-q" type="search" placeholder="Pesquisar conversa" aria-label="Pesquisar conversa"></label>
        <div id="chats" class="chats"><p class="muted pad">Carregando…</p></div>
      </div>
      <div class="chat-view" id="chat-view">${jid ? '' : `<div class="chat-empty">${momo('oi', 56)}<p class="muted">Escolha uma conversa. As mensagens vêm do banco (<code>STORE_MESSAGES</code>).</p></div>`}</div>
    </div>`
  const loadChats = async () => {
    const q = $('#chat-q')?.value.trim() || ''
    const chats = await api(`/instances/${n}/chats?limit=100${q ? `&search=${enc(q)}` : ''}`)
    const box = $('#chats')
    if (!box) return
    box.innerHTML = chats.length ? chats.map(c => `
      <a class="chat-item ${c.remoteJid === jid ? 'active' : ''}" href="${href(inst.name, 'chat', c.remoteJid)}">
        <span class="avatar sm"><span>${initials(c.name || c.remoteJid)}</span></span>
        <span class="grow"><b>${esc(c.name || c.remoteJid.split('@')[0])}</b><small>${esc(c.lastText || '')}</small></span>
        <span class="chat-meta"><small>${fmtTime(c.lastMessageAt)}</small>${c.unreadCount > 0 ? `<span class="badge">${c.unreadCount}</span>` : ''}</span>
      </a>`).join('') : '<p class="muted pad">Nenhuma conversa ainda.</p>'
  }
  let qTimer
  $('#chat-q').addEventListener('input', () => {
    clearTimeout(qTimer)
    qTimer = setTimeout(() => loadChats().catch(() => {}), 300)
  })
  await loadChats().catch(err => toast(err.message))
  if (!jid) return
  const view = $('#chat-view')
  view.innerHTML = `
    <div class="chat-top"><a class="icon-btn only-sm" href="${href(inst.name, 'chat')}" aria-label="Voltar">${icon('back')}</a>
      <span class="avatar sm"><span>${initials(jid)}</span></span><b class="grow">${esc(jid.split('@')[0])}</b></div>
    <div class="msgs" id="msgs"></div>
    <form class="composer" id="composer">
      <textarea name="text" rows="1" placeholder="Mensagem" required aria-label="Mensagem"></textarea>
      <button type="submit" aria-label="Enviar">${icon('send')}</button>
    </form>`
  let lastKey = ''
  const loadMsgs = async () => {
    const rows = (await api(`/instances/${n}/chats/${enc(jid)}/messages?limit=80`)).reverse()
    const box = $('#msgs')
    if (!box) return
    const key = rows.map(m => `${m.id}${m.status}`).join()
    if (key === lastKey) return
    lastKey = key
    const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 80
    box.innerHTML = rows.length ? rows.map(m => `<div class="msg ${m.from_me ? 'me' : ''}">
        ${!m.from_me && jid.endsWith('@g.us') && m.push_name ? `<div class="meta">${esc(m.push_name)}</div>` : ''}
        <div class="txt">${esc(m.text || `[${(m.message_type || 'mensagem').replace(/Message$/, '')}]`)}</div>
        <div class="meta">${fmtTime(m.message_timestamp)}</div></div>`).join('')
      : '<p class="muted pad">Nenhuma mensagem salva nesta conversa.</p>'
    if (atBottom || !box.dataset.loaded) box.scrollTop = box.scrollHeight
    box.dataset.loaded = '1'
  }
  await loadMsgs().catch(err => toast(err.message))
  const form = $('#composer')
  const ta = form.text
  ta.addEventListener('input', () => {
    ta.style.height = 'auto'
    ta.style.height = `${Math.min(ta.scrollHeight, 140)}px`
  })
  ta.addEventListener('keydown', e => {
    if (e.key === 'Enter' && !e.shiftKey && !matchMedia('(pointer: coarse)').matches) {
      e.preventDefault()
      form.requestSubmit()
    }
  })
  onSubmit(form, async () => {
    const text = ta.value.trim()
    if (!text) return
    toast('Enviando no ritmo humano…')
    await api(`/instances/${n}/messages/text`, { method: 'POST', body: { number: jid, text } })
    ta.value = ''
    ta.style.height = 'auto'
    await loadMsgs()
    loadChats().catch(() => {})
  })
  paneTimer = setInterval(() => document.hidden || loadMsgs().catch(() => {}), Math.max(prefs.poll || 5, 3) * 1000)
}

// --- Conversas › Grupos: IDs e grupos acompanhados ---

async function tabGroups(inst, pane) {
  const name = inst.name
  pane.innerHTML = `
    ${paneHead('Grupos', '<b>Acompanhar</b> marca o grupo como fonte (ex.: grupo de ofertas de onde a automação captura). Os eventos das mensagens desses grupos levam <code>watched: true</code>. Toque no ID para copiar.',
      '<button type="button" class="ghost" id="gr-refresh">Atualizar lista</button>')}
    <div class="card">
      ${toggleRow('onlyWatchedGroups', 'Mandar aos eventos só os grupos acompanhados', 'Ideal para o número que só lê ofertas: as outras conversas ficam no banco e não disparam o n8n.', inst.onlyWatchedGroups)}
      <input id="gr-search" type="search" placeholder="Buscar grupo pelo nome ou ID" autocomplete="off">
      <div class="groups" id="gr-list"><p class="muted">Carregando grupos...</p></div>
    </div>`
  let groups = []
  const render = () => {
    const q = ($('#gr-search')?.value || '').trim().toLowerCase()
    const list = groups.filter(g => !q || String(g.subject || '').toLowerCase().includes(q) || g.id.includes(q))
    const box = $('#gr-list')
    if (!box) return
    box.innerHTML = list.length
      ? list.map(g => `<div class="group">
          <div class="group-info">
            <div class="group-name">${esc(g.subject || '(sem nome)')}${g.isAdmin ? '<span class="tag">admin</span>' : ''}${g.canSend === false ? '<span class="tag">só admins postam</span>' : ''}</div>
            <button type="button" class="group-id" data-copy="${esc(g.id)}" title="Copiar ID">${icon('copy')}<code>${esc(g.id)}</code></button>
            ${g.size ? `<div class="hint">${g.size} participantes</div>` : ''}
          </div>
          <label class="group-watch" title="Acompanhar"><input type="checkbox" class="switch" data-watch="${esc(g.id)}" ${g.watched ? 'checked' : ''}><small>Acompanhar</small></label>
        </div>`).join('')
      : `<p class="muted">${groups.length ? 'Nenhum grupo com esse nome.' : 'Nenhum grupo encontrado.'}</p>`
  }
  const load = async refresh => {
    try {
      const watched = await api(`/instances/${enc(name)}/groups/watched`)
      if (inst.status === 'open') {
        groups = await api(`/instances/${enc(name)}/groups${refresh ? '?refresh=true' : ''}`)
        // acompanhados de que o número saiu continuam na lista, para dar para desmarcar
        for (const w of watched) if (!groups.some(g => g.id === w.id)) groups.push({ ...w, watched: true, gone: true })
      } else {
        groups = watched.map(w => ({ ...w, watched: true }))
        toast('Conexão desligada: mostrando só os grupos acompanhados')
      }
      render()
    } catch (err) {
      const box = $('#gr-list')
      if (box) box.innerHTML = `<p class="error">${esc(err.message)}</p>`
    }
  }
  $('#gr-search').addEventListener('input', render)
  $('#gr-refresh').addEventListener('click', () => load(true))
  pane.querySelector('input[name="onlyWatchedGroups"]').addEventListener('change', async e => {
    try {
      await api(`/instances/${enc(name)}`, { method: 'PATCH', body: { onlyWatchedGroups: e.target.checked } })
      inst.onlyWatchedGroups = e.target.checked
      toast(e.target.checked ? 'Eventos só com os grupos acompanhados' : 'Eventos com todas as conversas')
    } catch (err) {
      e.target.checked = !e.target.checked
      toast(err.message)
    }
  })
  $('#gr-list').addEventListener('click', async e => {
    const b = e.target.closest('[data-copy]')
    if (!b) return
    try {
      await navigator.clipboard.writeText(b.dataset.copy)
      toast('ID copiado')
    } catch {
      toast(b.dataset.copy)
    }
  })
  $('#gr-list').addEventListener('change', async e => {
    const jid = e.target.dataset.watch
    if (!jid) return
    const g = groups.find(x => x.id === jid)
    try {
      if (e.target.checked) await api(`/instances/${enc(name)}/groups/watched/${enc(jid)}`, { method: 'PUT', body: { subject: g?.subject } })
      else await api(`/instances/${enc(name)}/groups/watched/${enc(jid)}`, { method: 'DELETE' })
      if (g) g.watched = e.target.checked
      toast(e.target.checked ? `Acompanhando "${g?.subject || jid}"` : 'Grupo desmarcado')
    } catch (err) {
      e.target.checked = !e.target.checked
      toast(err.message)
    }
  })
  load(false)
}

// --- Conversas › Status (stories) ---

const STATUS_COLORS = ['#128c7e', '#075e54', '#25d366', '#2563eb', '#7c3aed', '#db2777', '#ea580c', '#ca8a04', '#334155', '#111827']
const STATUS_FONTS = [[0, 'Padrão'], [1, 'Serifa'], [2, 'Cursiva'], [3, 'À mão'], [4, 'Condensada'], [5, 'Pesada']]
const STATUS_KINDS = { text: ['Texto', 'chat'], image: ['Imagem', 'image'], video: ['Vídeo', 'play'], audio: ['Áudio', 'zap'] }

async function tabStatus(inst, pane) {
  const n = enc(inst.name)
  const s = await api(`/instances/${n}/settings`)
  const head = paneHead('Status', 'Poste status (stories) neste número: texto com fundo colorido, foto, vídeo ou áudio de voz. Aparece para os seus contatos, igual a postar pelo celular.')
  if (!s.statusEnabled) {
    pane.innerHTML = `${head}
      <div class="card center-card">${momo('dormindo', 76)}
        <p><b>Postar status está desligado nesta instância.</b></p>
        ${hint('Fica desligado por padrão para ninguém postar sem querer. Ligando, a aba e a rota <code>/message/sendStatus</code> passam a funcionar.')}
        <button id="st-enable">${icon('story')}Ligar postar status</button></div>`
    $('#st-enable').addEventListener('click', async e => {
      e.target.disabled = true
      try {
        await api(`/instances/${n}/settings`, { method: 'PUT', body: { statusEnabled: true } })
        tabStatus(inst, pane)
      } catch (err) {
        toast(err.message)
        e.target.disabled = false
      }
    })
    return
  }
  const st = { type: 'text', color: STATUS_COLORS[0], font: 0, audience: 'all' }
  pane.innerHTML = `${head}
    <div class="status-layout">
      <form class="card" id="st-form">
        <div class="seg seg-wide" id="st-type">${Object.entries(STATUS_KINDS).map(([k, [l, ic]]) => `<button type="button" data-val="${k}" class="${k === 'text' ? 'on' : ''}">${icon(ic)}${l}</button>`).join('')}</div>
        <div id="st-text">
          <label class="field"><span>Texto</span><textarea name="content" rows="3" maxlength="700" placeholder="Bom dia! Hoje tem promoção até as 18h 🎉"></textarea></label>
          <div class="field"><span>Cor de fundo</span><div class="swatches">${STATUS_COLORS.map((c, i) => `<button type="button" class="swatch ${i ? '' : 'on'}" data-color="${c}" style="background:${c}" aria-label="Cor ${c}"></button>`).join('')}</div></div>
          <label class="field"><span>Fonte</span><select name="font">${STATUS_FONTS.map(([v, l]) => `<option value="${v}">${l}</option>`).join('')}</select></label>
        </div>
        <div id="st-media" hidden>
          <label class="field"><span>Arquivo (URL)</span><input name="media" type="url" inputmode="url" placeholder="https://site.com/oferta.jpg">
            ${hint('Link direto do arquivo (ou base64 pela API). Áudio precisa ser OGG/Opus para tocar como gravado na hora.')}</label>
          <label class="field" id="st-caption"><span>Legenda <span class="opt">(opcional)</span></span><input name="caption" maxlength="700"></label>
        </div>
        <div class="field"><span>Quem vê</span>
          <div class="seg" id="st-aud"><button type="button" data-val="all" class="on">Todos os contatos</button><button type="button" data-val="list">Só alguns números</button></div>
          <textarea name="list" rows="2" placeholder="5511999990000, um por linha" hidden></textarea>
          ${hint(`"Todos" = contatos salvos e conversas deste número (até ${fmtNum(info?.statusMaxRecipients || 2000)}). Cada pessoa recebe uma cópia: listas grandes demoram um pouco mais.`)}</div>
        ${hint('Para o número não ser marcado como robô: poucos status por dia, com conteúdo variado, nada de disparo em sequência.')}
        <div id="st-result"></div>
        <div class="row-end"><button type="submit">${icon('send')}Postar status</button></div>
      </form>
      <div class="status-side">
        <div class="phone"><div class="phone-screen" id="st-preview"></div></div>
      </div>
    </div>
    <div class="card"><div class="card-title">${icon('clock')}<b>Postados recentemente</b></div><div id="st-history"><p class="muted">Carregando…</p></div></div>`
  const form = $('#st-form')
  const preview = () => {
    const box = $('#st-preview')
    if (st.type === 'text') {
      box.style.background = st.color
      box.className = `phone-screen font-${st.font}`
      box.innerHTML = `<p>${esc(form.content.value || 'Seu status aparece assim')}</p>`
    } else {
      box.style.background = '#111'
      box.className = 'phone-screen'
      const url = form.media.value.trim()
      const media = st.type === 'image' && /^https?:\/\//.test(url) ? `<img src="${esc(url)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()">` : `<span class="phone-ic">${icon(STATUS_KINDS[st.type][1])}</span>`
      box.innerHTML = `${media}${form.caption.value && st.type !== 'audio' ? `<p class="cap">${esc(form.caption.value)}</p>` : ''}`
    }
  }
  const segs = (id, fn) => $(id).addEventListener('click', e => {
    const b = e.target.closest('button[data-val]')
    if (!b) return
    for (const x of $$('button', $(id))) x.classList.toggle('on', x === b)
    fn(b.dataset.val)
    preview()
  })
  segs('#st-type', v => {
    st.type = v
    $('#st-text').hidden = v !== 'text'
    $('#st-media').hidden = v === 'text'
    $('#st-caption').hidden = v === 'audio'
  })
  segs('#st-aud', v => { st.audience = v; form.list.hidden = v !== 'list' })
  form.addEventListener('click', e => {
    const c = e.target.closest('[data-color]')
    if (!c) return
    st.color = c.dataset.color
    for (const x of $$('[data-color]', form)) x.classList.toggle('on', x === c)
    preview()
  })
  form.addEventListener('input', e => { if (e.target.name === 'font') st.font = Number(e.target.value); preview() })
  form.addEventListener('change', e => { if (e.target.name === 'font') { st.font = Number(e.target.value); preview() } })
  preview()
  const loadHistory = async () => {
    const rows = await api(`/instances/${n}/status`)
    $('#st-history').innerHTML = rows.length ? `<div class="list">${rows.map(r => `<div class="list-row">
        <span class="st-dot" style="background:${esc(r.background_color || 'var(--surface-2)')}">${r.type === 'text' ? '' : icon(STATUS_KINDS[r.type]?.[1] || 'image')}</span>
        <span class="grow"><b>${esc(r.text || STATUS_KINDS[r.type]?.[0] || r.type)}</b><small class="hint">${fmtNum(r.recipients)} contatos · ${fmtTime(r.created_at)}</small></span></div>`).join('')}</div>`
      : '<p class="muted">Nenhum status postado por aqui ainda.</p>'
  }
  loadHistory().catch(err => ($('#st-history').innerHTML = `<p class="error">${esc(err.message)}</p>`))
  onSubmit(form, async () => {
    const body = { type: st.type, allContacts: st.audience === 'all' }
    if (st.audience === 'list') body.statusJidList = form.list.value.split(/[\n,;]/).map(x => x.trim()).filter(Boolean)
    if (st.type === 'text') Object.assign(body, { content: form.content.value.trim(), backgroundColor: st.color, font: st.font })
    else Object.assign(body, { content: form.media.value.trim(), caption: form.caption.value.trim() || undefined })
    if (!body.content) throw new Error(st.type === 'text' ? 'Escreva o texto do status' : 'Informe o link do arquivo')
    $('#st-result').innerHTML = '<p class="muted">Postando no ritmo humano…</p>'
    try {
      const r = await api(`/instances/${n}/status`, { method: 'POST', body })
      $('#st-result').innerHTML = resultBox(true, `Status postado para ${fmtNum(r.recipients)} contatos${r.truncated ? ' (lista cortada no limite do servidor)' : ''}.`)
      form.content.value = ''
      preview()
      loadHistory().catch(() => {})
    } catch (err) {
      $('#st-result').innerHTML = resultBox(false, err.message)
    }
  })
}

const TAB_RENDER = {
  dashboard: tabDashboard,
  comportamento: tabComportamento,
  proxy: tabProxy,
  webhook: (i, p) => tabEvents('webhook', i, p),
  websocket: (i, p) => tabEvents('websocket', i, p),
  rabbitmq: (i, p) => tabEvents('rabbitmq', i, p),
  chatwoot: tabChatwoot,
  chat: tabChat,
  grupos: tabGroups,
  status: tabStatus,
  ...Object.fromEntries(['typebot', 'openai', 'dify', 'flowise', 'n8n', 'evolutionBot'].map(t => [t, (i, p) => tabBots(t, i, p)]))
}

// --- guia ---

function renderGuide() {
  const base = location.origin
  const events = info?.events || {}
  const sections = [
    ['Começando em 3 passos', `
      <ol class="steps" style="color:inherit">
        <li>Em <b>Instâncias</b>, toque em <b>+ Instância</b> e dê um nome (ex.: <code>vendas</code>).</li>
        <li>No celular do número: WhatsApp › Aparelhos conectados › Conectar um aparelho, e leia o QR do <b>Dashboard</b>.</li>
        <li>Pronto. Ligue um <b>Webhook</b> (Eventos) para receber as mensagens, ou um bot em <b>Integrações</b>.</li>
      </ol>`],
    ['O que significa cada status', `<table>${Object.entries(STATUS).map(([k, s]) => `<tr><td><span class="status st-${k}">${s.label}</span></td><td>${s.desc}</td></tr>`).join('')}</table>`],
    ['As abas de uma instância', `<table>
        <tr><td><b>Dashboard</b></td><td>Status, QR code, número, contadores, token da instância e teste de envio.</td></tr>
        <tr><td><b>Comportamento</b></td><td>Rejeitar ligações, ignorar grupos, sempre online, marcar como lida, ver e postar status, histórico completo e o <b>ritmo humano</b> (rápido, natural ou calmo, ou cada tempo à mão).</td></tr>
        <tr><td><b>Proxy</b></td><td>Sair por outro IP (HTTP ou SOCKS), com botão de teste.</td></tr>
        <tr><td><b>Webhook</b></td><td>Avisa uma URL a cada evento. "Por eventos" separa uma URL por evento; "Base64" manda as mídias junto.</td></tr>
        <tr><td><b>WebSocket</b></td><td>Os mesmos eventos por uma conexão aberta em <code>/ws</code>.</td></tr>
        <tr><td><b>RabbitMQ</b></td><td>Os mesmos eventos numa fila (precisa de <code>RABBITMQ_URI</code> na stack).</td></tr>
        <tr><td><b>Integrações</b></td><td>Typebot, Chatwoot, OpenAI, Dify, Flowise, n8n e Bot HTTP. Os bots usam o envio humano do Ballys.</td></tr>
        <tr><td><b>Chat</b></td><td>As conversas salvas, para ler e responder pelo painel.</td></tr>
        <tr><td><b>Status</b></td><td>Posta status (stories): texto com fundo colorido, foto, vídeo ou áudio, com prévia de como fica no celular. Liga em Comportamento › Postar status.</td></tr>
        <tr><td><b>Grupos</b></td><td>Todos os grupos com o ID para copiar e a chave Acompanhar.</td></tr>
      </table>`],
    ['Bots: como funcionam', `
      <ul>
        <li><b>Gatilho</b>: palavra-chave (contém, igual, começa, termina, regex), todas as conversas, ou manual.</li>
        <li><b>Sessão</b>: a conversa fica com o bot até encerrar (palavra de saída, tempo parado, ou fim do fluxo).</li>
        <li><b>Juntar mensagens</b>: espera o cliente parar de digitar e manda tudo de uma vez ao bot.</li>
        <li><b>Pausar quando eu responder</b>: se você responder pelo celular, o bot sai da conversa (veja em Sessões para reativar).</li>
        <li>As respostas saem como uma pessoa: fila, "digitando..." e quebra em parágrafos.</li>
      </ul>`],
    ['Eventos', `<table>${Object.entries(events).map(([k, d]) => `<tr><td><code>${esc(k)}</code></td><td>${esc(d)}</td></tr>`).join('')}</table>
      <p class="hint">Exemplo do JSON de uma mensagem recebida (mesmo formato da Evolution, com campos extras do Ballys):</p><pre>${esc(payloadExample('vendas'))}</pre>`],
    ['API compatível com a Evolution', `
      <p>As rotas seguem a Evolution API v2, então o nó da Evolution no n8n e integrações prontas funcionam trocando só a URL. Use a API key global ou o token da instância no cabeçalho <code>apikey</code>.</p>
      <pre>curl -X POST ${esc(base)}/message/sendText/vendas \\
  -H "apikey: TOKEN" -H "content-type: application/json" \\
  -d '{"number":"5511999990000","text":"Olá!"}'</pre>
      <table>
        <tr><td><code>/instance/*</code></td><td>create, fetchInstances, connect, connectionState, restart, logout, delete, setPresence</td></tr>
        <tr><td><code>/message/*</code></td><td>sendText, sendMedia, sendWhatsAppAudio, sendSticker, sendLocation, sendContact, sendPoll, sendReaction</td></tr>
        <tr><td><code>/chat/*</code></td><td>whatsappNumbers, markMessageAsRead, archiveChat, findChats, findContacts, findMessages, sendPresence, getBase64FromMediaMessage…</td></tr>
        <tr><td><code>/group/*</code></td><td>create, fetchAllGroups, participants, updateParticipant, inviteCode, leaveGroup…</td></tr>
        <tr><td><code>/webhook</code> <code>/websocket</code> <code>/rabbitmq</code> <code>/settings</code> <code>/proxy</code></td><td>set e find</td></tr>
        <tr><td><code>/typebot</code> <code>/openai</code> <code>/dify</code> <code>/flowise</code> <code>/n8n</code> <code>/evolutionBot</code> <code>/chatwoot</code></td><td>create, find, update, delete, changeStatus, fetchSessions</td></tr>
        <tr><td><code>/api/instances/*</code></td><td>a API simples do Ballys (a que este painel usa) continua valendo</td></tr>
        <tr><td><code>GET /health</code></td><td>saúde do servidor (sem chave), para monitoramento</td></tr>
      </table>`],
    ['Cuidados para o número não cair', `
      <p>O Ballys já envia como uma pessoa: fila de uma mensagem por vez, tempo de reação, marca como lido, mostra "digitando..." ou "gravando áudio..." e só fica online enquanto envia. Os valores ativos estão em <a href="#/ajustes">Ajustes › Este servidor</a>; detalhes em <code>docs/anti-banimento.md</code>.</p>
      <ul>
        <li>Contato novo é o maior risco: há um teto diário (<code>NEW_CONTACTS_PER_DAY</code>). Em número novo, comece com 10 a 20.</li>
        <li>Deixe <b>Sempre online</b> desligado e <b>Marcar como lidas</b> ligado.</li>
        <li>Muitos números na mesma VM? Use um <b>Proxy</b> diferente em cada um.</li>
        <li>Áudio de voz: mande OGG/Opus pelo <code>sendWhatsAppAudio</code>.</li>
        <li>Evite disparo em massa e mensagens idênticas em sequência.</li>
        <li>Use <b>Reiniciar</b> antes de <b>Deslogar</b>: deslogar obriga a parear de novo.</li>
      </ul>`],
    ['Glossário', `<table>
        <tr><td><b>Instância</b></td><td>Um número de WhatsApp ligado ao Ballys (o nome da Evolution para "conexão").</td></tr>
        <tr><td><b>Token</b></td><td>A senha de uma instância só. A API key global vê e cria todas.</td></tr>
        <tr><td><b>Sessão</b></td><td>As chaves que mantêm o número logado, no Postgres. Reiniciar o servidor não pede QR de novo.</td></tr>
        <tr><td><b>Webhook</b></td><td>Um endereço que recebe, na hora, cada mensagem e mudança de status.</td></tr>
        <tr><td><b>JID</b></td><td>O "endereço" de um contato, como <code>5511999990000@s.whatsapp.net</code>. Grupos terminam em <code>@g.us</code>.</td></tr>
        <tr><td><b>PTT</b></td><td>"Push to talk": o áudio que chega como gravado na hora.</td></tr>
      </table>`],
    ['Instalar no celular', `
      <ul>
        <li><b>Android (Chrome):</b> menu ⋮ › <b>Instalar app</b> (ou o botão "Instalar app" no topo).</li>
        <li><b>iPhone (Safari):</b> Compartilhar › <b>Adicionar à Tela de Início</b>.</li>
      </ul>
      <p class="hint">Abre em tela cheia, como um aplicativo. A chave fica salva só no aparelho.</p>`]
  ]
  $('#view').innerHTML = `<section class="view">
    <div class="view-head"><div><h1>Guia</h1><p class="muted">Para que serve cada coisa do Ballys, explicado pelo Momo.</p></div></div>
    <div class="guide">${momoBox('oi', 'Oi! Eu sou o <b>Momo</b>. Fico de olho nos seus números e explico cada parte do Ballys. Comece pelos 3 passos; o resto você consulta quando precisar.')}
    ${sections.map(([t, b], i) => `<details ${i === 0 ? 'open' : ''}><summary>${t}</summary><div class="body">${b}</div></details>`).join('')}</div></section>`
}

// proteção contra banimento: valores vêm das variáveis de ambiente (docs/anti-banimento.md)
const sec = ms => `${(ms / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}s`
const yn = v => (v ? 'sim' : 'não')
function antiBanTable({ humanize: h, rateLimit: r }) {
  const row = (label, value, env, desc) => `<tr><td class="muted">${label}</td><td>${value} <span class="hint">(<code>${env}</code>: ${desc})</span></td></tr>`
  return `<p style="margin-top:12px"><b>Proteção contra banimento</b></p>
    ${hint('Cada envio imita uma pessoa: abre a conversa, lê, mostra "digitando..." e respeita um ritmo. Um envio leva de 3 a 15 segundos de propósito.')}
    <table><tbody>
      ${row('Comportamento humano', yn(h.enabled), 'HUMANIZE', 'digitando/gravando e tempo de reação')}
      ${row('Tempo de reação', `${sec(h.reactionMinMs)} a ${sec(h.reactionMaxMs)}`, 'REACTION_MIN_MS / MAX', 'espera antes de começar a digitar')}
      ${row('"digitando..."', `${h.typingCharsPerSec} letras/s, ${sec(h.typingMinMs)} a ${sec(h.typingMaxMs)}`, 'TYPING_*', 'proporcional ao tamanho do texto')}
      ${row('"gravando áudio..."', `${sec(h.recordingMinMs)} a ${sec(h.recordingMaxMs)}`, 'RECORDING_*', 'quando o áudio não informa a duração')}
      ${row('Ler antes de responder', yn(h.readBeforeReply), 'READ_BEFORE_REPLY', 'tiques azuis antes da resposta')}
      ${row('Ler ao receber', h.autoRead ? `sim, após ${sec(h.autoReadMinMs)} a ${sec(h.autoReadMaxMs)}` : 'não', 'AUTO_READ', 'padrão de "Marcar como lidas" nas instâncias novas')}
      ${row('Volta para offline', `após ${sec(h.offlineAfterMs)} parado`, 'OFFLINE_AFTER_MS', 'online só enquanto envia')}
      ${row('Intervalo entre envios', `mín. ${sec(r.minIntervalMs)}`, 'SEND_MIN_INTERVAL_MS', 'por instância')}
      ${row('Limite de envios', `${r.perMinute}/min, ${r.perHour}/hora`, 'SEND_PER_MINUTE / HOUR', 'acima disso a mensagem espera a vez')}
      ${row('Contatos novos por dia', r.newContactsPerDay || 'sem limite', 'NEW_CONTACTS_PER_DAY', 'primeira mensagem para quem nunca conversou; o maior risco')}
      ${row('Fila máxima', r.maxQueue, 'SEND_MAX_QUEUE', 'acima disso a API responde 429')}
    </tbody></table>`
}

// --- ajustes ---

const seg = (key, options) => `<div class="seg" data-key="${key}">${options.map(([v, l]) => `<button type="button" data-val="${v}" class="${String(prefs[key]) === String(v) ? 'on' : ''}">${l}</button>`).join('')}</div>`

function renderSettings() {
  const i = info
  $('#view').innerHTML = `<section class="view">
    <div class="view-head"><div><h1>Ajustes</h1><p class="muted">Personalize o painel. Fica salvo só neste aparelho.</p></div></div>
    <div class="settings" id="settings">
    <div class="set"><div class="set-head"><b>Tema</b>${seg('theme', [['auto', 'Automático'], ['light', 'Claro'], ['dark', 'Escuro']])}</div>
      ${hint('Automático segue o modo do celular ou computador.')}</div>
    <div class="set"><div class="set-head"><b>Cor de destaque</b></div>
      <div class="swatches">${ACCENTS.map(c => `<button type="button" class="swatch ${prefs.accent === c ? 'on' : ''}" data-accent="${c}" style="background:${c}" aria-label="Cor ${c}"></button>`).join('')}
        <label class="swatch" style="background:conic-gradient(red,yellow,lime,cyan,blue,magenta,red);cursor:pointer" title="Outra cor"><input type="color" id="accent-custom" value="${esc(prefs.accent)}" style="opacity:0;width:0;height:0;padding:0;border:0"></label></div></div>
    <div class="set"><div class="set-head"><b>Densidade</b>${seg('density', [['comfortable', 'Confortável'], ['compact', 'Compacta']])}</div>
      ${hint('Compacta cabe mais coisa na tela.')}</div>
    <div class="set"><div class="set-head"><b>Mostrar o Momo e as explicações</b><input type="checkbox" class="switch" id="hints-toggle" ${prefs.hints ? 'checked' : ''}></div>
      ${hint('Os avisos do Momo e os textos cinza que explicam cada campo. Desligue quando já conhecer o painel.')}</div>
    <div class="set"><div class="set-head"><b>Atualização automática</b>${seg('poll', [[3, '3s'], [5, '5s'], [15, '15s'], [0, 'Off']])}</div>
      ${hint('De quanto em quanto tempo o status é recarregado. Pausa sozinho com o app em segundo plano.')}</div>
    <div class="set"><label class="field"><b style="font-size:14px">Nome do painel</b><input id="brand-input" maxlength="30" value="${esc(prefs.brand)}"></label>
      ${hint('Aparece no topo e na aba do navegador. Útil se você tem mais de um servidor.')}</div>
    ${i ? `<div class="set"><div class="set-head"><b>Este servidor</b></div>
      <table><tbody>
        <tr><td class="muted">Acesso</td><td>${i.auth === 'global' ? 'API key global (todas as instâncias)' : 'token de uma instância'}</td></tr>
        <tr><td class="muted">Endereço público</td><td>${i.publicUrl ? `<code>${esc(i.publicUrl)}</code>` : 'não definido'} <span class="hint">(<code>PUBLIC_URL</code>: links de mídia no webhook e Chatwoot)</span></td></tr>
        <tr><td class="muted">Nome no celular</td><td><code>${esc(i.browserName)}</code> <span class="hint">(como aparece em Aparelhos conectados)</span></td></tr>
        <tr><td class="muted">Salvar mensagens</td><td>${yn(i.storeMessages)} <span class="hint">(<code>STORE_MESSAGES</code>: guarda no Postgres para o Chat e o Chatwoot)</span></td></tr>
        <tr><td class="muted">Webhook global</td><td>${i.webhook.global ? 'ativo' : 'não'}${i.webhook.tokenSet ? ', com token' : ''} <span class="hint">(<code>WEBHOOK_URL</code>)</span></td></tr>
        <tr><td class="muted">RabbitMQ</td><td>${i.rabbitmq.configured ? `exchange <code>${esc(i.rabbitmq.exchange)}</code>` : 'não configurado'} <span class="hint">(<code>RABBITMQ_URI</code>)</span></td></tr>
        <tr><td class="muted">Tentativas de QR</td><td>${esc(i.qrMaxAttempts)} <span class="hint">(<code>QR_MAX_ATTEMPTS</code>)</span></td></tr>
      </tbody></table>
      ${i.humanize ? antiBanTable(i) : ''}
      ${hint('Estes valores vêm das variáveis de ambiente da stack; mude lá e reinicie o serviço.')}</div>` : ''}
    <div class="set"><div class="set-head"><b>Sessão</b><button type="button" class="danger small" id="btn-logout-panel">Sair do painel</button></div>
      ${hint('Apaga a chave deste aparelho. As instâncias continuam funcionando no servidor.')}</div>
    <button type="button" class="ghost" id="prefs-reset">Restaurar aparência padrão</button>
    </div></section>`

  const root = $('#settings')
  root.querySelectorAll('.seg').forEach(s => s.addEventListener('click', e => {
    const b = e.target.closest('button[data-val]')
    if (!b) return
    const v = s.dataset.key === 'poll' ? Number(b.dataset.val) : b.dataset.val
    savePrefs({ [s.dataset.key]: v })
    s.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b))
  }))
  root.querySelectorAll('[data-accent]').forEach(b => b.addEventListener('click', () => { savePrefs({ accent: b.dataset.accent }); renderSettings() }))
  $('#accent-custom').addEventListener('change', e => { savePrefs({ accent: e.target.value }); renderSettings() })
  $('#hints-toggle').addEventListener('change', e => savePrefs({ hints: e.target.checked }))
  $('#brand-input').addEventListener('input', e => savePrefs({ brand: e.target.value.trim() || 'Ballys' }))
  $('#btn-logout-panel').addEventListener('click', logoutPanel)
  $('#prefs-reset').addEventListener('click', () => { savePrefs({ ...DEFAULT_PREFS }); renderSettings() })
}

// --- PWA: instalação, offline e service worker ---

let installEvent = null
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault()
  installEvent = e
  $('#btn-install').hidden = false
})
$('#btn-install').addEventListener('click', async () => {
  if (!installEvent) return
  installEvent.prompt()
  await installEvent.userChoice.catch(() => {})
  installEvent = null
  $('#btn-install').hidden = true
})
window.addEventListener('appinstalled', () => ($('#btn-install').hidden = true))

const updateOnline = () => ($('#offline').hidden = navigator.onLine)
window.addEventListener('online', () => { updateOnline(); apiKey && tick().catch(() => {}) })
window.addEventListener('offline', updateOnline)
updateOnline()

// volta para o app depois de um tempo em segundo plano: atualiza na hora
document.addEventListener('visibilitychange', () => { if (!document.hidden && apiKey && info) tick().catch(() => {}) })

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {})

applyPrefs()
if (apiKey) showPanel().catch(() => showLogin())
else showLogin()
