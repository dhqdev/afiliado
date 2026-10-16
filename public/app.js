// Painel Ballys: JS puro, sem build. A API key e as preferências ficam só no navegador (localStorage).
const $ = sel => document.querySelector(sel)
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

// eventos que o Ballys envia para os webhooks
const EVENTS = [
  { id: 'messages.upsert', desc: 'Mensagem nova, recebida ou enviada (texto, mídia, áudio). É o evento que alimenta bots e atendimentos.' },
  { id: 'messages.update', desc: 'Mudança numa mensagem já enviada: entregue, lida, apagada ou editada.' },
  { id: 'connection.update', desc: 'A conexão mudou de status (conectou, caiu, foi deslogada). Bom para alertas.' },
  { id: 'qrcode.updated', desc: 'Um QR code novo foi gerado. Útil se você mostra o QR em outro sistema.' }
]

const ACCENTS = ['#128c7e', '#25d366', '#2563eb', '#7c3aed', '#db2777', '#ea580c', '#64748b']
const DEFAULT_PREFS = { theme: 'auto', accent: ACCENTS[0], density: 'comfortable', hints: true, poll: 5, brand: 'Ballys' }

let prefs = { ...DEFAULT_PREFS }
try { prefs = { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(PREFS_KEY) || '{}') } } catch {}
let apiKey = ''
try { apiKey = localStorage.getItem(KEY) || '' } catch {}
let instances = []
let serverInfo = null
let pollTimer = null
let modalTimer = null
let view = 'connections'

