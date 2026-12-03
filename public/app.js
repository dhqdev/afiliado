// Painel Afiliado: JS puro, sem build, no visual do Planejai (menu lateral ligado à barra de cima, Bolinho no canto,
// barra de baixo no celular). Cada campo com a explicação do que faz. A chave e as preferências ficam só no navegador (localStorage).
// As telas da plataforma de afiliados (Início, Ofertas, Automação, Métricas) ficam em afiliados.js.
/* global AF_ICONS, AUTO_SECTIONS, renderOverview, updateOverview, renderOffers, paintOfferKpis, loadOffers, afState, renderAutomation, tabMetricas, bolinho, renderFlow, renderRodizio, updateRodizio,
   applyMarca, renderClientes, renderVenda, renderAssinatura, renderCupons, openParticipantes */
/* exported currentNum, noNumber, saveBadge, updateCard, tabComportamento, tabEvents, tabGroups, tabStatus, numFilter, refreshAutos, autos, numRole, paintNumPicker, setSession */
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

// aparência fixa (roxo do Bolinho, nome "Afiliado"); no aparelho ficam só o tema, as explicações, o boné e a atualização
const DEFAULT_PREFS = { v: 3, theme: 'auto', hints: true, hat: true, poll: 5 }

let prefs = { ...DEFAULT_PREFS }
try {
  const { theme, hints, hat, poll } = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}')
  prefs = { ...DEFAULT_PREFS, ...Object.fromEntries(Object.entries({ theme, hints, hat, poll }).filter(([, v]) => v !== undefined)) }
} catch {}
let apiKey = ''
try { apiKey = localStorage.getItem(KEY) || '' } catch {}
let instances = []
let info = null
let pollTimer = null
let paneTimer = null
let modalTimer = null
let route = { view: 'instances' }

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
  // cliente com a assinatura vencida tentou mudar algo: leva para a tela de pagamento
  if (res.status === 402) {
    if (info) info.vencido = true
    if (!location.hash.startsWith('#/assinatura')) location.hash = '#/assinatura'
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
  ...AF_ICONS,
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
  nodes: 'M3 6h6v5H3zM15 13h6v5h-6zM9 8.5h3a2 2 0 0 1 2 2v3a2 2 0 0 0 2 2M15 3h6v5h-6zM12 5.5h3',
  flow: 'M6 3v6M6 15v6M18 9v6M6 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 3a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM9 12h6',
  spark: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6',
  cube: 'm12 3 8 4.5v9L12 21l-8-4.5v-9zM12 12l8-4.5M12 12v9M12 12 4 7.5',
  code: 'm16 18 6-6-6-6M8 6l-6 6 6 6',
  headset: 'M3 14v-2a9 9 0 0 1 18 0v2M21 14v3a2 2 0 0 1-2 2h-1v-6h3zM3 14v3a2 2 0 0 0 2 2h1v-6H3z',
  check: 'M20 6 9 17l-5-5',
  play: 'M7 4v16l13-8z',
  story: 'M12 3a9 9 0 0 1 7.8 4.5M20.6 9.6a9 9 0 0 1-.7 6.9M17.8 19.2A9 9 0 0 1 12 21M9.2 20.6a9 9 0 0 1-5.6-5.2M3.2 10.2A9 9 0 0 1 8.6 3.7M12 8v8M8 12h8',
  clock: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 7v5l3 2',
  image: 'M4 5h16v14H4zM4 15l4-4 5 5 3-3 4 4M15.5 9.5h.01',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.7M12 17h.01',
  grid: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  moon: 'M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5z',
  sun: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4',
  phone: 'M8 2.5h8a2 2 0 0 1 2 2v15a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2v-15a2 2 0 0 1 2-2zM11 18.5h2',
  ext: 'M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
  download: 'M12 4v11M7 10l5 5 5-5M5 20h14',
  rotate: 'M4 12a8 8 0 0 1 13.7-5.7L20 8.6M20 3.6v5h-5M20 12a8 8 0 0 1-13.7 5.7L4 15.4M4 20.4v-5h5',
  ticket: 'M3 7a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v3a2 2 0 0 0 0 4v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3a2 2 0 0 0 0-4zM14 5v2M14 11v2M14 17v2'
}
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[name] || ICON.chevron}"/></svg>`

// fala do Bolinho (o mascote do Planejai, em bolinho.js) no topo das telas
const momoBox = (mood, html) => `<div class="momo-say">${bolinho(mood, 46)}<p>${html}</p></div>`

// o que o Bolinho diz no topo da lista, conforme o estado dos números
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
// acesso à plataforma: o dono (global) e os clientes do white label; isAdmin = só o dono
const isGlobal = () => info?.auth !== 'instance'
const isAdmin = () => info?.auth === 'global'
const isCliente = () => info?.auth === 'cliente'
const fmtNum = n => Number(n || 0).toLocaleString('pt-BR')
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

const darkNow = () => document.documentElement.dataset.theme === 'dark' || (!document.documentElement.dataset.theme && matchMedia('(prefers-color-scheme: dark)').matches)

function applyPrefs() {
  const d = document.documentElement
  if (prefs.theme === 'auto') delete d.dataset.theme
  else d.dataset.theme = prefs.theme
  if (prefs.hints) delete d.dataset.hints
  else d.dataset.hints = 'off'
  if (prefs.hat) delete d.dataset.bolinhoHat
  else d.dataset.bolinhoHat = 'off'
  document.querySelector('meta[name="theme-color"]').content = darkNow() ? '#111111' : '#fafafa'
  document.title = 'Afiliado'
  for (const b of $$('[data-theme-toggle]')) {
    b.innerHTML = icon(darkNow() ? 'sun' : 'moon')
    b.title = darkNow() ? 'Tema claro' : 'Tema escuro'
  }
  paintMascots()
}

/** O Bolinho da barra de cima (notebook e celular): toque nele leva ao Início. */
function paintMascots() {
  $('#frame-mascote').innerHTML = bolinho('idle', 62, { crop: true })
  $('#top-mascote').innerHTML = bolinho('idle', 44, { crop: true })
}

/** Troca claro/escuro na hora (o automático passa a ser o contrário do que está na tela). */
function toggleTheme() {
  savePrefs({ theme: darkNow() ? 'light' : 'dark' })
  if (route.view === 'settings') renderSettings()
}
$$('[data-theme-toggle]').forEach(b => b.addEventListener('click', toggleTheme))

function savePrefs(patch) {
  prefs = { ...prefs, ...patch }
  try { localStorage.setItem(PREFS_KEY, JSON.stringify(prefs)) } catch {}
  applyPrefs()
  if ('poll' in patch) startPolling()
}

// --- login e navegação (rotas no #: #/, #/i/<nome>/<aba>, #/guia, #/ajustes) ---

function showLogin() {
  $('#login-momo').innerHTML = bolinho('greeting', 104)
  $('#login').hidden = false
  $('#layout').hidden = true
  $('#view').innerHTML = ''
  clearInterval(pollTimer)
  clearInterval(paneTimer)
  stopLive()
}

async function showPanel() {
  $('#login').hidden = true
  $('#layout').hidden = false
  info = await api('/info')
  fetch('/api/publico/marca').then(r => r.json()).then(applyMarca).catch(() => {})
  await refreshInstances()
  paintNav()
  if (isCliente() && info.vencido) location.hash = '#/assinatura'
  // atalhos antigos do app instalado (?aba=guide, ?acao=nova)
  const params = new URLSearchParams(location.search)
  if (params.get('aba') === 'guide') location.hash = '#/guia'
  render()
  if (params.get('acao') === 'nova' && isGlobal()) openCreate()
  if (location.search) history.replaceState(null, '', `/${location.hash}`)
  startPolling()
  startLive()
  loadSystem()
}

// --- versão e botão "Atualizar" (só com a API key global) ---

let sys = null
let sysTimer = null
async function loadSystem(force = false) {
  clearTimeout(sysTimer)
  if (!isAdmin()) return
  sysTimer = setTimeout(() => loadSystem(), 30 * 60 * 1000)
  try {
    sys = await api(`/system${force ? '?refresh=1' : ''}`)
  } catch {
    return
  }
  paintFrameLinks()
  if (route.view === 'overview') paintUpdate()
  if (route.view === 'more') renderMore()
}

const shortRev = r => (r ? r.slice(0, 7) : '')
const fmtWhen = d => {
  const t = Date.parse(d)
  return Number.isNaN(t) ? '' : new Date(t).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}

/** Cartão "Atualizações" do Início: sempre o mesmo elemento, para não perder o que você digitou quando a tela repinta. */
let updEl = null
function updateCard() {
  if (!updEl) {
    updEl = document.createElement('div')
    updEl.className = 'card'
    updEl.id = 'atualizar'
    updEl.innerHTML = `<div class="card-head"><div class="card-title">${icon('download')}<b>Atualizações</b></div><span id="upd-chip"></span></div><div id="upd-body"></div>`
  }
  return updEl
}

/** Versão instalada x publicada, o botão e (no Avançado) o webhook do Portainer. */
function paintUpdate() {
  const box = $('#upd-body')
  if (!box) return
  if (!sys) {
    box.innerHTML = '<p class="muted">Conferindo a versão…</p>'
    return
  }
  const cur = sys.current
  const lat = sys.latest
  $('#upd-chip').innerHTML = sys.updateAvailable ? '<span class="status st-qr">Versão nova</span>' : sys.updateAvailable === false ? '<span class="status st-open">Em dia</span>' : ''
  box.innerHTML = `
    <div class="mini-kv"><span>Instalada</span><b>${cur.revision ? `<code>${esc(shortRev(cur.revision))}</code> ${esc(fmtWhen(cur.created))}` : 'sem a informação'}</b></div>
    <div class="mini-kv"><span>Publicada</span><b>${lat?.revision ? `<code>${esc(shortRev(lat.revision))}</code> ${esc(fmtWhen(lat.created))}` : `<span class="warn">${esc(sys.latestError || 'não consegui ler')}</span>`}</b></div>
    <div class="row-end wrap">
      <button type="button" class="ghost small" id="upd-check">${icon('restart')}Procurar</button>
      <button type="button" class="small" id="upd-go" ${sys.update.configured ? '' : 'disabled'}>${icon('download')}Atualizar agora</button>
    </div>
    <details class="adv" ${sys.update.configured ? '' : 'open'}><summary><b>Webhook do Portainer</b><span class="hint"> · ${sys.update.configured ? `${esc(sys.update.url)}${sys.update.fromEnv ? ' (da stack)' : ''}` : 'não configurado'}</span></summary>
      <form id="upd-form" class="row">
        <input name="url" type="url" placeholder="https://portainer…/api/webhooks/…" autocomplete="off" aria-label="Webhook do Portainer">
        <button type="submit" class="ghost small">Salvar</button>
      </form>
      ${hint('No Portainer: <b>Services</b> › serviço <code>…_ballys</code> › ligue <b>Service webhook</b> e copie o endereço. Quem tem o endereço consegue reiniciar o serviço, então não compartilhe.')}
    </details>`
  onSubmit($('#upd-form'), async () => {
    sys = await api('/system', { method: 'PUT', body: { updateWebhookUrl: $('#upd-form').url.value } })
    toast('Webhook salvo')
    paintUpdate()
  })
  $('#upd-check').addEventListener('click', async e => {
    e.currentTarget.disabled = true
    await loadSystem(true)
    paintUpdate()
    toast(sys?.updateAvailable ? 'Tem versão nova' : sys?.updateAvailable === false ? 'Já está na versão mais nova' : 'Não deu para comparar as versões')
  })
  $('#upd-go').addEventListener('click', runUpdate)
}

