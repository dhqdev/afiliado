// Painel Ballys: JS puro, sem build. A API key fica só no navegador (localStorage).
const $ = sel => document.querySelector(sel)
const KEY = 'ballys.apikey'
const STATUS_LABEL = { open: 'Conectado', qr: 'Aguardando QR', connecting: 'Conectando', close: 'Desconectado', logged_out: 'Deslogado' }

let apiKey = ''
try { apiKey = localStorage.getItem(KEY) || '' } catch {}
let pollTimer = null
let modalTimer = null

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

const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])

// --- login ---

function showLogin() {
  $('#login').hidden = false
  $('#panel').hidden = true
  $('#btn-refresh').hidden = true
  $('#btn-logout-panel').hidden = true
  clearInterval(pollTimer)
}

async function showPanel() {
  $('#login').hidden = true
  $('#panel').hidden = false
  $('#btn-refresh').hidden = false
  $('#btn-logout-panel').hidden = false
  await refresh()
  clearInterval(pollTimer)
  pollTimer = setInterval(() => refresh().catch(() => {}), 5000)
}

function logoutPanel() {
  apiKey = ''
  try { localStorage.removeItem(KEY) } catch {}
  showLogin()
}

$('#login-form').addEventListener('submit', async e => {
  e.preventDefault()
  apiKey = $('#login-key').value.trim()
  try {
    await api('/instances')
    try { localStorage.setItem(KEY, apiKey) } catch {}
    $('#login-error').hidden = true
    await showPanel()
  } catch (err) {
    $('#login-error').textContent = err.message
    $('#login-error').hidden = false
  }
})

$('#btn-logout-panel').addEventListener('click', logoutPanel)
$('#btn-refresh').addEventListener('click', () => refresh().catch(err => toast(err.message)))

// --- lista ---

async function refresh() {
  const list = await api('/instances')
  const open = list.filter(i => i.status === 'open').length
  $('#summary').textContent = list.length ? `${open} de ${list.length} conectada(s)` : ''
  $('#empty').hidden = list.length > 0
  $('#instances').innerHTML = list.map(card).join('')
}

function card(i) {
  const connected = i.status === 'open'
  const busy = i.status === 'qr' || i.status === 'connecting'
  return `
  <div class="inst" data-name="${esc(i.name)}">
    <div class="inst-head">
      <span class="inst-name">${esc(i.name)}</span>
      <span class="badge st-${esc(i.status)}">${esc(STATUS_LABEL[i.status] || i.status)}</span>
    </div>
    <div class="inst-meta">
      ${i.phone ? `📱 +${esc(i.phone)}${i.profileName ? ` · ${esc(i.profileName)}` : ''}<br>` : ''}
      ${i.webhookUrl ? `🔗 ${esc(i.webhookUrl)}<br>` : ''}
      ${i.lastError && !connected ? `⚠️ ${esc(i.lastError)}` : ''}
    </div>
    <div class="actions">
      ${!connected && !busy ? `<button class="small" data-act="connect">Conectar</button>` : ''}
      ${busy ? `<button class="small" data-act="qr">Ver QR</button>` : ''}
      ${connected ? `<button class="small" data-act="send">Enviar teste</button>` : ''}
      <button class="small ghost" data-act="messages">Mensagens</button>
      <button class="small ghost" data-act="webhook">Webhook</button>
      ${connected || busy ? `<button class="small ghost" data-act="restart">Reiniciar</button>` : ''}
      ${connected || busy ? `<button class="small ghost" data-act="disconnect">Pausar</button>` : ''}
      ${i.phone || connected ? `<button class="small danger" data-act="logout">Deslogar</button>` : ''}
      <button class="small danger" data-act="delete">Excluir</button>
    </div>
  </div>`
}

$('#instances').addEventListener('click', async e => {
  const btn = e.target.closest('button[data-act]')
  if (!btn) return
  const name = btn.closest('.inst').dataset.name
  const n = encodeURIComponent(name)
  const act = btn.dataset.act
  try {
    btn.disabled = true
    if (act === 'connect') {
      await api(`/instances/${n}/connect`, { method: 'POST' })
      openQr(name)
    } else if (act === 'qr') openQr(name)
    else if (act === 'send') openSend(name)
    else if (act === 'messages') openMessages(name)
    else if (act === 'webhook') openWebhook(name)
    else if (act === 'restart') await api(`/instances/${n}/restart`, { method: 'POST' })
    else if (act === 'disconnect') await api(`/instances/${n}/disconnect`, { method: 'POST' })
    else if (act === 'logout') {
      if (!confirm(`Deslogar "${name}"? O aparelho será removido do WhatsApp e será preciso ler o QR de novo.`)) return
      await api(`/instances/${n}/logout`, { method: 'POST' })
    } else if (act === 'delete') {
      if (!confirm(`Excluir "${name}"? Isso desloga e apaga a conexão e as mensagens salvas.`)) return
      await api(`/instances/${n}`, { method: 'DELETE' })
    }
    await refresh()
  } catch (err) {
    toast(err.message)
  } finally {
    btn.disabled = false
  }
})