async function api(path, opts = {}) {
  const res = await fetch(`/api${path}`, {
    ...opts,
    headers: { 'content-type': 'application/json', apikey: apiKey, ...(opts.headers || {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined
  })
  if (res.status === 401) {
    logoutPanel()
    throw new Error('API key inválida')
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
  alert: 'M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1'
}
const icon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${ICON[name]}"/></svg>`

/**
 * Bia, a personagem do Ballys: um balão de conversa que explica as coisas e avisa o que precisa de atenção.
 * Humores: oi, feliz, pensando, alerta.
 */
function bia(mood = 'oi', size = 40) {
  const W = 'fill="#fff"'
  const S = 'stroke="#fff" stroke-width="3.2" stroke-linecap="round" fill="none"'
  const eyes = {
    feliz: `<path d="M20 28q4-5 8 0M36 28q4-5 8 0" ${S}/>`,
    pensando: `<ellipse cx="26" cy="24" rx="3" ry="3.8" ${W}/><ellipse cx="42" cy="24" rx="3" ry="3.8" ${W}/>`,
    alerta: `<ellipse cx="24" cy="27" rx="3.4" ry="4.4" ${W}/><ellipse cx="40" cy="27" rx="3.4" ry="4.4" ${W}/>`
  }[mood] || `<ellipse cx="24" cy="27" rx="3" ry="4" ${W}/><ellipse cx="40" cy="27" rx="3" ry="4" ${W}/>`
  const mouth = {
    alerta: `<ellipse cx="32" cy="38.5" rx="3" ry="3.4" ${W}/>`,
    pensando: `<path d="M29 38h7" ${S}/>`,
    feliz: `<path d="M24 35q8 9 16 0" ${S}/>`
  }[mood] || `<path d="M26 36q6 6 12 0" ${S}/>`
  const extra = mood === 'pensando' ? '<circle cx="55" cy="9" r="2.4" fill="var(--accent)" opacity=".55"/><circle cx="60" cy="3.5" r="1.6" fill="var(--accent)" opacity=".35"/>' : ''
  return `<svg class="bia bia-${mood}" viewBox="0 0 64 64" style="width:${size}px;height:${size}px" aria-hidden="true">
    <path fill="var(--accent)" d="M32 8c13.8 0 25 9.4 25 21s-11.2 21-25 21c-2.6 0-5.1-.3-7.5-1L12 55l3.4-11.3C10.2 39.9 7 34.7 7 29 7 17.4 18.2 8 32 8z"/>
    <circle cx="17" cy="34" r="3.2" fill="#ff8fa3" opacity=".45"/><circle cx="47" cy="34" r="3.2" fill="#ff8fa3" opacity=".45"/>
    ${eyes}${mouth}${extra}</svg>`
}

// o que a Bia diz no topo das conexões, conforme o estado delas
function biaSays() {
  const by = st => instances.filter(i => st.includes(i.status))
  const down = by(['close', 'logged_out'])
  const waiting = by(['qr', 'connecting'])
  const names = list => list.slice(0, 2).map(i => `<b>${esc(i.name)}</b>`).join(' e ') + (list.length > 2 ? ` e mais ${list.length - 2}` : '')
  if (!instances.length) return null
  if (down.some(i => i.status === 'logged_out')) {
    const lo = down.filter(i => i.status === 'logged_out')
    return ['alerta', `${names(lo)} ${lo.length > 1 ? 'foram removidas' : 'foi removida'} do WhatsApp no celular. Para voltar, toque na conexão e leia um QR novo.`]
  }
  if (down.length) return ['alerta', `${names(down)} ${down.length > 1 ? 'estão' : 'está'} fora do ar. Toque e use <b>Conectar</b>: a sessão continua salva, não precisa de QR.`]
  if (waiting.length) return ['pensando', `${names(waiting)} ${waiting.length > 1 ? 'estão' : 'está'} esperando o QR. Abra o WhatsApp no celular › Aparelhos conectados e aponte para a tela.`]
  return ['feliz', instances.length === 1
    ? 'Tudo certo: o número está conectado e recebendo mensagens.'
    : `Tudo certo: os ${instances.length} números estão conectados e recebendo mensagens.`]
}

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const hint = text => `<p class="hint">${text}</p>`
const enc = encodeURIComponent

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

// --- login e navegação ---

function showLogin() {
  $('#login-bia').innerHTML = bia('oi', 84)
  $('#login').hidden = false
  $('#tabs').hidden = true
  for (const v of document.querySelectorAll('.view')) v.hidden = true
  clearInterval(pollTimer)
}

async function showPanel() {
  $('#login').hidden = true
  $('#tabs').hidden = false
  await refresh()
  api('/info').then(i => { serverInfo = i }).catch(() => {})
  const params = new URLSearchParams(location.search)
  go(params.get('aba') || view)
  if (params.get('acao') === 'nova') openCreate()
  startPolling()
}

function startPolling() {
  clearInterval(pollTimer)
  if (prefs.poll > 0 && apiKey) pollTimer = setInterval(() => document.hidden || refresh().catch(() => {}), prefs.poll * 1000)
}

function go(name) {
  if (!['connections', 'guide', 'settings'].includes(name)) name = 'connections'
  view = name
  for (const v of document.querySelectorAll('.view')) v.hidden = v.id !== `view-${name}`
  for (const t of document.querySelectorAll('.tab')) {
    const on = t.dataset.view === name
    t.classList.toggle('active', on)
    if (on) t.setAttribute('aria-current', 'page')
    else t.removeAttribute('aria-current')
  }
  if (name === 'guide') renderGuide()
  if (name === 'settings') renderSettings()
  window.scrollTo({ top: 0 })
}

function logoutPanel() {
  apiKey = ''
  try { localStorage.removeItem(KEY) } catch {}
  $('#modal').open && $('#modal').close()
  showLogin()
}

$('#tabs').addEventListener('click', e => {
  const t = e.target.closest('.tab')
  if (t) go(t.dataset.view)
})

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

// --- conexões ---

async function refresh() {
  instances = await api('/instances')
  const open = instances.filter(i => i.status === 'open').length
  $('#summary').textContent = instances.length ? `${open} de ${instances.length} conectada${instances.length > 1 ? 's' : ''}` : 'Nenhuma conexão'
  $('#empty').hidden = instances.length > 0
  if (!instances.length) $('#empty-bia').innerHTML = bia('pensando', 72)
  $('#instances').innerHTML = instances.map(card).join('')
  const say = biaSays()
  const box = $('#bia-say')
  box.hidden = !say
  if (say) box.innerHTML = `${bia(say[0], 36)}<p>${say[1]}</p>`
}

function primaryAction(i) {
  if (i.status === 'open') return { act: 'send', label: 'Enviar teste' }
  if (i.status === 'qr' || i.status === 'connecting') return { act: 'qr', label: 'Ver QR' }
  return { act: 'connect', label: 'Conectar' }
}

function card(i) {
  const st = STATUS[i.status] || { label: i.status }
  const p = primaryAction(i)
  const sub = i.phone ? `+${i.phone}${i.profileName ? ` · ${i.profileName}` : ''}` : st.desc || ''
  const err = i.lastError && i.status !== 'open'
  return `
  <div class="inst" data-name="${esc(i.name)}" role="button" tabindex="0" aria-label="Abrir ${esc(i.name)}">
    <div class="avatar">${esc(i.name.slice(0, 2))}<span class="dot st-${esc(i.status)}"></span></div>
    <div class="inst-title">
      <div class="inst-name">${esc(i.name)}${i.webhookUrl ? `<span class="badge-ic" title="Webhook próprio: ${esc(i.webhookUrl)}">${icon('link')}</span>` : ''}</div>
      <div class="inst-sub ${err ? 'warn' : ''}">${err ? `${icon('alert')} ${esc(i.lastError)}` : esc(sub)}</div>
    </div>
    <span class="status st-${esc(i.status)}">${esc(st.label)}</span>
    <button class="small ${i.status === 'open' ? 'ghost' : ''}" data-act="${p.act}">${p.label}</button>
    <span class="chev">${icon('chevron')}</span>
  </div>`
}

const ACTIONS = {
  connect: { ic: 'zap', label: 'Conectar', desc: 'Liga o número. Se já foi pareado antes, reconecta sem QR; senão, mostra o QR code.' },
  qr: { ic: 'qr', label: 'Ver QR code', desc: 'Mostra o QR (ou o código de pareamento) para ligar o celular.' },
  send: { ic: 'send', label: 'Enviar mensagem de teste', desc: 'Manda um texto para conferir se o envio está funcionando.' },
  messages: { ic: 'chat', label: 'Últimas mensagens', desc: 'As 50 mensagens mais recentes salvas no banco, recebidas e enviadas.' },
  webhook: { ic: 'link', label: 'Webhook', desc: 'Para onde o Ballys avisa as mensagens e mudanças desta conexão (ex.: n8n).' },
  groups: { ic: 'users', label: 'Grupos', desc: 'Os grupos do número com o ID de cada um, e quais acompanhar (ex.: de onde capturar ofertas).' },
  restart: { ic: 'restart', label: 'Reiniciar', desc: 'Fecha e reabre a conexão sem deslogar. Resolve a maioria das travadas.' },
  disconnect: { ic: 'pause', label: 'Pausar', desc: 'Para de receber e enviar, mas mantém o aparelho pareado. Volta com Conectar.' },
  logout: { ic: 'logout', label: 'Deslogar', desc: 'Remove o aparelho do WhatsApp. Para voltar, precisa ler um QR novo.', danger: true },
  delete: { ic: 'trash', label: 'Excluir conexão', desc: 'Desloga e apaga a conexão e as mensagens salvas. Não tem volta.', danger: true }
}

function availableActions(i) {
  const connected = i.status === 'open'
  const busy = i.status === 'qr' || i.status === 'connecting'
  return [
    !connected && !busy && 'connect',
    busy && 'qr',
    connected && 'send',
    'messages',
    'groups',
    'webhook',
    (connected || busy) && 'restart',
    (connected || busy) && 'disconnect',
    (i.phone || connected) && 'logout',
    'delete'
  ].filter(Boolean)
}

function openActions(name) {
  const i = instances.find(x => x.name === name)
  if (!i) return
  const st = STATUS[i.status] || { label: i.status, desc: '' }
  openModal(name, `
    <dl class="details">
      <dt>Status</dt><dd><span class="status st-${esc(i.status)}">${esc(st.label)}</span><div class="hint">${esc(st.desc)}</div></dd>
      ${i.phone ? `<dt>Número</dt><dd>+${esc(i.phone)}${i.profileName ? ` · ${esc(i.profileName)}` : ''}</dd>` : ''}
      <dt>Webhook</dt><dd>${i.webhookUrl ? esc(i.webhookUrl) : '<span class="muted">só o global, se houver</span>'}</dd>
      ${i.lastError && i.status !== 'open' ? `<dt>Último erro</dt><dd class="error">${esc(i.lastError)}</dd>` : ''}
      ${i.createdAt ? `<dt>Criada em</dt><dd>${esc(new Date(i.createdAt).toLocaleString('pt-BR'))}</dd>` : ''}
    </dl>
    <div class="actions-list">
      ${availableActions(i).map(a => `<button class="action ${ACTIONS[a].danger ? 'danger' : ''}" data-act="${a}">
        <span class="ic">${icon(ACTIONS[a].ic)}</span><span><b>${ACTIONS[a].label}</b><small>${ACTIONS[a].desc}</small></span></button>`).join('')}
    </div>`)
  $('#modal-body .actions-list').addEventListener('click', e => {
    const b = e.target.closest('[data-act]')
    if (b) runAction(name, b.dataset.act, b)
  })
}

async function runAction(name, act, btn) {
  const n = enc(name)
  try {
    if (btn) btn.disabled = true
    if (act === 'more') return openActions(name)
    if (act === 'connect') {
      await api(`/instances/${n}/connect`, { method: 'POST' })
      openQr(name)
    } else if (act === 'qr') openQr(name)
    else if (act === 'send') openSend(name)
    else if (act === 'messages') openMessages(name)
    else if (act === 'webhook') openWebhook(name)
    else if (act === 'groups') openGroups(name)
    else if (act === 'restart') {
      await api(`/instances/${n}/restart`, { method: 'POST' })
      toast('Reiniciando conexão')
      closeModal()
    } else if (act === 'disconnect') {
      await api(`/instances/${n}/disconnect`, { method: 'POST' })
      toast('Conexão pausada')
      closeModal()
    } else if (act === 'logout') {
      if (!confirm(`Deslogar "${name}"? O aparelho será removido do WhatsApp e será preciso ler o QR de novo.`)) return
      await api(`/instances/${n}/logout`, { method: 'POST' })
      closeModal()
    } else if (act === 'delete') {
      if (!confirm(`Excluir "${name}"? Isso desloga e apaga a conexão e as mensagens salvas.`)) return
      await api(`/instances/${n}`, { method: 'DELETE' })
      toast('Conexão excluída')
      closeModal()
    }
    await refresh()
  } catch (err) {
    toast(err.message)
  } finally {
    if (btn) btn.disabled = false
  }
}

$('#instances').addEventListener('click', e => {
  const el = e.target.closest('.inst')
  if (!el) return
  const btn = e.target.closest('button[data-act]')
  if (btn) runAction(el.dataset.name, btn.dataset.act, btn)
  else openActions(el.dataset.name)
})
$('#instances').addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.classList.contains('inst')) {
    e.preventDefault()
    openActions(e.target.dataset.name)
  }
})
$('#btn-new').addEventListener('click', () => openCreate())
$('#btn-new-empty').addEventListener('click', () => openCreate())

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
  openModal('Nova conexão', `
    <form id="create-form">
      <label>Nome
        <input name="name" placeholder="ex: vendas" pattern="[A-Za-z0-9_\\-]{1,64}" required autocapitalize="off" autocomplete="off">
        ${hint('Só para você identificar. Letras, números, "-" ou "_". Vai na URL da API: <code>/api/instances/<b>nome</b></code>.')}
      </label>
      <label>Webhook <span class="opt">(opcional)</span>
        <input name="webhookUrl" type="url" placeholder="https://seu-n8n.com/webhook/..." inputmode="url">
        ${hint('Endereço que recebe as mensagens desta conexão em tempo real (n8n, Make, seu sistema). Dá para mudar depois.')}
      </label>
      <label>Celular para código de pareamento <span class="opt">(opcional)</span>
        <input name="pairingPhone" placeholder="5511999990000" inputmode="tel">
        ${hint('Preencha só se não der para ler QR (ex.: o painel está no mesmo celular). Você recebe um código de 8 letras para digitar no WhatsApp.')}
      </label>
      <button type="submit">Criar e conectar</button>
    </form>`)
  $('#create-form').addEventListener('submit', async e => {
    e.preventDefault()
    const f = new FormData(e.target)
    const body = { name: f.get('name').trim(), webhookUrl: f.get('webhookUrl').trim() || undefined, pairingPhone: f.get('pairingPhone').trim() || undefined }
    const btn = e.target.querySelector('button[type=submit]')
    btn.disabled = true
    try {
      await api('/instances', { method: 'POST', body })
      await refresh()
      openQr(body.name)
    } catch (err) {
      toast(err.message)
    } finally {
      btn.disabled = false
    }
  })
}