/** Pede a atualização ao Portainer e espera o servidor voltar com a versão nova para recarregar a tela. */
async function runUpdate() {
  if (!confirm('Atualizar agora? O painel e os números ficam fora por uns 30 segundos e voltam sozinhos, sem ler QR.')) return
  const before = await fetch('/health').then(r => r.json()).catch(() => ({}))
  try {
    await api('/system/update', { method: 'POST' })
  } catch (err) {
    toast(err.message)
    return
  }
  openModal('Atualizando', `<div class="empty">${bolinho('working', 88)}
    <p><b>Baixando a versão nova e reiniciando.</b></p><p class="muted" id="upd-msg">O painel volta sozinho em instantes. Pode deixar esta tela aberta.</p></div>`)
  const t0 = Date.now()
  clearInterval(modalTimer)
  modalTimer = setInterval(async () => {
    const h = await fetch('/health', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null)
    if (h && before.started && h.started !== before.started) {
      clearInterval(modalTimer)
      toast(h.revision && h.revision !== before.revision ? 'Atualizado!' : 'Reiniciado')
      setTimeout(() => location.reload(), 600)
    } else if (Date.now() - t0 > 4 * 60 * 1000) {
      clearInterval(modalTimer)
      const m = $('#upd-msg')
      if (m) m.textContent = 'O Portainer recebeu o pedido, mas o serviço ainda não reiniciou. Confira em Services › …_ballys no Portainer.'
    }
  }, 3000)
}

function startPolling() {
  clearInterval(pollTimer)
  if (prefs.poll > 0 && apiKey) pollTimer = setInterval(() => document.hidden || tick().catch(() => {}), prefs.poll * 1000)
}

// atualização periódica: só mexe no que é status (nunca em formulários que você está editando)
async function tick() {
  await refreshInstances()
  if (route.view === 'instances') updateList()
  if (route.view === 'overview') updateOverview()
  if (route.view === 'rodizio') updateRodizio().catch(() => {})
  paintFrameLinks()
  if (route.view === 'instance') {
    const inst = instances.find(i => i.name === route.name)
    if (inst) {
      updateSideHead(inst)
      updateDashboard(inst)
    }
  }
  paintSwitcher()
}

// --- tempo real: o servidor avisa quando algo muda (SSE) e o painel busca de novo o que está na tela ---

let liveCtl = null
let liveTimer = null
let liveRetry = 0
let liveStale = false
let liveDebounce = null
const livePend = new Set()

function stopLive() {
  clearTimeout(liveTimer)
  clearTimeout(liveDebounce)
  liveCtl?.abort()
  liveCtl = null
  document.documentElement.dataset.live = 'off'
}

function startLive() {
  stopLive()
  // os avisos são da plataforma de afiliados: quem entra com o token de um número fica só na atualização periódica
  if (!apiKey || !isGlobal()) return
  const ctl = new AbortController()
  liveCtl = ctl
  ;(async () => {
    try {
      const res = await fetch('/api/afiliados/eventos', { headers: { apikey: apiKey, accept: 'text/event-stream' }, signal: ctl.signal, cache: 'no-store' })
      if (!res.ok || !res.body) throw new Error(`eventos: ${res.status}`)
      liveRetry = 0
      document.documentElement.dataset.live = 'on'
      const reader = res.body.getReader()
      const dec = new TextDecoder()
      let buf = ''
      for (;;) {
        const { value, done } = await reader.read()
        if (done) break
        buf += dec.decode(value, { stream: true }).replace(/\r/g, '')
        let i
        while ((i = buf.indexOf('\n\n')) >= 0) {
          onLiveBlock(buf.slice(0, i))
          buf = buf.slice(i + 2)
        }
      }
    } catch {
      if (ctl.signal.aborted) return
    }
    if (liveCtl !== ctl) return
    document.documentElement.dataset.live = 'off'
    // caiu (rede do celular, servidor reiniciando): tenta de novo, cada vez esperando mais (até 30 s)
    liveTimer = setTimeout(startLive, Math.min(30_000, 2000 * 2 ** liveRetry++))
  })()
}

function onLiveBlock(block) {
  let ev = 'message'
  let data = ''
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) ev = line.slice(6).trim()
    else if (line.startsWith('data:')) data += line.slice(5).trim()
  }
  // reconectou depois de cair: o que mudou nesse meio tempo também aparece
  if (ev === 'pronto' && liveRetry === 0 && livePend.size === 0 && liveCtl) return queueLive(['numero', 'ofertas'])
  if (ev !== 'mudou') return
  try {
    queueLive(JSON.parse(data).map(a => a.tipo))
  } catch {}
}

function queueLive(tipos) {
  for (const t of tipos) livePend.add(t)
  clearTimeout(liveDebounce)
  liveDebounce = setTimeout(() => {
    const t = new Set(livePend)
    livePend.clear()
    liveRefresh(t).catch(() => {})
  }, 700)
}

/** Busca de novo só o que está na tela, sem mexer em formulário aberto nem em janela de oferta aberta. */
async function liveRefresh(tipos) {
  if (document.hidden) {
    liveStale = true
    return
  }
  if (tipos.has('numero')) await tick()
  else if (tipos.has('rodizio') && route.view === 'rodizio') await updateRodizio()
  if (!tipos.has('ofertas') && !tipos.has('fluxo')) return
  if ($('#modal')?.open) return
  if (route.view === 'overview') {
    afState.loadedAt = 0
    updateOverview()
  } else if (route.view === 'offers') {
    paintOfferKpis()
    const st = afState.offers
    const list = $('#of-list')
    // com "Carregar mais" aberto ou mexendo na lista, não puxa a lista de baixo da pessoa
    if (list && !list.contains(document.activeElement) && st.list.length <= 40) loadOffers(true).catch(() => {})
  } else if (route.view === 'metrics' && tipos.has('ofertas')) {
    await tick()
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.hidden || !apiKey) return
  // voltou para o app: conexão caída é refeita e o que mudou enquanto estava escondido aparece
  if (!liveCtl) startLive()
  if (liveStale) {
    liveStale = false
    queueLive(['numero', 'ofertas'])
  }
})

// --- puxar a tela para baixo para atualizar (celular e app instalado, onde não existe o do navegador) ---

function setupPullToRefresh() {
  const ind = document.createElement('div')
  ind.className = 'ptr'
  ind.setAttribute('aria-hidden', 'true')
  ind.innerHTML = '<span class="ptr-spin"></span><b>Puxe para atualizar</b>'
  document.body.append(ind)
  const LIMITE = 64
  let y0 = null
  let d = 0
  let busy = false
  const noTopo = () => ($('#main')?.scrollTop || 0) <= 0 && (document.scrollingElement?.scrollTop || 0) <= 0
  const esconde = () => {
    ind.classList.remove('on', 'pronto', 'girando')
    ind.style.transform = ''
  }
  document.addEventListener('touchstart', e => {
    if (busy || !apiKey || e.touches.length !== 1 || !noTopo()) return
    // dentro de janelas, listas, campos e do canvas do fluxo o arrastar é deles
    if (e.target.closest?.('dialog, .sel-lista, textarea, input, select, #fx-canvas, .no-ptr')) return
    y0 = e.touches[0].clientY
    d = 0
  }, { passive: true })
  document.addEventListener('touchmove', e => {
    if (y0 == null) return
    const dy = e.touches[0].clientY - y0
    if (dy <= 0 || !noTopo()) {
      y0 = null
      return esconde()
    }
    d = Math.min(dy * 0.5, 96)
    ind.classList.add('on')
    ind.classList.toggle('pronto', d >= LIMITE)
    ind.querySelector('b').textContent = d >= LIMITE ? 'Solte para atualizar' : 'Puxe para atualizar'
    ind.style.transform = `translate(-50%, ${d}px)`
  }, { passive: true })
  const solta = async () => {
    if (y0 == null) return
    y0 = null
    if (d < LIMITE) return esconde()
    busy = true
    ind.classList.add('girando')
    ind.querySelector('b').textContent = 'Atualizando…'
    try {
      await atualizarTudo()
    } finally {
      busy = false
      esconde()
    }
  }
  document.addEventListener('touchend', solta, { passive: true })
  document.addEventListener('touchcancel', () => { y0 = null; esconde() }, { passive: true })
}

/** O mesmo que fechar e abrir o app: números, tela atual, avisos em tempo real e versão nova do painel. */
async function atualizarTudo() {
  navigator.serviceWorker?.getRegistration?.().then(r => r?.update()).catch(() => {})
  if (!liveCtl) startLive()
  afState.loadedAt = 0
  await refreshInstances().catch(() => {})
  await render()
}

// abas que antes ficavam dentro de cada número e agora moram na Automação ou em Bots
const OLD_TABS = { grupos: 'grupos', status: 'status', comportamento: 'comportamento', webhook: 'webhook', websocket: 'websocket', proxy: 'comportamento' }