$('#create-form').addEventListener('submit', async e => {
  e.preventDefault()
  const f = new FormData(e.target)
  const body = { name: f.get('name').trim(), webhookUrl: f.get('webhookUrl').trim() || undefined, pairingPhone: f.get('pairingPhone').trim() || undefined }
  try {
    await api('/instances', { method: 'POST', body })
    e.target.reset()
    await refresh()
    openQr(body.name)
  } catch (err) {
    toast(err.message)
  }
})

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
}
$('#modal-close').addEventListener('click', () => $('#modal').close())

function openQr(name) {
  openModal(`Conectar "${name}"`, `<div class="qr-box" id="qr-box"><p class="muted">Gerando QR code...</p></div>`)
  const tick = async () => {
    try {
      const d = await api(`/instances/${encodeURIComponent(name)}/qr`)
      const box = $('#qr-box')
      if (!box) return
      if (d.status === 'open') {
        box.innerHTML = `<p>✅ Conectado!</p>`
        clearInterval(modalTimer)
        refresh()
        setTimeout(() => $('#modal').close(), 1200)
      } else if (d.pairingCode) {
        box.innerHTML = `<p>No celular: WhatsApp › Aparelhos conectados › Conectar com número de telefone, e digite:</p>
          <div class="pairing">${esc(d.pairingCode)}</div>`
      } else if (d.image) {
        box.innerHTML = `<img src="${d.image}" alt="QR code"><p class="muted">WhatsApp › Aparelhos conectados › Conectar um aparelho</p>`
      } else if (d.status === 'close' || d.status === 'logged_out') {
        box.innerHTML = `<p class="muted">A conexão parou (QR expirou?). Feche e clique em Conectar de novo.</p>`
        clearInterval(modalTimer)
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
  openModal(`Enviar mensagem por "${name}"`, `
    <form id="send-form">
      <label>Número (com DDI e DDD)<input name="number" placeholder="5511999990000" required></label>
      <label>Mensagem<input name="text" value="Teste do Ballys ✅" required></label>
      <button type="submit">Enviar</button>
    </form>`)
  $('#send-form').addEventListener('submit', async e => {
    e.preventDefault()
    const f = new FormData(e.target)
    try {
      await api(`/instances/${encodeURIComponent(name)}/messages/text`, { method: 'POST', body: { number: f.get('number'), text: f.get('text') } })
      toast('Mensagem enviada')
      $('#modal').close()
    } catch (err) {
      toast(err.message)
    }
  })
}

async function openMessages(name) {
  openModal(`Últimas mensagens de "${name}"`, `<div class="msgs" id="msgs"><p class="muted">Carregando...</p></div>`)
  try {
    const rows = await api(`/instances/${encodeURIComponent(name)}/messages?limit=50`)
    $('#msgs').innerHTML = rows.length
      ? rows.map(m => `<div class="msg ${m.from_me ? 'me' : ''}">
          <div class="muted">${m.from_me ? 'Enviada para' : esc(m.push_name || 'Recebida de')} ${esc(m.remote_jid)} · ${m.message_timestamp ? new Date(m.message_timestamp).toLocaleString('pt-BR') : ''}</div>
          <div>${esc(m.text || `[${m.message_type || 'mensagem'}]`)}</div></div>`).join('')
      : '<p class="muted">Nenhuma mensagem salva ainda.</p>'
  } catch (err) {
    toast(err.message)
  }
}

async function openWebhook(name) {
  const inst = await api(`/instances/${encodeURIComponent(name)}`)
  openModal(`Webhook de "${name}"`, `
    <form id="wh-form">
      <label>URL (vazio = sem webhook próprio)<input name="webhookUrl" type="url" value="${esc(inst.webhookUrl || '')}"></label>
      <label>Eventos (separados por vírgula; vazio = padrão)<input name="events" value="${esc((inst.webhookEvents || []).join(','))}" placeholder="connection.update,qrcode.updated,messages.upsert,messages.update"></label>
      <button type="submit">Salvar</button>
    </form>`)
  $('#wh-form').addEventListener('submit', async e => {
    e.preventDefault()
    const f = new FormData(e.target)
    const events = f.get('events').split(',').map(s => s.trim()).filter(Boolean)
    try {
      await api(`/instances/${encodeURIComponent(name)}`, { method: 'PATCH', body: { webhookUrl: f.get('webhookUrl').trim(), webhookEvents: events } })
      toast('Webhook salvo')
      $('#modal').close()
      refresh()
    } catch (err) {
      toast(err.message)
    }
  })
}

if (apiKey) showPanel().catch(() => showLogin())
else showLogin()