function openQr(name) {
  openModal(`Conectar "${name}"`, `<div class="qr-box" id="qr-box"><p class="muted">Gerando QR code...</p></div>`, () => refresh().catch(() => {}))
  const tick = async () => {
    try {
      const d = await api(`/instances/${enc(name)}/qr`)
      const box = $('#qr-box')
      if (!box) return
      if (d.status === 'open') {
        box.innerHTML = `${bia('feliz', 72)}<p><b>Conectado!</b></p><p class="muted">A partir de agora eu aviso cada mensagem no webhook.</p>`
        clearInterval(modalTimer)
        refresh()
        setTimeout(closeModal, 1400)
      } else if (d.pairingCode) {
        box.innerHTML = `<div class="pairing">${esc(d.pairingCode)}</div>
          <ol class="steps"><li>No celular, abra o WhatsApp › <b>Aparelhos conectados</b></li><li>Toque em <b>Conectar um aparelho</b> › <b>Conectar com número de telefone</b></li><li>Digite o código acima</li></ol>`
      } else if (d.image) {
        box.innerHTML = `<img src="${d.image}" alt="QR code">
          <ol class="steps"><li>No celular, abra o WhatsApp › <b>Aparelhos conectados</b></li><li>Toque em <b>Conectar um aparelho</b> e aponte para o QR</li></ol>
          ${hint('O QR muda a cada ~20 segundos sozinho; esta tela acompanha.')}`
      } else if (d.status === 'close' || d.status === 'logged_out') {
        box.innerHTML = `<p class="muted">A conexão parou (o QR pode ter expirado).</p><button id="qr-retry">Gerar novo QR</button>`
        clearInterval(modalTimer)
        $('#qr-retry').onclick = () => runAction(name, 'connect')
      } else {
        box.innerHTML = `<p class="muted">Conectando...</p>`
      }
    } catch (err) {
      toast(err.message)
    }
  }
  tick()
  modalTimer = setInterval(tick, 2000)
}