function parseRoute() {
  const [path, qs = ''] = location.hash.replace(/^#\/?/, '').split('?')
  const parts = path.split('/').filter(Boolean).map(p => {
    try { return decodeURIComponent(p) } catch { return p }
  })
  const query = new URLSearchParams(qs)
  const first = parts[0] || ''
  if (first === 'guia') return { view: 'guide' }
  if (first === 'ajustes') return { view: 'settings' }
  if (first === 'mais') return { view: 'more' }
  // white label: o dono vê os clientes e a marca; o cliente vê a assinatura (e só ela, se venceu)
  if (isAdmin() && first === 'clientes') return { view: 'clientes' }
  if (isAdmin() && first === 'venda') return { view: 'venda' }
  if (isCliente() && (first === 'assinatura' || info?.vencido)) return { view: 'assinatura' }
  if (first === 'i' && parts[1]) {
    // endereços antigos (#/i/<número>/<aba>): leva para onde a aba mora agora
    const tab = parts[2]
    if (tab && isGlobal()) {
      pickNum(parts[1])
      if (OLD_TABS[tab]) return { redirect: `#/automacao/${OLD_TABS[tab]}` }
      if (tab === 'openai') return { redirect: `#/bots/openai${parts[3] ? `/${enc(parts[3])}` : ''}` }
      if (tab === 'metricas') return { redirect: `#/metricas/${enc(parts[1])}` }
    }
    return { view: 'instance', name: parts[1] }
  }
  // quem entrou com o token de um número só vê os números (a plataforma precisa do acesso completo)
  if (first === 'numeros' || !isGlobal()) return { view: 'instances' }
  if (first === 'ofertas') return { view: 'offers' }
  if (first === 'cupons') return { view: 'cupons' }
  if (first === 'rodizio') return { view: 'rodizio' }
  if (first === 'metricas' && parts[1]) return { view: 'metrics', name: parts[1] }
  if (first === 'automacao') {
    if (query.get('n')) pickNum(query.get('n'))
    return { view: 'automation', sec: parts[1] || null }
  }
  if (first === 'fluxo') {
    if (query.get('n')) pickNum(query.get('n'))
    return { view: 'flow' }
  }
  if (first === 'bots') return { view: 'bots', sec: parts[1] || null, sub: parts[2] || null }
  return { view: 'overview' }
}

const href = (name, tab, sub) => `#/i/${enc(name)}${tab ? `/${tab}` : ''}${sub ? `/${enc(sub)}` : ''}`

// --- menu: trilho lateral e barra de cima (notebook), barra de baixo e "Mais" (celular) ---

/** Telas do menu. `af` = precisa do acesso completo; `rail` = só no trilho do notebook (no celular fica em "Mais"). */
const MAIN_NAV = [
  { view: 'overview', to: '#/', label: 'Início', icon: 'home', af: true },
  { view: 'offers', to: '#/ofertas', label: 'Ofertas', icon: 'tag', af: true },
  { view: 'instances', to: '#/numeros', label: 'Números', icon: 'phone' },
  { view: 'automation', to: '#/automacao', label: 'Automação', icon: 'flow', af: true },
  { view: 'rodizio', to: '#/rodizio', label: 'Rodízio', icon: 'rotate', af: true, rail: true },
  { view: 'flow', to: '#/fluxo', label: 'Fluxo', icon: 'nodes', af: true, rail: true },
  { view: 'cupons', to: '#/cupons', label: 'Cupons', icon: 'ticket', af: true, rail: true },
  { view: 'bots', to: '#/bots', label: 'Bots', icon: 'bot', af: true, rail: true, admin: true },
  { view: 'clientes', to: '#/clientes', label: 'Clientes', icon: 'users', rail: true, admin: true },
  { view: 'assinatura', to: '#/assinatura', label: 'Assinatura', icon: 'key', rail: true, cliente: true }
]
const VIEW_TITLE = { overview: 'Início', offers: 'Ofertas', instances: 'Números', automation: 'Automação', flow: 'Fluxo', cupons: 'Cupons', rodizio: 'Rodízio', bots: 'Bots', metrics: 'Métricas', guide: 'Guia', settings: 'Ajustes', more: 'Mais', clientes: 'Clientes', venda: 'Marca e venda', assinatura: 'Assinatura' }
const navItems = () => MAIN_NAV.filter(n => (!n.af || isGlobal()) && (!n.admin || isAdmin()) && (!n.cliente || isCliente()))

function paintNav() {
  const link = n => `<a href="${n.to}" data-view="${n.view}"><span class="nav-ico">${icon(n.icon)}</span><span class="label">${n.label}</span></a>`
  $('#nav').innerHTML = `${navItems().map(link).join('')}
    <span class="nav-sep" role="separator"></span>
    ${link({ view: 'guide', to: '#/guia', label: 'Guia', icon: 'help' })}
    <span class="nav-grow"></span>
    <a href="#/ajustes" data-view="settings"><span class="nav-ico nav-me">${bolinho('idle', 34, { crop: true, still: true })}</span><span class="label">Ajustes</span></a>`
  const tabs = [...navItems().filter(n => !n.rail), { view: 'more', to: '#/mais', label: 'Mais', icon: 'grid' }]
  $('#tabbar').style.setProperty('--n', tabs.length)
  $('#tabbar').innerHTML = `<span class="tab-glider" aria-hidden="true"></span>${tabs.map(n =>
    `<a href="${n.to}" class="tab" data-view="${n.view}" aria-label="${n.label}">${icon(n.icon)}<span class="tab-label">${n.label}</span></a>`).join('')}`
  paintFrameLinks()
}

/** Barra de cima do notebook: quantos números estão conectados e o atalho para ligar outro. */
function paintFrameLinks() {
  const box = $('#frame-links')
  if (!box) return
  const open = instances.filter(i => i.status === 'open').length
  const all = instances.length
  const html = `<a class="frame-link${route.view === 'instances' ? ' active' : ''}" href="#/numeros" title="Números conectados">
      <span class="live${all && open < all ? ' off' : ''}"></span><span class="label">${all ? `${open} de ${all} conectado${all > 1 ? 's' : ''}` : 'Nenhum número'}</span></a>
    ${isGlobal() ? `<a class="frame-link" href="#/numeros?novo=1" id="frame-new">${icon('plus')}<span class="label">Novo número</span></a>` : ''}
    ${isAdmin() && sys?.updateAvailable ? `<a class="frame-link frame-update" href="#/?atualizar" title="Tem versão nova do painel">${icon('download')}<span class="label">Atualizar</span></a>` : ''}`
  if (box.dataset.html !== html) {
    box.innerHTML = html
    box.dataset.html = html
  }
}

/** Acende o item da tela aberta, ajusta o título e a seta de voltar do celular. */
function markNav() {
  const v = route.view === 'instance' ? 'instances' : route.view === 'metrics' ? 'overview' : route.view === 'venda' ? 'clientes' : route.view
  for (const a of $$('#nav a, #tabbar .tab')) {
    const on = a.dataset.view === v || (a.dataset.view === 'more' && ['guide', 'settings', 'more', 'bots', 'flow', 'cupons', 'rodizio', 'clientes', 'assinatura'].includes(v))
    a.classList.toggle('active', on)
    if (on) a.setAttribute('aria-current', 'page')
    else a.removeAttribute('aria-current')
  }
  const tabs = $$('#tabbar .tab')
  const i = tabs.findIndex(t => t.classList.contains('active'))
  $('#tabbar').style.setProperty('--i', Math.max(0, i))
  // título e voltar (celular): telas abertas por "Mais" voltam para ele; uma seção volta para a lista de seções
  let title = VIEW_TITLE[route.view] || 'Início'
  let back = null
  if (route.view === 'instance') {
    title = route.name
    back = '#/numeros'
  } else if (route.view === 'metrics') {
    title = route.name
    back = '#/'
  } else if (route.view === 'automation' && route.sec) {
    title = AUTO_SECTIONS.flatMap(g => g.items).find(t => t[0] === route.sec)?.[1] || title
    back = '#/automacao'
  } else if (route.view === 'bots' && route.sec) {
    title = BOT_SECTIONS[0].items.find(t => t[0] === route.sec)?.[1] || title
    back = route.sub ? `#/bots/${route.sec}` : '#/bots'
  } else if (route.view === 'venda') back = '#/clientes'
  else if (['guide', 'settings', 'bots', 'flow', 'cupons', 'rodizio', 'clientes', 'assinatura'].includes(route.view)) back = '#/mais'
  $('#top-title').textContent = title
  $('#top-back').hidden = !back
  $('#top-mascote').hidden = !!back
  if (back) $('#top-back').setAttribute('href', back)
}

const scrollTop = () => {
  $('#main').scrollTo({ top: 0 })
  window.scrollTo({ top: 0 })
}

// --- Mais (celular): o que não cabe na barra de baixo, em blocos de cima para baixo, como a Conta do Planejai ---

function renderMore() {
  const open = instances.filter(i => i.status === 'open').length
  const tile = (attrs, ic, label, cls = '') => `<${attrs.startsWith('href') ? 'a' : 'button type="button"'} class="more-tile ${cls}" ${attrs}>${icon(ic)}<span>${label}</span></${attrs.startsWith('href') ? 'a' : 'button'}>`
  $('#view').innerHTML = `<section class="view more">
    <div class="more-card">${bolinho('greeting', 64)}<div class="who"><b>Afiliado</b>
      <small>${isAdmin() ? 'Dono da plataforma' : isCliente() ? 'Sua conta' : 'Acesso de um número'} · ${open} de ${instances.length} conectado${instances.length === 1 ? '' : 's'}</small></div></div>
    <div><h4>Painel</h4><div class="more-grid">
      ${tile('href="#/guia"', 'help', 'Guia')}
      ${tile('href="#/ajustes"', 'sliders', 'Ajustes')}
      ${tile('data-more="theme"', darkNow() ? 'sun' : 'moon', darkNow() ? 'Tema claro' : 'Tema escuro')}
      ${installEvent ? tile('data-more="install"', 'download', 'Instalar app') : ''}
    </div></div>
    ${isGlobal() ? `<div><h4>Números</h4><div class="more-grid">
      ${tile('href="#/numeros"', 'phone', 'Meus números')}
      ${tile('data-more="new"', 'plus', 'Novo número')}
      ${tile('href="#/rodizio"', 'rotate', 'Rodízio')}
      ${tile('href="#/fluxo"', 'nodes', 'Fluxo')}
      ${tile('href="#/cupons"', 'ticket', 'Cupons')}
      ${isAdmin() ? tile('href="#/bots"', 'bot', 'Bots') : ''}
      ${isAdmin() ? tile('href="#/?atualizar"', 'download', sys?.updateAvailable ? 'Atualizar <i class="dot-new"></i>' : 'Atualizar') : ''}
    </div></div>` : ''}
    ${isAdmin() ? `<div><h4>Clientes</h4><div class="more-grid">
      ${tile('href="#/clientes"', 'users', 'Clientes')}
      ${tile('href="#/venda"', 'gear', 'Marca e venda')}
    </div></div>` : ''}
    ${isCliente() ? `<div><h4>Plano</h4><div class="more-grid">${tile('href="#/assinatura"', 'key', 'Assinatura')}</div></div>` : ''}
    <div><h4>Conta</h4><div class="more-grid">${tile('data-more="logout"', 'logout', 'Sair', 'quiet')}</div></div>
  </section>`
  $('#view').querySelector('.more').addEventListener('click', async e => {
    const b = e.target.closest('[data-more]')
    if (!b) return
    const act = b.dataset.more
    if (act === 'theme') { toggleTheme(); renderMore() } else if (act === 'new') openCreate()
    else if (act === 'logout') logoutPanel()
    else if (act === 'install' && installEvent) {
      installEvent.prompt()
      await installEvent.userChoice.catch(() => {})
      installEvent = null
      renderMore()
    }
  })
}

async function render() {
  if (!apiKey) return
  flushSaves()
  const next = parseRoute()
  if (next.redirect) {
    history.replaceState(null, '', next.redirect)
    return render()
  }
  const prev = route
  route = next
  clearInterval(paneTimer)
  clearInterval(modalTimer)
  markNav()
  closeSwitcher()
  paintSwitcher()
  if (isGlobal()) refreshAutos().then(paintSwitcher)
  if (prev.view !== route.view || prev.name !== route.name) $('#main').scrollTo({ top: 0 })
  try {
    if (route.view === 'guide') renderGuide()
    else if (route.view === 'settings') renderSettings()
    else if (route.view === 'more') renderMore()
    else if (route.view === 'instance') await renderInstance(prev)
    else if (route.view === 'overview') await renderOverview()
    else if (route.view === 'offers') await renderOffers()
    else if (route.view === 'automation') await renderAutomation(prev)
    else if (route.view === 'bots') await renderBots(prev)
    else if (route.view === 'flow') await renderFlow(prev)
    else if (route.view === 'cupons') await renderCupons()
    else if (route.view === 'rodizio') await renderRodizio()
    else if (route.view === 'metrics') await renderMetrics()
    else if (route.view === 'clientes') await renderClientes()
    else if (route.view === 'venda') await renderVenda()
    else if (route.view === 'assinatura') await renderAssinatura()
    else renderInstances()
  } catch (err) {
    console.error(err)
    toast(err.message)
  }
  paintSwitcher()
}
window.addEventListener('hashchange', render)

/** Troca a sessão do painel (entrar como um cliente, ou a sessão nova depois de trocar a senha). */
async function setSession(token, { stay = false } = {}) {
  apiKey = token
  try { localStorage.setItem(KEY, apiKey) } catch {}
  if (stay) return
  closeModal()
  history.replaceState(null, '', '#/')
  await showPanel()
}

function logoutPanel() {
  apiKey = ''
  info = null
  try { localStorage.removeItem(KEY) } catch {}
  clearTimeout(sysTimer)
  $('#modal').open && $('#modal').close()
  // a próxima entrada começa no Início, não na tela em que a pessoa estava
  history.replaceState(null, '', '#/')
  showLogin()
}

// botão Sair da barra de cima (notebook e iPad)
$('#btn-logout').addEventListener('click', logoutPanel)

// login: usuário e senha da stack (PANEL_USER/PANEL_PASSWORD) viram uma sessão de 30 dias; a API key e o token
// de um número continuam valendo pelo link de baixo (e são o único jeito quando a stack não tem senha)
let loginMode = 'senha'
function paintLoginMode() {
  const key = loginMode === 'chave'
  $('#login-pass').hidden = key
  $('#login-key').hidden = !key
  $('#login-user').required = !key
  $('#login-senha').required = !key
  $('#login-key').required = key
  $('#login-alt').textContent = key ? 'Entrar com usuário e senha' : 'Entrar com a API key ou o token de um número'
  $('#login-error').hidden = true
}
fetch('/api/login').then(r => r.json()).then(d => {
  applyMarca(d.marca)
  if (!d.senha) {
    loginMode = 'chave'
    $('#login-alt').hidden = true
  }
  paintLoginMode()
}).catch(() => paintLoginMode())
$('#login-alt').addEventListener('click', () => {
  loginMode = loginMode === 'chave' ? 'senha' : 'chave'
  paintLoginMode()
  ;(loginMode === 'chave' ? $('#login-key') : $('#login-user')).focus()
})

$('#login-form').addEventListener('submit', async e => {
  e.preventDefault()
  const btn = e.submitter || $('#login-form button[type=submit]')
  btn.disabled = true
  try {
    if (loginMode === 'chave') apiKey = $('#login-key').value.trim()
    else {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ usuario: $('#login-user').value, senha: $('#login-senha').value })
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(data.error || 'não deu para entrar')
      apiKey = data.token
    }
    await api('/instances')
    try { localStorage.setItem(KEY, apiKey) } catch {}
    $('#login-error').hidden = true
    $('#login-key').value = ''
    $('#login-senha').value = ''
    await showPanel()
  } catch (err) {
    apiKey = ''
    $('#login-error').textContent = err.message === 'chave inválida' ? 'Chave ou token inválido' : err.message
    $('#login-error').hidden = false
  } finally {
    btn.disabled = false
  }
})