function openSend(name) {
  openModal(`Enviar por "${name}"`, `
    <form id="send-form">
      <label>Número
        <input name="number" placeholder="5511999990000" inputmode="tel" required>
        ${hint('Com DDI e DDD, só números. O Ballys confere se o número tem WhatsApp e acerta o 9º dígito sozinho.')}
      </label>
      <label>Mensagem<textarea name="text" rows="3" required>Teste do Ballys ✅</textarea></label>
      <button type="submit">Enviar</button>
    </form>`)
  $('#send-form').addEventListener('submit', async e => {
    e.preventDefault()
    const f = new FormData(e.target)
    const btn = e.target.querySelector('button[type=submit]')
    btn.disabled = true
    try {
      await api(`/instances/${enc(name)}/messages/text`, { method: 'POST', body: { number: f.get('number'), text: f.get('text') } })
      toast('Mensagem enviada')
      closeModal()
    } catch (err) {
      toast(err.message)
    } finally {
      btn.disabled = false
    }
  })
}

async function openMessages(name) {
  openModal(`Mensagens de "${name}"`, `${hint('As 50 mais recentes salvas no banco. Verde = enviadas por esta conexão.')}<div class="msgs" id="msgs"><p class="muted">Carregando...</p></div>`)
  try {
    const rows = await api(`/instances/${enc(name)}/messages?limit=50`)
    $('#msgs').innerHTML = rows.length
      ? rows.map(m => `<div class="msg ${m.from_me ? 'me' : ''}">
          <div class="meta">${m.from_me ? 'para' : esc(m.push_name || 'de')} ${esc(m.remote_jid.split('@')[0])} · ${m.message_timestamp ? new Date(m.message_timestamp).toLocaleString('pt-BR') : ''}</div>
          <div>${esc(m.text || `[${m.message_type || 'mensagem'}]`)}</div></div>`).join('')
      : '<p class="muted">Nenhuma mensagem salva ainda.</p>'
  } catch (err) {
    toast(err.message)
  }
}