// --- lista de números ---

async function refreshInstances() {
  instances = await api('/instances')
}

function renderInstances() {
  $('#view').innerHTML = `
    <section class="view narrow">
      <div class="view-head">
        <div><h1>Números</h1><p id="summary" class="muted"></p></div>
        ${isGlobal() ? `<button id="btn-new">${icon('plus')}Novo número</button>` : ''}
      </div>
      <div id="momo-say"></div>
      <div id="grid" class="nlist"></div>
      <div id="empty" class="empty" hidden></div>
      ${isGlobal() && instances.length ? hint('Aqui fica só a conexão. Grupos, status do WhatsApp e o comportamento de cada número estão em <a href="#/automacao">Automação</a>; os bots, em <a href="#/bots">Bots</a>.') : ''}
    </section>`
  $('#btn-new')?.addEventListener('click', openCreate)
  $('#grid').addEventListener('click', onCardClick)
  updateList()
  // "Novo número" da barra de cima
  if (location.hash.includes('novo=1') && isGlobal()) {
    history.replaceState(null, '', '#/numeros')
    openCreate()
  }
}

function updateList() {
  const grid = $('#grid')
  if (!grid) return
  const open = instances.filter(i => i.status === 'open').length
  $('#summary').textContent = instances.length ? `${open} de ${instances.length} conectado${instances.length > 1 ? 's' : ''}` : 'Nenhum número ainda'
  const say = momoSays()
  $('#momo-say').innerHTML = say ? momoBox(say[0], say[1]) : ''
  const html = instances.map(card).join('')
  if (grid.dataset.html !== html) {
    grid.innerHTML = html
    grid.dataset.html = html
  }
  const empty = $('#empty')
  empty.hidden = instances.length > 0
  if (!instances.length) {
    empty.innerHTML = `${bolinho('thinking', 80)}<p><strong>Vamos ligar o primeiro número?</strong></p>
      <p class="muted">Crie um número, leia o QR code com o celular e eu cuido do resto: captura das ofertas, envio no ritmo humano e reconexão.</p>
      ${isGlobal() ? '<button id="btn-new-empty">Novo número</button>' : ''}`
    $('#btn-new-empty')?.addEventListener('click', openCreate)
  }
}

function avatar(i, cls = '') {
  const pic = i.profilePicUrl ? `<img src="${esc(i.profilePicUrl)}" alt="" referrerpolicy="no-referrer" loading="lazy" onerror="this.remove()">` : ''
  return `<span class="avatar ${cls}"><span>${initials(i.profileName || i.name)}</span>${pic}<span class="dot st-${esc(i.status)}"></span></span>`
}

/** Um número na lista: quem é, se está conectado e o botão que importa agora (conectar ou ver o QR). */
function card(i) {
  const st = STATUS[i.status] || { label: i.status }
  const err = i.lastError && i.status !== 'open'
  const busy = i.status === 'qr' || i.status === 'connecting'
  const sub = i.phone ? `+${i.phone}${i.profileName ? ` · ${i.profileName}` : ''}` : 'Ainda não pareado'
  const primary = i.status === 'open' ? ''
    : busy ? `<a class="btn small" href="${href(i.name)}">${icon('qr')}Ver QR</a>`
      : `<button class="small" data-act="connect">${icon('zap')}Conectar</button>`
  return `<div class="nrow" data-name="${esc(i.name)}">
    <a class="nrow-main" href="${href(i.name)}">${avatar(i)}
      <span class="who"><b>${esc(i.name)}</b><small class="${err ? 'warn' : ''}">${err ? `${icon('alert')}${esc(i.lastError)}` : esc(sub)}</small></span></a>
    <span class="status st-${esc(i.status)}">${esc(st.label)}</span>
    ${primary}
    <a class="icon-btn" href="${href(i.name)}" aria-label="Abrir ${esc(i.name)}">${icon('chevron')}</a>
  </div>`
}

async function onCardClick(e) {
  const b = e.target.closest('button[data-act="connect"]')
  if (!b) return
  const name = b.closest('[data-name]').dataset.name
  b.disabled = true
  try {
    await api(`/instances/${enc(name)}/connect`, { method: 'POST' })
    location.hash = href(name)
  } catch (err) {
    toast(err.message)
    b.disabled = false
  }
}

async function deleteInstance(name) {
  if (!confirm(`Excluir "${name}"? Isso desloga o número e apaga as configurações, contatos e bots dele. Não tem volta.`)) return false
  await api(`/instances/${enc(name)}`, { method: 'DELETE' })
  toast('Número excluído')
  await refreshInstances()
  if (route.view === 'instance') location.hash = '#/numeros'
  else updateList()
  return true
}

// --- modais ---

function openModal(title, html, onClose) {
  clearInterval(modalTimer)
  $('#modal').classList.remove('wide')
  $('#modal-title').textContent = title
  $('#modal-body').innerHTML = html
  const dlg = $('#modal')
  dlg.onclose = () => {
    clearInterval(modalTimer)
    onClose?.()
  }
  dlg.classList.remove('closing')
  dlg.style.transform = ''
  if (!dlg.open) dlg.showModal()
  dlg.scrollTop = 0
}
/** Fecha com a animação (no celular a folha desce; no notebook a janela some). */
function closeModal() {
  const dlg = $('#modal')
  if (!dlg.open || dlg.classList.contains('closing')) return
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return dlg.close()
  dlg.classList.add('closing')
  setTimeout(() => {
    dlg.classList.remove('closing')
    dlg.style.transform = ''
    if (dlg.open) dlg.close()
  }, 230)
}
$('#modal-close').addEventListener('click', closeModal)
$('#modal').addEventListener('cancel', e => { e.preventDefault(); closeModal() })

// arrastar a folha para baixo (pela alça, pelo cabeçalho ou com o conteúdo no topo) fecha
{
  const dlg = $('#modal')
  let y0 = null
  let dy = 0
  let t0 = 0
  dlg.addEventListener('touchstart', e => {
    const onHandle = e.target.closest('.modal-grab, .modal-head') && !e.target.closest('button')
    if (!onHandle && dlg.scrollTop > 0) return
    if (e.target.closest('input, textarea, select, .groups, pre')) return
    y0 = e.touches[0].clientY
    dy = 0
    t0 = Date.now()
  }, { passive: true })
  dlg.addEventListener('touchmove', e => {
    if (y0 === null) return
    dy = e.touches[0].clientY - y0
    if (dy <= 0) { dlg.style.transform = ''; dlg.classList.remove('dragging'); return }
    dlg.classList.add('dragging')
    dlg.style.transform = `translateY(${dy}px)`
    if (e.cancelable) e.preventDefault()
  }, { passive: false })
  dlg.addEventListener('touchend', () => {
    if (y0 === null) return
    y0 = null
    dlg.classList.remove('dragging')
    const fast = dy > 40 && dy / Math.max(1, Date.now() - t0) > 0.6
    if (dy > Math.min(140, dlg.offsetHeight * 0.3) || fast) {
      dlg.style.transform = `translateY(${dlg.offsetHeight}px)`
      setTimeout(() => { dlg.style.transform = ''; if (dlg.open) dlg.close() }, 260)
    } else dlg.style.transform = ''
  })
}
// toque fora da caixa fecha
$('#modal').addEventListener('click', e => {
  if (e.target === e.currentTarget) {
    const r = e.currentTarget.getBoundingClientRect()
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closeModal()
  }
})