function payloadExample(name) {
  return JSON.stringify({
    event: 'messages.upsert',
    instance: name,
    data: { type: 'notify', text: 'Olá!', messageType: 'conversation', message: { key: { remoteJid: '5511999990000@s.whatsapp.net', fromMe: false, id: '3EB0...' }, pushName: 'Cliente' } },
    date_time: '2026-01-01T12:00:00.000Z'
  }, null, 2)
}

async function openWebhook(name) {
  let inst
  try {
    inst = await api(`/instances/${enc(name)}`)
  } catch (err) {
    return toast(err.message)
  }
  const selected = inst.webhookEvents?.length ? inst.webhookEvents : null
  const g = serverInfo?.webhook
  openModal(`Webhook de "${name}"`, `
    <form id="wh-form">
      ${hint('O webhook é o endereço que o Ballys chama (POST com JSON) a cada evento desta conexão. É assim que o n8n ou seu sistema fica sabendo das mensagens na hora.')}
      <label>URL
        <input name="webhookUrl" type="url" value="${esc(inst.webhookUrl || '')}" placeholder="https://seu-n8n.com/webhook/..." inputmode="url">
        ${hint('Deixe vazio para não ter webhook próprio (o global continua valendo, se existir).')}
      </label>
      <div>
        <label style="margin-bottom:6px">Eventos</label>
        ${hint(selected ? 'Só os marcados são enviados.' : 'Nenhum escolhido: vale a lista padrão do servidor (todos marcados abaixo).')}
        <div class="checks" style="margin-top:6px">
          ${EVENTS.map(ev => `<label class="check"><input type="checkbox" name="ev" value="${ev.id}" ${!selected || selected.includes(ev.id) ? 'checked' : ''}>
            <span><b>${ev.id}</b><small>${ev.desc}</small></span></label>`).join('')}
        </div>
      </div>
      ${g ? `<div class="note">${g.global ? 'Também existe um <b>webhook global</b> (<code>WEBHOOK_URL</code>) que recebe os eventos de todas as conexões.' : 'Não há webhook global configurado no servidor.'}
        ${g.tokenSet ? ' Cada chamada leva o cabeçalho <code>x-webhook-token</code> para você validar que veio do Ballys.' : ' Dica: defina <code>WEBHOOK_TOKEN</code> na stack para o n8n poder validar a origem.'}</div>` : ''}
      <details><summary class="hint" style="cursor:pointer">Ver exemplo do JSON enviado</summary><pre>${esc(payloadExample(name))}</pre></details>
      <div id="wh-result" hidden></div>
      <div class="row">
        <button type="button" class="ghost" id="wh-test">Testar</button>
        <button type="submit">Salvar</button>
      </div>
    </form>`)
  const form = $('#wh-form')
  const chosen = () => {
    const evs = [...form.querySelectorAll('input[name=ev]:checked')].map(i => i.value)
    // todos marcados = usar o padrão do servidor (fica vazio no banco)
    return evs.length === EVENTS.length ? [] : evs
  }
  $('#wh-test').addEventListener('click', async e => {
    const out = $('#wh-result')
    e.target.disabled = true
    try {
      const url = form.webhookUrl.value.trim() || undefined
      const r = await api(`/instances/${enc(name)}/webhook/test`, { method: 'POST', body: { url } })
      out.className = `result ${r.ok ? 'ok' : 'bad'}`
      out.textContent = r.ok
        ? `✓ Recebido (HTTP ${r.status}, ${r.ms} ms). Procure o evento "webhook.test" no destino.`
        : `✕ Falhou: ${r.status ? `HTTP ${r.status}` : r.error} (${r.ms} ms)`
    } catch (err) {
      out.className = 'result bad'
      out.textContent = `✕ ${err.message}`
    }
    out.hidden = false
    e.target.disabled = false
  })
  form.addEventListener('submit', async e => {
    e.preventDefault()
    if (!form.querySelectorAll('input[name=ev]:checked').length) return toast('Marque ao menos um evento')
    try {
      await api(`/instances/${enc(name)}`, { method: 'PATCH', body: { webhookUrl: form.webhookUrl.value.trim(), webhookEvents: chosen() } })
      toast('Webhook salvo')
      closeModal()
      refresh()
    } catch (err) {
      toast(err.message)
    }
  })
}

async function openGroups(name) {
  const inst = instances.find(x => x.name === name) || {}
  openModal(`Grupos de "${name}"`, `
    ${hint('<b>Acompanhar</b> marca o grupo como fonte (ex.: grupo de ofertas de onde a automação captura). O webhook recebe <code>watched: true</code> nas mensagens desses grupos. Toque no ID para copiar.')}
    <label class="check" style="border:1px solid var(--border);border-radius:10px">
      <input type="checkbox" class="switch" id="gr-only" ${inst.onlyWatchedGroups ? 'checked' : ''}>
      <span><b style="font:inherit;font-weight:500">Mandar ao webhook só os grupos acompanhados</b><small>Ideal para o número que só lê ofertas: as outras conversas ficam no banco e não disparam o n8n.</small></span>
    </label>
    <input id="gr-search" type="search" placeholder="Buscar grupo pelo nome ou ID" autocomplete="off" style="margin:12px 0 8px">
    <div class="groups" id="gr-list"><p class="muted">Carregando grupos...</p></div>
    <div class="row" style="margin-top:12px"><button type="button" class="ghost" id="gr-refresh">Atualizar lista</button></div>`)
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
      $('#gr-list').innerHTML = `<p class="error">${esc(err.message)}</p>`
    }
  }
  $('#gr-search').addEventListener('input', render)
  $('#gr-refresh').addEventListener('click', () => load(true))
  $('#gr-only').addEventListener('change', async e => {
    try {
      await api(`/instances/${enc(name)}`, { method: 'PATCH', body: { onlyWatchedGroups: e.target.checked } })
      inst.onlyWatchedGroups = e.target.checked
      toast(e.target.checked ? 'Webhook só com os grupos acompanhados' : 'Webhook com todas as conversas')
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

// --- guia ---

function renderGuide() {
  const base = location.origin
  const sections = [
    ['Começando em 3 passos', `
      <ol class="steps" style="color:inherit">
        <li>Em <b>Conexões</b>, toque em <b>Nova conexão</b> e dê um nome (ex.: <code>vendas</code>).</li>
        <li>No celular do número: WhatsApp › Aparelhos conectados › Conectar um aparelho, e leia o QR.</li>
        <li>Pronto. Configure um <b>webhook</b> para receber as mensagens e use a <b>API</b> para enviar.</li>
      </ol>`],
    ['O que significa cada status', `<table>${Object.entries(STATUS).map(([k, s]) => `<tr><td><span class="status st-${k}">${s.label}</span></td><td>${s.desc}</td></tr>`).join('')}</table>`],
    ['Ações de uma conexão', `<table>${Object.values(ACTIONS).map(a => `<tr><td><span class="ic-inline">${icon(a.ic)}</span><b>${a.label}</b></td><td>${a.desc}</td></tr>`).join('')}</table>`],
    ['Webhooks: receber mensagens', `
      <p>Webhook é um endereço (URL) que o Ballys chama com um <code>POST</code> em JSON sempre que algo acontece. É assim que o n8n, o Make ou seu sistema recebem as mensagens na hora.</p>
      <ul>
        <li><b>Global</b> (<code>WEBHOOK_URL</code> na stack): recebe os eventos de <i>todas</i> as conexões.</li>
        <li><b>Por conexão</b> (toque na conexão › Webhook): só os eventos daquela conexão. Dá para escolher quais eventos.</li>
        <li><b>Token</b> (<code>WEBHOOK_TOKEN</code>): vai no cabeçalho <code>x-webhook-token</code>; confira no destino para aceitar só o que veio do Ballys.</li>
        <li>Se o destino falhar, o Ballys tenta de novo até 3 vezes.</li>
      </ul>
      <table>${EVENTS.map(ev => `<tr><td><code>${ev.id}</code></td><td>${ev.desc}</td></tr>`).join('')}</table>
      <p class="hint">Exemplo do JSON de uma mensagem recebida:</p><pre>${esc(payloadExample('vendas'))}</pre>`],
    ['API: enviar mensagens de outro sistema', `
      <p>Toda chamada leva a API key no cabeçalho <code>apikey</code> (ou <code>Authorization: Bearer</code>).</p>
      <pre>curl -X POST ${esc(base)}/api/instances/vendas/messages/text \\
  -H "apikey: SUA_API_KEY" -H "content-type: application/json" \\
  -d '{"number":"5511999990000","text":"Olá!"}'</pre>
      <table>
        <tr><td><code>GET /api/instances</code></td><td>lista as conexões e o status</td></tr>
        <tr><td><code>POST /api/instances</code></td><td>cria (<code>name</code>, <code>webhookUrl</code>, <code>pairingPhone</code>)</td></tr>
        <tr><td><code>GET …/:nome/qr</code></td><td>QR code atual (imagem em base64)</td></tr>
        <tr><td><code>POST …/:nome/messages/text</code></td><td>envia texto</td></tr>
        <tr><td><code>POST …/:nome/messages/media</code></td><td>envia imagem, vídeo, áudio (<code>ptt: true</code> = áudio de voz) ou documento, por <code>url</code> ou <code>base64</code></td></tr>
        <tr><td><code>GET …/:nome/messages</code></td><td>mensagens salvas (<code>?number=</code> filtra por contato)</td></tr>
        <tr><td><code>POST …/:nome/check-numbers</code></td><td>confere se números têm WhatsApp</td></tr>
        <tr><td><code>GET /health</code></td><td>saúde do servidor (sem API key), para monitoramento</td></tr>
      </table>`],
    ['Cuidados para o número não cair', `
      <p>O Ballys já envia como uma pessoa: fila de uma mensagem por vez, tempo de reação, marca como lido, mostra "digitando..." ou "gravando áudio..." e só fica online enquanto envia. Os valores ativos estão em <b>Ajustes › Este servidor</b>; detalhes em <code>docs/anti-banimento.md</code>.</p>
      <ul>
        <li>Contato novo é o maior risco: há um teto diário (<code>NEW_CONTACTS_PER_DAY</code>). Em número novo, comece com 10 a 20.</li>
        <li>Áudio de voz: mande OGG/Opus com <code>"ptt": true</code> e <code>"seconds"</code> com a duração.</li>
        <li>Evite disparo em massa para quem não tem você salvo ou nunca conversou com você.</li>
        <li>Espace os envios e varie o texto; mensagens idênticas em sequência chamam atenção.</li>
        <li>Use <b>Reiniciar</b> antes de <b>Deslogar</b>: deslogar obriga a parear de novo.</li>
        <li>Não deixe o mesmo número conectado em várias ferramentas ao mesmo tempo.</li>
      </ul>`],
    ['Glossário', `<table>
        <tr><td><b>Conexão</b></td><td>Um número de WhatsApp ligado ao Ballys. Na API se chama <i>instance</i>.</td></tr>
        <tr><td><b>Aparelho conectado</b></td><td>Como o WhatsApp enxerga o Ballys: igual ao WhatsApp Web. O celular continua funcionando normalmente.</td></tr>
        <tr><td><b>QR code / pareamento</b></td><td>O jeito de autorizar o Ballys pelo celular. Só é preciso uma vez; depois a sessão fica salva no banco.</td></tr>
        <tr><td><b>Sessão</b></td><td>As chaves que mantêm o número logado. Ficam no Postgres, por isso reiniciar o servidor não pede QR de novo.</td></tr>
        <tr><td><b>Webhook</b></td><td>Um endereço que recebe, na hora, cada mensagem e mudança de status.</td></tr>
        <tr><td><b>API key</b></td><td>A senha do painel e da API. Quem tem a chave controla todos os números: guarde bem.</td></tr>
        <tr><td><b>JID</b></td><td>O "endereço" de um contato no WhatsApp, como <code>5511999990000@s.whatsapp.net</code>. Grupos terminam em <code>@g.us</code>.</td></tr>
        <tr><td><b>PTT</b></td><td>"Push to talk": o áudio que chega como gravado na hora, com a onda sonora.</td></tr>
      </table>`],
    ['Instalar no celular', `
      <ul>
        <li><b>Android (Chrome):</b> menu ⋮ › <b>Instalar app</b> (ou o botão "Instalar app" no topo).</li>
        <li><b>iPhone (Safari):</b> botão Compartilhar › <b>Adicionar à Tela de Início</b>.</li>
      </ul>
      <p class="hint">O app abre em tela cheia, como um aplicativo. A API key fica salva só no aparelho.</p>`]
  ]
  $('#guide').innerHTML = `<div class="bia-say">${bia('oi', 36)}<p>Oi! Eu sou a <b>Bia</b>. Fico de olho nos seus números e explico cada parte do Ballys. Comece pelos 3 passos abaixo; o resto você consulta quando precisar.</p></div>` + sections.map(([t, b], i) => `<details ${i === 0 ? 'open' : ''}><summary>${t}</summary><div class="body">${b}</div></details>`).join('')
}

// proteção contra banimento: valores vêm das variáveis de ambiente (docs/anti-banimento.md)
const sec = ms => `${(ms / 1000).toLocaleString('pt-BR', { maximumFractionDigits: 1 })}s`
const yn = v => (v ? 'sim' : 'não')
function antiBanTable({ humanize: h, rateLimit: r }) {
  const row = (label, value, env, desc) => `<tr><td class="muted">${label}</td><td>${value} <span class="hint">(<code>${env}</code>: ${desc})</span></td></tr>`
  return `<p style="margin-top:12px"><b>Proteção contra banimento</b></p>
    ${hint('Cada envio imita uma pessoa: abre a conversa, lê, mostra "digitando..." e respeita um ritmo. Um envio leva de 3 a 15 segundos de propósito.')}
    <table class="guide" style="font-size:13px"><tbody>
      ${row('Comportamento humano', yn(h.enabled), 'HUMANIZE', 'digitando/gravando e tempo de reação')}
      ${row('Tempo de reação', `${sec(h.reactionMinMs)} a ${sec(h.reactionMaxMs)}`, 'REACTION_MIN_MS / MAX', 'espera antes de começar a digitar')}
      ${row('"digitando..."', `${h.typingCharsPerSec} letras/s, ${sec(h.typingMinMs)} a ${sec(h.typingMaxMs)}`, 'TYPING_*', 'proporcional ao tamanho do texto')}
      ${row('"gravando áudio..."', `${sec(h.recordingMinMs)} a ${sec(h.recordingMaxMs)}`, 'RECORDING_*', 'quando o áudio não informa a duração')}
      ${row('Ler antes de responder', yn(h.readBeforeReply), 'READ_BEFORE_REPLY', 'tiques azuis antes da resposta')}
      ${row('Ler ao receber', h.autoRead ? `sim, após ${sec(h.autoReadMinMs)} a ${sec(h.autoReadMaxMs)}` : 'não', 'AUTO_READ', 'marca como lida mesmo sem responder')}
      ${row('Volta para offline', `após ${sec(h.offlineAfterMs)} parado`, 'OFFLINE_AFTER_MS', 'online só enquanto envia')}
      ${row('Intervalo entre envios', `mín. ${sec(r.minIntervalMs)}`, 'SEND_MIN_INTERVAL_MS', 'por conexão')}
      ${row('Limite de envios', `${r.perMinute}/min, ${r.perHour}/hora`, 'SEND_PER_MINUTE / HOUR', 'acima disso a mensagem espera a vez')}
      ${row('Contatos novos por dia', r.newContactsPerDay || 'sem limite', 'NEW_CONTACTS_PER_DAY', 'primeira mensagem para quem nunca conversou; o maior risco')}
      ${row('Fila máxima', r.maxQueue, 'SEND_MAX_QUEUE', 'acima disso a API responde 429')}
    </tbody></table>`
}

// --- ajustes ---

const seg = (key, options) => `<div class="seg" data-key="${key}">${options.map(([v, l]) => `<button type="button" data-val="${v}" class="${String(prefs[key]) === String(v) ? 'on' : ''}">${l}</button>`).join('')}</div>`

function renderSettings() {
  const info = serverInfo
  $('#settings').innerHTML = `
    <div class="set"><div class="set-head"><b>Tema</b>${seg('theme', [['auto', 'Automático'], ['light', 'Claro'], ['dark', 'Escuro']])}</div>
      ${hint('Automático segue o modo do celular ou computador.')}</div>
    <div class="set"><div class="set-head"><b>Cor de destaque</b></div>
      <div class="swatches">${ACCENTS.map(c => `<button type="button" class="swatch ${prefs.accent === c ? 'on' : ''}" data-accent="${c}" style="background:${c}" aria-label="Cor ${c}"></button>`).join('')}
        <label class="swatch" style="background:conic-gradient(red,yellow,lime,cyan,blue,magenta,red);cursor:pointer" title="Outra cor"><input type="color" id="accent-custom" value="${esc(prefs.accent)}" style="opacity:0;width:0;height:0;padding:0;border:0"></label></div></div>
    <div class="set"><div class="set-head"><b>Densidade</b>${seg('density', [['comfortable', 'Confortável'], ['compact', 'Compacta']])}</div>
      ${hint('Compacta cabe mais conexões na tela.')}</div>
    <div class="set"><div class="set-head"><b>Mostrar a Bia e as explicações</b><input type="checkbox" class="switch" id="hints-toggle" ${prefs.hints ? 'checked' : ''}></div>
      ${hint('Os avisos da Bia e os textos cinza que explicam cada coisa. Desligue quando já conhecer o painel.')}</div>
    <div class="set"><div class="set-head"><b>Atualização automática</b>${seg('poll', [[3, '3s'], [5, '5s'], [15, '15s'], [0, 'Off']])}</div>
      ${hint('De quanto em quanto tempo o status das conexões é recarregado. Pausa sozinho com o app em segundo plano.')}</div>
    <div class="set"><label><b style="font-size:14px">Nome do painel</b><input id="brand-input" maxlength="30" value="${esc(prefs.brand)}"></label>
      ${hint('Aparece no topo e na aba do navegador. Útil se você tem mais de um servidor.')}</div>
    ${info ? `<div class="set"><div class="set-head"><b>Este servidor</b></div>
      <table class="guide" style="font-size:13px"><tbody>
        <tr><td class="muted">Nome no celular</td><td><code>${esc(info.browserName)}</code> <span class="hint">(<code>BROWSER_NAME</code>: como aparece em Aparelhos conectados)</span></td></tr>
        <tr><td class="muted">Salvar mensagens</td><td>${info.storeMessages ? 'sim' : 'não'} <span class="hint">(<code>STORE_MESSAGES</code>: guarda no Postgres para listar e reenviar)</span></td></tr>
        <tr><td class="muted">Histórico completo</td><td>${info.syncFullHistory ? 'sim' : 'não'} <span class="hint">(<code>SYNC_FULL_HISTORY</code>: baixa conversas antigas ao conectar)</span></td></tr>
        <tr><td class="muted">Webhook global</td><td>${info.webhook.global ? 'ativo' : 'não'}${info.webhook.tokenSet ? ', com token' : ''} <span class="hint">(<code>WEBHOOK_URL</code>)</span></td></tr>
        <tr><td class="muted">Eventos padrão</td><td>${info.webhook.events.map(e => `<code>${esc(e)}</code>`).join(' ')}</td></tr>
        <tr><td class="muted">Tentativas de QR</td><td>${esc(info.qrMaxAttempts)} <span class="hint">(<code>QR_MAX_ATTEMPTS</code>)</span></td></tr>
      </tbody></table>
      ${info.humanize ? antiBanTable(info) : ''}
      ${hint('Estes valores vêm das variáveis de ambiente da stack; mude lá e reinicie o serviço.')}</div>` : ''}
    <div class="set"><div class="set-head"><b>Sessão</b><button type="button" class="danger small" id="btn-logout-panel">Sair do painel</button></div>
      ${hint('Apaga a API key deste aparelho. As conexões continuam funcionando no servidor.')}</div>
    <button type="button" class="ghost" id="prefs-reset">Restaurar aparência padrão</button>`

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
window.addEventListener('online', () => { updateOnline(); apiKey && refresh().catch(() => {}) })
window.addEventListener('offline', updateOnline)
updateOnline()

// volta para o app depois de um tempo em segundo plano: atualiza na hora
document.addEventListener('visibilitychange', () => { if (!document.hidden && apiKey) refresh().catch(() => {}) })

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {})

applyPrefs()
if (apiKey) showPanel().catch(() => showLogin())
else showLogin()