function openCreate() {
  openModal('Novo número', `
    <form id="create-form">
      <label class="field"><span>Nome *</span>
        <input name="name" placeholder="ex: vendas" pattern="[A-Za-z0-9_\\-]{1,64}" required autocapitalize="off" autocomplete="off">
        ${hint('Só para você identificar. Letras, números, "-" ou "_". Vai na URL da API: <code>/message/sendText/<b>nome</b></code>.')}
      </label>
      <label class="field"><span>Canal</span>
        <select disabled><option>Baileys (WhatsApp Web)</option></select>
        ${hint('O número funciona como um "aparelho conectado", igual ao WhatsApp Web. O celular continua normal.')}
      </label>
      <label class="field" ${isAdmin() ? '' : 'hidden'}><span>Token <span class="opt">(opcional)</span></span>
        <input name="token" placeholder="deixe vazio para gerar" autocomplete="off" autocapitalize="off">
        ${hint('A senha só deste número (cabeçalho <code>apikey</code>). Quem tem o token envia e configura só este número; dá para entrar no painel com ele. Vazio = o painel gera um.')}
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

// --- página de um número: só a conexão (QR, código, pausar, deslogar e excluir) ---

async function renderInstance() {
  const inst = instances.find(i => i.name === route.name)
  if (!inst) {
    $('#view').innerHTML = `<section class="view"><div class="empty">${bolinho('thinking', 72)}<p><b>Número "${esc(route.name)}" não encontrado.</b></p><a class="btn" href="#/numeros">Voltar aos números</a></div></section>`
    return
  }
  $('#view').innerHTML = `<section class="view narrow">
    <a href="#/numeros" class="back hide-sm">${icon('back')}Números</a>
    <div class="ihead" id="ihead"></div>
    <div class="card" id="dash-status"></div>
    ${isGlobal() ? `<div class="links-row">
      <a class="link-card" href="#/automacao?n=${enc(inst.name)}">${icon('flow')}<span><b>Automação deste número</b><small>Grupos, status do WhatsApp e comportamento</small></span>${icon('chevron')}</a>
      <a class="link-card" href="#/metricas/${enc(inst.name)}">${icon('chart')}<span><b>Métricas</b><small>O que ele fez por dia</small></span>${icon('chevron')}</a>
    </div>
    <div class="card danger-zone"><div class="card-title"><b>Excluir número</b></div>
      ${hint('Desloga o número e apaga as configurações, contatos e bots dele. Não tem volta.')}
      <div class="row-end"><button class="danger small" id="btn-delete">${icon('trash')}Excluir</button></div></div>` : ''}
  </section>`
  updateSideHead(inst)
  updateDashboard(inst)
  $('#btn-delete')?.addEventListener('click', () => deleteInstance(inst.name).catch(err => toast(err.message)))
}

/** Cabeçalho do número: foto, nome, status e o atalho que importa agora (conectar ou ver o QR). */
function updateSideHead(inst) {
  const el = $('#ihead')
  if (!el) return
  const st = STATUS[inst.status] || { label: inst.status }
  const busy = inst.status === 'qr' || inst.status === 'connecting'
  // na página do número, o cartão da conexão já tem o botão
  const act = inst.status === 'open' || busy || route.view === 'instance' ? '' : `<button class="small" data-ihead="connect">${icon('zap')}Conectar</button>`
  const key = `${inst.status}|${inst.phone}|${inst.profileName}|${inst.profilePicUrl}|${act}`
  if (el.dataset.key === key) return
  el.dataset.key = key
  el.innerHTML = `${avatar(inst, 'lg')}<div class="who grow"><b>${esc(inst.name)}</b><small>${inst.phone ? `+${esc(inst.phone)}` : 'Ainda não pareado'}${inst.profileName ? ` · ${esc(inst.profileName)}` : ''}</small>
    <span class="status st-${esc(inst.status)}">${esc(st.label)}</span></div>${act ? `<div class="acts">${act}</div>` : ''}`
  el.querySelector('[data-ihead="connect"]')?.addEventListener('click', async e => {
    e.target.disabled = true
    try {
      await api(`/instances/${enc(inst.name)}/connect`, { method: 'POST' })
      await tick()
    } catch (err) {
      toast(err.message)
      e.target.disabled = false
    }
  })
}

const paneHead = (title, desc, extra = '') =>
  `<div class="pane-head"><div><h2>${title}</h2>${desc ? hint(desc) : ''}</div>${extra}</div>`

// --- campos de formulário (mesmo jeito para configurações, eventos e bots) ---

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

// --- conexão (QR code, código de pareamento e ações) ---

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
    <div class="card-title">${icon('plug')}<b>Conexão</b><span class="status st-${esc(inst.status)}">${esc(st.label)}</span></div>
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
          q.innerHTML = `${bolinho('happy', 76)}<p><b>Conectado!</b></p>`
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
  ['groupsIgnore', 'Ignorar grupos', 'Mensagens de grupos não vão para o webhook nem para os bots. Os grupos acompanhados continuam sendo capturados.'],
  ['alwaysOnline', 'Sempre online', 'Fica "online" o tempo todo. ⚠ Nenhuma pessoa fica online 24h: deixe desligado para o número parecer humano; o número entra online só enquanto envia.', 'warn'],
  ['readMessages', 'Marcar mensagens como lidas', 'Os tiques azuis aparecem alguns segundos depois de a mensagem chegar, como se alguém tivesse aberto a conversa. Ajuda o número a parecer usado de verdade.'],
  ['readStatus', 'Ver status dos contatos', 'Marca como vistos os status (stories) dos contatos, alguns segundos ou minutos depois de saírem, como quem passa pelos stories. Desligado é mais discreto.'],
  ['statusEnabled', 'Postar status', 'Libera a aba <b>Status</b> e a rota <code>/message/sendStatus</code> para postar stories neste número. Poste com moderação: poucos por dia.'],
  ['syncFullHistory', 'Sincronizar histórico completo', 'Ao ler o QR, o aparelho aparece como macOS e o celular manda o histórico. Só os contatos são guardados; as conversas antigas não vão para o banco. Vale no próximo pareamento.']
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
    ${paneHead('Comportamento', 'Como este número se comporta no WhatsApp. Os padrões já são os mais seguros contra banimento.', saveBadge)}
    <form id="set-form" class="stack">
      <div class="cols-2 top">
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
      </div>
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
  $('#timing-clear').addEventListener('click', () => form.pace[0]?.dispatchEvent(new Event('change', { bubbles: true })))
  autoSave(form, async () => {
    const body = Object.fromEntries(SETTINGS_INFO.map(([k, , , kind]) => [k, kind === 'text' ? form[k].value : form[k].checked]))
    body.pace = form.pace.value
    body.timing = { ...timingValues(), typingPauses: form.typingPauses.checked }
    await api(`/instances/${enc(inst.name)}/settings`, { method: 'PUT', body })
  })
}

// --- Integrações › Webhook e WebSocket ---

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
    destination: 'https://seu-sistema.com/webhook/...',
    date_time: '2026-01-01T12:00:00.000Z',
    sender: '5511988887777@s.whatsapp.net',
    server_url: location.origin
  }, null, 2)
}

const EVENT_KINDS = {
  webhook: {
    title: 'Webhook',
    desc: 'Endereço que o painel chama (POST com JSON) a cada evento deste número. Assim o seu sistema fica sabendo das mensagens na hora.'
  },
  websocket: {
    title: 'WebSocket',
    desc: 'Uma conexão aberta que recebe os eventos em tempo real, sem precisar de uma URL pública do seu lado. Bom para painéis e apps.'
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
  let specific
  if (kind === 'webhook') {
    specific = `
      <label class="field"><span>URL</span><input name="url" type="url" inputmode="url" value="${esc(cfg.url || '')}" placeholder="https://seu-sistema.com/webhook/whatsapp">
        ${hint('Precisa responder 2xx. Se falhar, o painel tenta de novo até 3 vezes.')}</label>
      ${toggleRow('byEvents', 'Webhook por eventos', 'Cada evento vai para um endereço próprio: a URL + o nome do evento, ex.: <code>…/whatsapp/messages-upsert</code>. Útil para separar cada evento no seu sistema.', cfg.byEvents)}
      ${toggleRow('base64', 'Webhook Base64', 'Mídias (foto, áudio, documento) vão dentro do JSON em base64, sem precisar baixar depois. Deixa cada chamada bem mais pesada.', cfg.base64)}
      <label class="field"><span>Cabeçalhos extras <span class="opt">(opcional)</span></span>
        <textarea name="headers" rows="2" placeholder="Authorization: Bearer abc123">${esc(headersText(cfg.headers))}</textarea>
        ${hint('Um por linha, no formato <code>Nome: valor</code>. Vão em toda chamada, para o destino conferir que veio do painel.')}</label>`
  } else {
    specific = `<div class="field"><span>Endereço para conectar</span>
      <div class="copy-box"><code>${esc(wsUrl)}</code><button type="button" class="icon-btn" data-copy="${esc(wsUrl)}" aria-label="Copiar">${icon('copy')}</button></div>
      ${hint(`Cada mensagem é um JSON no mesmo formato do webhook. Dá para usar a API key global no lugar do token para ouvir todos os números. Conectados agora: ${fmtNum(info?.websocket?.clients)}.`)}</div>`
  }
  pane.innerHTML = `
    ${paneHead(k.title, k.desc)}
    <form class="card" id="ev-form">
      ${toggleRow('enabled', 'Ativado', `Liga o envio dos eventos deste número por ${k.title}.`, cfg.enabled)}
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

// --- Integrações › Bot OpenAI ---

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
    ${paneHead(esc(t.label), esc(t.desc), `<a class="btn" href="${botHref(type, 'novo')}">${icon('plus')}Novo bot</a>`)}
    ${type === 'openai' ? credsCard(creds) : ''}
    <div class="card">
      <div class="card-title">${icon('bot')}<b>Bots</b></div>
      ${bots.length ? `<div class="list" id="bot-list">${bots.map(b => `
        <div class="list-row" data-id="${b.id}">
          <a class="grow" href="${botHref(type, String(b.id))}"><b>${esc(b.description || `${t.label} #${b.id}`)}</b><small class="hint">${esc(triggerSummary(b))}</small></a>
          <input type="checkbox" class="switch" data-toggle ${b.enabled ? 'checked' : ''} aria-label="Ativo" title="Ativo">
          <a class="icon-btn" href="${botHref(type, String(b.id))}" aria-label="Editar">${icon('chevron')}</a>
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
    ${hint('Chaves da OpenAI (ou API compatível) guardadas neste número. A chave nunca volta para o painel depois de salva.')}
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
    pane.innerHTML = `<p class="muted">Bot não encontrado. <a href="${botHref(type)}">Voltar</a></p>`
    return
  }
  pane.innerHTML = `
    <a class="back" href="${botHref(type)}">${icon('back')}${esc(t.label)}</a>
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
        ${type === 'openai' && !creds.length ? `<p class="warn-box">${icon('alert')}Cadastre uma credencial em <a href="${botHref('openai')}">OpenAI › Credenciais</a> primeiro.</p>` : ''}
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
    location.hash = bot ? botHref(type) : botHref(type, String(saved.id))
  })
  $('#bot-del')?.addEventListener('click', async () => {
    if (!confirm('Excluir este bot? As conversas com ele são encerradas.')) return
    try {
      await api(`/instances/${n}/bots/${bot.id}`, { method: 'DELETE' })
      toast('Bot excluído')
      location.hash = botHref(type)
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

// --- WhatsApp › Grupos: IDs e grupos acompanhados ---

async function tabGroups(inst, pane) {
  const name = inst.name
  pane.innerHTML = `
    ${paneHead('Grupos', `Ligue <b>Acompanhar</b> nos grupos de onde este número copia ofertas: cada link que chegar neles entra no fluxo deste número. Salva na hora. Toque no ID para copiar.${isGlobal() ? ' Em <b>Participantes</b> você vê quem está no grupo e guarda os números na <a href="#/automacao/captacao">Captação</a>.' : ''}`,
      '<button type="button" class="ghost small" id="gr-refresh">Atualizar lista</button>')}
    <div class="card">
      ${toggleRow('onlyWatchedGroups', 'Mandar aos eventos só os grupos acompanhados', 'Ideal para o número que só lê ofertas: as outras conversas ficam no banco e não disparam o webhook.', inst.onlyWatchedGroups)}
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
          ${isGlobal() && !g.gone ? `<button type="button" class="ghost small" data-people="${esc(g.id)}" title="Ver quem está no grupo e salvar na captação">${icon('users')}<span class="hide-sm">Participantes</span></button>` : ''}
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
    const pp = e.target.closest('[data-people]')
    if (pp) return openParticipantes(name, pp.dataset.people, groups.find(g => g.id === pp.dataset.people)?.subject)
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

// --- WhatsApp › Status (stories) ---

const STATUS_COLORS = ['#128c7e', '#075e54', '#25d366', '#2563eb', '#7c3aed', '#db2777', '#ea580c', '#ca8a04', '#334155', '#111827']
const STATUS_FONTS = [[0, 'Padrão'], [1, 'Serifa'], [2, 'Cursiva'], [3, 'À mão'], [4, 'Condensada'], [5, 'Pesada']]
const STATUS_KINDS = { text: ['Texto', 'chat'], image: ['Imagem', 'image'], video: ['Vídeo', 'play'], audio: ['Áudio', 'zap'] }

async function tabStatus(inst, pane) {
  const n = enc(inst.name)
  const s = await api(`/instances/${n}/settings`)
  const head = `<div class="sub-head"><h3>Postar na mão</h3>${hint('Texto com fundo colorido, foto, vídeo ou áudio de voz. Aparece para os seus contatos, igual a postar pelo celular.')}</div>`
  if (!s.statusEnabled) {
    pane.innerHTML = `${head}
      <div class="card center-card">${bolinho('sleeping', 80)}
        <p><b>Postar status está desligado neste número.</b></p>
        ${hint('Fica desligado por padrão para ninguém postar sem querer. Não afeta o status automático das ofertas.')}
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

// --- número escolhido no topo: muda o que Início, Ofertas, Automação, Fluxo e Bots mostram ---

const NUM_KEY = 'afiliado.num'
let selNum = ''
try { selNum = localStorage.getItem(NUM_KEY) || '' } catch {}
// automações (quem posta, por onde roda e quem alimenta quem), para o seletor dizer o papel de cada número
let autos = []
function pickNum(name) {
  selNum = name
  try { localStorage.setItem(NUM_KEY, name) } catch {}
}
const currentNum = () => instances.find(i => i.name === selNum) || instances[0] || null
/** Início e Ofertas aceitam "Todos os números": '' = todos. */
const numFilter = () => (instances.some(i => i.name === selNum) ? selNum : '')
const SWITCH_VIEWS = ['overview', 'offers', 'automation', 'flow', 'cupons', 'bots']
const ALL_VIEWS = ['overview', 'offers']

async function refreshAutos() {
  try {
    autos = await api('/afiliados/automacoes')
  } catch {}
}

/** O papel do número numa frase curta: posta (e por onde), lê quantos grupos e para quem. */
function numRole(i) {
  const a = autos.find(x => x.numero === i.name)
  const feeds = autos.filter(x => x.numero !== i.name && x.leitores.includes(i.name)).map(x => x.numero)
  const parts = []
  if (a) parts.push(a.pausado ? 'Posta · pausado' : 'Posta')
  if (i.watchedGroups) parts.push(`lê ${i.watchedGroups} grupo${i.watchedGroups > 1 ? 's' : ''}${feeds.length ? ` para ${feeds.join(', ')}` : ''}`)
  return parts.join(' · ') || (i.status === 'open' ? 'Sem automação' : STATUS[i.status]?.label || i.status)
}

const allAvatar = (ic = 'grid') => `<span class="avatar sm nsw-all">${icon(ic)}</span>`

/** Cartão do número no topo (notebook: barra de cima; celular: embaixo do título). */
function paintSwitcher() {
  const show = isGlobal() && instances.length > 0 && SWITCH_VIEWS.includes(route.view)
  const all = ALL_VIEWS.includes(route.view) && !numFilter()
  const cur = all ? null : currentNum()
  const html = show
    ? `<button type="button" class="nsw" data-nsw aria-haspopup="listbox" title="Trocar o número">
      ${cur ? avatar(cur, 'sm') : allAvatar()}
      <span class="nsw-text"><small class="nsw-cap">Número</small><b>${cur ? esc(cur.name) : 'Todos os números'}</b><small>${cur ? esc(numRole(cur)) : `${instances.length} número${instances.length > 1 ? 's' : ''} somados`}</small></span>
      <svg class="nsw-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M7 10l5 5 5-5"/></svg></button>`
    : ''
  for (const slot of $$('.nsw-slot')) {
    slot.hidden = !show
    if (slot.dataset.html === html) continue
    slot.innerHTML = html
    slot.dataset.html = html
  }
}
// nome antigo: Automação e Bots chamavam a fileira de números
const paintNumPicker = paintSwitcher

function openSwitcher(btn) {
  closeSwitcher()
  const allOk = ALL_VIEWS.includes(route.view)
  const curName = allOk ? numFilter() : currentNum()?.name
  const row = (val, av, title, sub) => `<button type="button" role="option" class="nsw-row${val === curName ? ' on' : ''}" data-pick="${esc(val)}" aria-selected="${val === curName}">
    ${av}<span class="nsw-text"><b>${title}</b><small>${sub}</small></span>${val === curName ? icon('check') : ''}</button>`
  const pop = document.createElement('div')
  pop.className = 'nsw-pop'
  pop.id = 'nsw-pop'
  pop.setAttribute('role', 'listbox')
  pop.innerHTML = `<p class="side-label">${allOk ? 'Ver os dados de' : 'Gerenciar o número'}</p>
    ${allOk ? row('', allAvatar(), 'Todos os números', 'Tudo somado') : ''}
    ${instances.map(i => row(i.name, avatar(i, 'sm'), esc(i.name), esc(numRole(i)))).join('')}
    <a class="nsw-row nsw-new" href="#/numeros?novo=1">${allAvatar('plus')}<span class="nsw-text"><b>Conectar outro número</b><small>Cada número tem o seu grupo, ritmo e fluxo</small></span></a>`
  document.body.append(pop)
  const r = btn.getBoundingClientRect()
  pop.style.top = `${r.bottom + 8}px`
  if (window.matchMedia('(max-width: 767px)').matches) pop.classList.add('sheet')
  else pop.style.left = `${Math.max(12, Math.min(r.left, window.innerWidth - pop.offsetWidth - 12))}px`
  btn.setAttribute('aria-expanded', 'true')
  pop.addEventListener('click', e => {
    if (e.target.closest('.nsw-new')) return closeSwitcher()
    const b = e.target.closest('[data-pick]')
    if (!b) return
    closeSwitcher()
    if (b.dataset.pick === curName) return
    flushSaves()
    pickNum(b.dataset.pick)
    paintSwitcher()
    render()
  })
  setTimeout(() => document.addEventListener('pointerdown', switcherOutside), 0)
}
function switcherOutside(e) {
  if (!e.target.closest('#nsw-pop, [data-nsw]')) closeSwitcher()
}
function closeSwitcher() {
  $('#nsw-pop')?.remove()
  for (const b of $$('[data-nsw]')) b.removeAttribute('aria-expanded')
  document.removeEventListener('pointerdown', switcherOutside)
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-nsw]')
  if (!b) return
  if ($('#nsw-pop')) closeSwitcher()
  else openSwitcher(b)
})
document.addEventListener('keydown', e => {
  if (e.key === 'Escape') closeSwitcher()
})

/**
 * Moldura da Automação e de Bots: título (o número vem do cartão no topo), seções ao lado (notebook) ou em lista
 * (celular, quando nenhuma seção está aberta) e o painel da seção. Devolve o painel, ou null no menu do celular.
 */
function workspace({ view, title, desc, extra = '', base, sections, sec, prev }) {
  const phone = window.matchMedia('(max-width: 767px)').matches
  const menu = !sec && phone
  const same = prev?.view === view && $('#pane')
  if (!same) {
    $('#view').innerHTML = `<section class="view ws">
      <div class="view-head"><div><h1>${title}</h1><p class="muted">${desc}</p></div><div class="head-actions" id="ws-extra">${extra}</div></div>
      <div class="ipage" id="ipage">
        <aside class="side"><nav class="side-nav" id="side-nav">${sections.map(g => `<div class="side-group">${g.group ? `<p class="side-label">${g.group}</p>` : ''}
          ${g.items.map(([k, label, ic]) => `<a href="${base}/${k}" data-tab="${k}">${icon(ic)}<span>${label}</span></a>`).join('')}</div>`).join('')}</nav></aside>
        <div class="imenu">${sections.map(g => `<div class="imenu-group">${g.group ? `<h4>${g.group}</h4>` : ''}<div class="imenu-rows">
          ${g.items.map(([k, label, ic, d]) => `<a class="imenu-row" href="${base}/${k}"><span class="imenu-ico">${icon(ic)}</span>
            <span class="imenu-text"><b>${label}</b><small>${d}</small></span>${icon('chevron')}</a>`).join('')}</div></div>`).join('')}</div>
        <section class="pane" id="pane"></section>
      </div></section>`
    scrollTop()
  }
  paintSwitcher()
  $('#ipage').classList.toggle('menu-mode', menu)
  const key = sec || sections[0].items[0][0]
  for (const a of $$('#side-nav a')) a.classList.toggle('active', a.dataset.tab === key)
  if (menu) return null
  const pane = $('#pane')
  pane.innerHTML = '<p class="muted pad">Carregando…</p>'
  if (same && phone) scrollTop()
  return { pane, key }
}

/** Sem número nenhum ainda: a seção do número mostra o atalho para conectar o primeiro. */
const noNumber = pane => (pane.innerHTML = `<div class="empty">${bolinho('thinking', 64)}<p><b>Nenhum número ainda.</b></p><a class="btn" href="#/numeros?novo=1">Conectar um número</a></div>`)

// --- salvar sozinho: cada campo salva ao mudar (texto e número: quando você para de digitar) ---

const saveQueue = new Set()
/** Salva na hora o que ainda estava esperando (ao trocar de tela ou de número). */
function flushSaves() {
  for (const run of [...saveQueue]) run()
}

function saveState(state, msg = '') {
  for (const el of $$('.save-state')) {
    el.dataset.state = state
    el.innerHTML = state === 'saving' ? 'Salvando…' : state === 'ok' ? `${icon('check')}${msg || 'Salvo'}` : `${icon('alert')}${esc(msg)}`
  }
}
const saveBadge = '<span class="save-state" data-state="idle">Salva sozinho</span>'

/** Liga o salvar sozinho num formulário: save(nomes) recebe os campos que mudaram e lê os valores na hora. */
function autoSave(form, save, okMsg) {
  const dirty = new Set()
  let timer = null
  const run = async () => {
    clearTimeout(timer)
    saveQueue.delete(run)
    if (!dirty.size) return
    const names = [...dirty]
    dirty.clear()
    saveState('saving')
    try {
      await save(names)
      saveState('ok', okMsg)
    } catch (err) {
      saveState('bad', err.message)
      toast(err.message)
    }
  }
  const mark = (el, wait) => {
    if (!el.name || 'nosave' in el.dataset) return
    dirty.add(el.name)
    saveQueue.add(run)
    clearTimeout(timer)
    timer = setTimeout(run, wait)
  }
  const typing = 'input:not([type]), input[type=text], input[type=number], input[type=url], input[type=tel], input[type=password], input[type=time], textarea'
  form.addEventListener('input', e => { if (e.target.matches(typing) && !('lazy' in e.target.dataset)) mark(e.target, 900) })
  form.addEventListener('change', e => mark(e.target, 0))
  form.addEventListener('submit', e => {
    e.preventDefault()
    run()
  })
  return run
}

// --- Bots: atendem quem fala com o número fora dos grupos ---

const BOT_SECTIONS = [{ items: [['openai', 'Bot OpenAI', 'spark', 'Atendente com IA']] }]
const botHref = (type, sub) => `#/bots/${type}${sub ? `/${enc(sub)}` : ''}`

async function renderBots(prev) {
  await refreshInstances()
  const ws = workspace({
    view: 'bots',
    title: 'Bots',
    desc: 'Respondem sozinhos quem chama o número no privado. Não mexem nos grupos nem nas ofertas.',
    base: '#/bots',
    sections: BOT_SECTIONS,
    sec: route.sec,
    prev
  })
  if (!ws) return
  const inst = currentNum()
  if (!inst) return noNumber(ws.pane)
  await tabBots(ws.key, inst, ws.pane)
}

// --- Métricas de um número (aberta pelos cartões do Início) ---

async function renderMetrics() {
  const inst = instances.find(i => i.name === route.name)
  if (!inst) {
    $('#view').innerHTML = `<section class="view"><div class="empty">${bolinho('thinking', 72)}<p><b>Número "${esc(route.name)}" não encontrado.</b></p><a class="btn" href="#/">Voltar ao Início</a></div></section>`
    return
  }
  $('#view').innerHTML = `<section class="view af">
    <a href="#/" class="back hide-sm">${icon('back')}Início</a>
    <div class="ihead" id="ihead"></div>
    <section class="pane" id="pane"></section></section>`
  updateSideHead(inst)
  await tabMetricas(inst, $('#pane'))
}

// --- guia ---

function renderGuide() {
  const base = location.origin
  const events = info?.events || {}
  const sections = [
    ['Começando em 3 passos', `
      <ol class="steps" style="color:inherit">
        <li>Em <b>Números</b>, toque em <b>Novo número</b> e dê um nome (ex.: <code>leitor-1</code>).</li>
        <li>No celular do número: WhatsApp › Aparelhos conectados › Conectar um aparelho, e leia o QR que aparece no painel.</li>
        <li>Escolha o número no cartão do topo. Em <b>Automação › Grupos</b> ligue <b>Acompanhar</b> nos grupos de ofertas e em <b>Envio</b> ligue <b>Este número posta ofertas</b> e escolha o grupo. Cada número tem o seu grupo, ritmo e fluxo.</li>
      </ol>`],
    ['O que significa cada status', `<table>${Object.entries(STATUS).map(([k, s]) => `<tr><td><span class="status st-${k}">${s.label}</span></td><td>${s.desc}</td></tr>`).join('')}</table>`],
    ['O menu', `<table>
        <tr><td><b>Início</b></td><td>Tudo o que está acontecendo: gráficos, a atividade mais recente, a saúde da automação, a versão do painel e um cartão por número (toque para ver as métricas dele).</td></tr>
        <tr><td><b>Ofertas</b></td><td>Tudo o que foi capturado, com loja, grupo, número, links e status. Postar agora, descartar e voltar para a fila. Em <b>Fila</b>, cada número tem a sua: sai na ordem em que as ofertas chegaram dos grupos, você escolhe a próxima, exclui e define se ela zera todo dia ou a cada tantos dias.</td></tr>
        <tr><td><b>Números</b></td><td>Só a conexão: QR code, conectado ou não, pausar, deslogar e excluir.</td></tr>
        <tr><td><b>Automação</b></td><td>Tudo do número escolhido no topo: envio, ritmo e horário, grupos acompanhados, status do WhatsApp e comportamento. Valem para todos: contas de afiliado (Shopee, Amazon e Mercado Livre, com os cookies), textos por IA e alertas. Tudo salva sozinho.</td></tr>
        <tr><td><b>Fluxo</b></td><td>O caminho das ofertas do número em nós: arraste, ligue, edite cada nó e teste com uma mensagem de exemplo sem postar nada.</td></tr>
        <tr><td><b>Captação</b></td><td>Em <b>Automação › Grupos</b>, toque em <b>Participantes</b> para ver quem está num grupo e guardar os números. Em <b>Automação › Captação</b> ficam os contatos separados por grupo, com busca, copiar os números e baixar em planilha (CSV). O painel não manda mensagem para esses contatos.</td></tr>
        <tr><td><b>Bots</b></td><td>Bot OpenAI para quem chama o número no privado, fora dos grupos.</td></tr>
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
      <p class="hint">Exemplo do JSON de uma mensagem recebida (mesmo formato da Evolution, com campos extras):</p><pre>${esc(payloadExample('vendas'))}</pre>`],
    ['API compatível com a Evolution', `
      <p>As rotas seguem a Evolution API v2, então integrações prontas para a Evolution funcionam trocando só a URL. Use a API key global ou o token do número no cabeçalho <code>apikey</code>.</p>
      <pre>curl -X POST ${esc(base)}/message/sendText/vendas \\
  -H "apikey: TOKEN" -H "content-type: application/json" \\
  -d '{"number":"5511999990000","text":"Olá!"}'</pre>
      <table>
        <tr><td><code>/instance/*</code></td><td>create, fetchInstances, connect, connectionState, restart, logout, delete, setPresence</td></tr>
        <tr><td><code>/message/*</code></td><td>sendText, sendMedia, sendWhatsAppAudio, sendSticker, sendLocation, sendContact, sendPoll, sendReaction</td></tr>
        <tr><td><code>/chat/*</code></td><td>whatsappNumbers, markMessageAsRead, archiveChat, findChats, findContacts, findMessages, sendPresence, getBase64FromMediaMessage…</td></tr>
        <tr><td><code>/group/*</code></td><td>create, fetchAllGroups, participants, updateParticipant, inviteCode, leaveGroup…</td></tr>
        <tr><td><code>/webhook</code> <code>/websocket</code> <code>/settings</code></td><td>set e find</td></tr>
        <tr><td><code>/openai</code></td><td>create, find, update, delete, changeStatus, fetchSessions</td></tr>
        <tr><td><code>/api/instances/*</code></td><td>a API simples (a que este painel usa) continua valendo</td></tr>
        <tr><td><code>GET /health</code></td><td>saúde do servidor (sem chave), para monitoramento</td></tr>
      </table>`],
    ['Cuidados para o número não cair', `
      <p>O painel já envia como uma pessoa: fila de uma mensagem por vez, tempo de reação, marca como lido, mostra "digitando..." ou "gravando áudio..." e só fica online enquanto envia. Os valores ativos estão em <a href="#/ajustes">Ajustes › Este servidor</a>; detalhes em <code>docs/anti-banimento.md</code>.</p>
      <ul>
        <li>Contato novo é o maior risco: há um teto diário (<code>NEW_CONTACTS_PER_DAY</code>). Em número novo, comece com 10 a 20.</li>
        <li>Deixe <b>Sempre online</b> desligado e <b>Marcar como lidas</b> ligado.</li>
        <li>Áudio de voz: mande OGG/Opus pelo <code>sendWhatsAppAudio</code>.</li>
        <li>Evite disparo em massa e mensagens idênticas em sequência.</li>
        <li>Use <b>Reiniciar</b> antes de <b>Deslogar</b>: deslogar obriga a parear de novo.</li>
      </ul>`],
    ['Glossário', `<table>
        <tr><td><b>Número</b></td><td>Um WhatsApp ligado ao painel (na API, a "instância", como na Evolution).</td></tr>
        <tr><td><b>Leitor</b> e <b>postador</b></td><td>O leitor acompanha os grupos de ofertas; o postador manda as ofertas no seu grupo.</td></tr>
        <tr><td><b>Token</b></td><td>A senha de um número só. A API key global vê e cria todos.</td></tr>
        <tr><td><b>Sessão</b></td><td>As chaves que mantêm o número logado, no Postgres. Reiniciar o servidor não pede QR de novo.</td></tr>
        <tr><td><b>Webhook</b></td><td>Um endereço que recebe, na hora, cada mensagem e mudança de status.</td></tr>
        <tr><td><b>JID</b></td><td>O "endereço" de um contato, como <code>5511999990000@s.whatsapp.net</code>. Grupos terminam em <code>@g.us</code>.</td></tr>
        <tr><td><b>PTT</b></td><td>"Push to talk": o áudio que chega como gravado na hora.</td></tr>
      </table>`],
    ['Instalar no celular', `
      <ul>
        <li><b>Android (Chrome):</b> menu ⋮ › <b>Instalar app</b> (ou <b>Mais › Instalar app</b>).</li>
        <li><b>iPhone (Safari):</b> Compartilhar › <b>Adicionar à Tela de Início</b>.</li>
      </ul>
      <p class="hint">Abre em tela cheia, como um aplicativo. O login fica salvo só no aparelho, por 30 dias.</p>`]
  ]
  $('#view').innerHTML = `<section class="view narrow">
    <div class="view-head"><div><h1>Guia</h1><p class="muted">Para que serve cada coisa do painel, explicado pelo Bolinho.</p></div></div>
    <div class="guide">${momoBox('oi', 'Oi! Eu sou o <b>Bolinho</b>. Fico de olho nos seus números e nas ofertas e explico cada parte do painel. Comece pelos 3 passos; o resto você consulta quando precisar.')}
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
  $('#view').innerHTML = `<section class="view narrow">
    <div class="view-head"><div><h1>Ajustes</h1><p class="muted">Tema e explicações deste aparelho, e como o servidor está configurado.</p></div></div>
    <div class="settings" id="settings">
    <div class="set"><div class="set-head"><b>Tema</b>${seg('theme', [['auto', 'Automático'], ['light', 'Claro'], ['dark', 'Escuro']])}</div>
      ${hint('Automático segue o modo do celular ou computador.')}</div>
    <div class="set"><div class="set-head"><b>Mostrar o Bolinho e as explicações</b><input type="checkbox" class="switch" id="hints-toggle" ${prefs.hints ? 'checked' : ''}></div>
      ${hint('Os avisos do Bolinho e os textos cinza que explicam cada campo. Desligue quando já conhecer o painel.')}</div>
    <div class="set"><div class="set-head"><b>Boné do Bolinho</b><input type="checkbox" class="switch" id="hat-toggle" ${prefs.hat ? 'checked' : ''}></div>
      ${hint('O boné roxo escrito AFILIADO. Sem ele, fica a bolinha branca.')}</div>
    <div class="set"><div class="set-head"><b>Atualização automática</b>${seg('poll', [[3, '3s'], [5, '5s'], [15, '15s'], [0, 'Off']])}</div>
      ${hint('De quanto em quanto tempo o status é recarregado. Pausa sozinho com o app em segundo plano.')}</div>
    ${i ? `<div class="set"><div class="set-head"><b>Este servidor</b></div>
      <table><tbody>
        <tr><td class="muted">Acesso</td><td>${i.auth === 'global' ? 'dono da plataforma (completo)' : i.auth === 'cliente' ? 'sua conta (os seus números)' : 'token de um número'}</td></tr>
        <tr><td class="muted">Endereço público</td><td>${i.publicUrl ? `<code>${esc(i.publicUrl)}</code>` : 'não definido'} <span class="hint">(<code>PUBLIC_URL</code>: links de mídia no webhook)</span></td></tr>
        <tr><td class="muted">Nome no celular</td><td><code>${esc(i.browserName)}</code> <span class="hint">(como aparece em Aparelhos conectados)</span></td></tr>
        <tr><td class="muted">Salvar mensagens</td><td>${yn(i.storeMessages)} <span class="hint">(<code>STORE_MESSAGES</code>: guarda as mensagens no Postgres)</span></td></tr>
        <tr><td class="muted">Webhook global</td><td>${i.webhook.global ? 'ativo' : 'não'}${i.webhook.tokenSet ? ', com token' : ''} <span class="hint">(<code>WEBHOOK_URL</code>)</span></td></tr>
        <tr><td class="muted">Tentativas de QR</td><td>${esc(i.qrMaxAttempts)} <span class="hint">(<code>QR_MAX_ATTEMPTS</code>)</span></td></tr>
      </tbody></table>
      ${i.humanize ? antiBanTable(i) : ''}
      ${hint('Estes valores vêm das variáveis de ambiente da stack; mude lá e reinicie o serviço.')}</div>` : ''}
    <div class="set"><div class="set-head"><b>Sessão</b><button type="button" class="danger small" id="btn-logout-panel">Sair do painel</button></div>
      ${hint('Sai deste aparelho. Os números e a automação continuam funcionando no servidor.')}</div>
    <button type="button" class="ghost" id="prefs-reset">Voltar ao padrão</button>
    </div></section>`

  const root = $('#settings')
  root.querySelectorAll('.seg').forEach(s => s.addEventListener('click', e => {
    const b = e.target.closest('button[data-val]')
    if (!b) return
    const v = s.dataset.key === 'poll' ? Number(b.dataset.val) : b.dataset.val
    savePrefs({ [s.dataset.key]: v })
    s.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b))
  }))
  $('#hints-toggle').addEventListener('change', e => savePrefs({ hints: e.target.checked }))
  $('#hat-toggle').addEventListener('change', e => { savePrefs({ hat: e.target.checked }); paintNav(); markNav() })
  $('#btn-logout-panel').addEventListener('click', logoutPanel)
  $('#prefs-reset').addEventListener('click', () => { savePrefs({ ...DEFAULT_PREFS }); renderSettings() })
}

// --- PWA: instalação, offline e service worker ---

let installEvent = null
window.addEventListener('beforeinstallprompt', e => {
  e.preventDefault()
  installEvent = e
  $('#btn-install').hidden = false
  if (route.view === 'more') renderMore()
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
window.addEventListener('online', () => { updateOnline(); apiKey && tick().catch(() => {}); if (apiKey && info && !liveCtl) startLive() })
window.addEventListener('offline', updateOnline)
updateOnline()

// volta para o app depois de um tempo em segundo plano: atualiza na hora
// sem zoom: pinça no iPhone (o Safari ignora o user-scalable do viewport), Ctrl+roda e Ctrl +/- no notebook
for (const ev of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(ev, e => e.preventDefault(), { passive: false })
document.addEventListener('touchmove', e => { if (e.touches.length > 1) e.preventDefault() }, { passive: false })
document.addEventListener('wheel', e => { if (e.ctrlKey) e.preventDefault() }, { passive: false })
document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && ['+', '-', '=', '0'].includes(e.key)) e.preventDefault() })
document.addEventListener('visibilitychange', () => { if (!document.hidden && apiKey && info) tick().catch(() => {}) })

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {})

applyPrefs()
setupPullToRefresh()
if (apiKey) showPanel().catch(() => showLogin())
else showLogin()
