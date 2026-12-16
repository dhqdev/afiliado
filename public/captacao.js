// Automação › Captação: pega os participantes dos grupos de um número e guarda os números no painel,
// organizados por grupo, para copiar ou baixar em planilha. Não manda mensagem para ninguém.
// Usa os ajudantes do app.js e do afiliados.js (api, esc, icon, relTime...).
/* global $, api, esc, hint, icon, aficon, toast, openModal, closeModal, enc, fmtNum, relTime, paneHead, momoBox, copy, apiKey */
/* exported secCaptacao, openParticipantes, fmtPhone */

const capState = { grupo: '', q: '', inst: null, pane: null }

const fmtPhone = p => {
  const d = String(p || '')
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) return `(${d.slice(2, 4)}) ${d.slice(4, -4)}-${d.slice(-4)}`
  return d ? `+${d}` : 'número oculto pelo grupo'
}
const initial = c => esc((c.nome || '#').trim()[0]?.toUpperCase() || '#')
const capQs = (extra = {}) => {
  const qs = new URLSearchParams(extra)
  if (capState.grupo) qs.set('grupo', capState.grupo)
  if (capState.q) qs.set('q', capState.q)
  return qs
}

async function secCaptacao(inst, pane) {
  capState.inst = inst
  capState.pane = pane
  pane.innerHTML = `${paneHead('Captação', `Pegue os números de quem está nos grupos do <b>${esc(inst.name)}</b> e guarde aqui, separados por grupo. Daqui dá para copiar ou baixar em planilha.`,
    `<button type="button" class="small" id="cap-captar">${icon('users')}Captar de um grupo</button>`)}
    <div class="kpis" id="cap-kpis"></div>
    <div class="card">
      <div class="cap-filtros">
        <input type="search" id="cap-q" placeholder="Buscar por nome ou número" value="${esc(capState.q)}" autocomplete="off">
        <select id="cap-gr"><option value="">Todos os grupos</option></select>
      </div>
      <div class="row-end cap-bar">
        <span class="muted" id="cap-count"></span>
        <button type="button" class="ghost small" id="cap-copiar">${icon('copy')}Copiar números</button>
        <button type="button" class="ghost small" id="cap-csv">${icon('download')}Baixar planilha</button>
      </div>
      <div class="cap-list" id="cap-list"><p class="muted">Carregando…</p></div>
      <div class="row-end"><button type="button" class="ghost small" id="cap-mais" hidden>Carregar mais</button></div>
    </div>
    <div class="row-end"><button type="button" class="ghost small danger-t" id="cap-limpar">${icon('trash')}Apagar os contatos&nbsp;<span id="cap-limpar-o">de todos os grupos</span></button></div>`
  const base = `/afiliados/captacao/${enc(inst.name)}`
  let lista = []
  let total = 0
  const load = async (append = false) => {
    const r = await api(`${base}/contatos?${capQs({ limit: 100, offset: append ? lista.length : 0 })}`)
    lista = append ? lista.concat(r.contatos) : r.contatos
    total = r.total
    const sel = $('#cap-gr')
    if (!sel) return
    sel.innerHTML = `<option value="">Todos os grupos</option>${r.grupos.map(g => `<option value="${esc(g.id)}" ${capState.grupo === g.id ? 'selected' : ''}>${esc(g.nome || g.id)} (${fmtNum(g.n)})</option>`).join('')}`
    const todos = r.grupos.reduce((a, g) => a + g.n, 0)
    const kpi = (label, value, sub) => `<div class="kpi"><small>${label}</small><b>${value}</b><span>${sub}</span></div>`
    $('#cap-kpis').innerHTML = kpi('Contatos', fmtNum(todos), 'guardados deste número') + kpi('Captados hoje', fmtNum(r.hoje), 'novos na lista')
      + kpi('Grupos', fmtNum(r.grupos.length), 'de onde vieram') + kpi(capState.grupo || capState.q ? 'Neste filtro' : 'Com número', fmtNum(r.comNumero), capState.grupo || capState.q ? `${fmtNum(total)} contatos` : 'o resto o grupo esconde')
    $('#cap-limpar-o').textContent = capState.grupo ? 'deste grupo' : 'de todos os grupos'
    paint()
  }
  const paint = () => {
    const el = $('#cap-list')
    if (!el) return
    $('#cap-count').textContent = `${fmtNum(total)} contato${total === 1 ? '' : 's'}`
    $('#cap-mais').hidden = lista.length >= total
    el.innerHTML = lista.length ? lista.map(capRow).join('')
      : capState.grupo || capState.q ? '<p class="muted">Nenhum contato com esse filtro.</p>'
        : `<div class="empty small">${momoBox('oi', 'Toque em <b>Captar de um grupo</b> (ou em <b>Participantes</b> na aba Grupos), escolha quem quer guardar e os números aparecem aqui.')}</div>`
  }
  let t = null
  $('#cap-q').addEventListener('input', e => {
    clearTimeout(t)
    t = setTimeout(() => { capState.q = e.target.value.trim(); load() }, 300)
  })
  $('#cap-gr').addEventListener('change', e => { capState.grupo = e.target.value; load() })
  $('#cap-mais').addEventListener('click', () => load(true))
  $('#cap-captar').addEventListener('click', () => pickGrupo(inst))
  const csv = async () => {
    const res = await fetch(`/api${base}/contatos.csv?${capQs()}`, { headers: { apikey: apiKey } })
    if (!res.ok) throw new Error(`erro ${res.status}`)
    return res
  }
  $('#cap-csv').addEventListener('click', async () => {
    try {
      const blob = await (await csv()).blob()
      const a = document.createElement('a')
      a.href = URL.createObjectURL(blob)
      a.download = `contatos-${inst.name}.csv`
      a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 5000)
    } catch (err) {
      toast(err.message)
    }
  })
  $('#cap-copiar').addEventListener('click', async () => {
    try {
      const linhas = (await (await csv()).text()).replace(/^\uFEFF/, '').split('\n').slice(1)
      const nums = linhas.map(l => l.split(';')[0]).filter(Boolean)
      if (!nums.length) return toast('Nenhum número para copiar')
      await copy(nums.join('\n'), `${fmtNum(nums.length)} números copiados`)
    } catch (err) {
      toast(err.message)
    }
  })
  $('#cap-limpar').addEventListener('click', async () => {
    const qual = capState.grupo ? `os contatos de "${$('#cap-gr').selectedOptions[0]?.textContent || 'este grupo'}"` : 'todos os contatos captados por este número'
    if (!confirm(`Apagar ${qual}? Dá para captar de novo depois.`)) return
    try {
      const r = await api(`${base}/limpar`, { method: 'POST', body: { grupo: capState.grupo || null } })
      toast(`${fmtNum(r.removidos)} contatos apagados`)
      capState.grupo = ''
      load()
    } catch (err) {
      toast(err.message)
    }
  })
  $('#cap-list').addEventListener('click', async e => {
    const b = e.target.closest('[data-acao]')
    if (!b) return
    if (b.dataset.acao === 'copiar') return copy(b.dataset.phone, 'Número copiado')
    try {
      await api(`${base}/remover`, { method: 'POST', body: { jid: b.closest('[data-jid]').dataset.jid } })
      load()
    } catch (err) {
      toast(err.message)
    }
  })
  try {
    await load()
  } catch (err) {
    $('#cap-list').innerHTML = `<p class="error">${esc(err.message)}</p>`
  }
}

function capRow(c) {
  return `<div class="cap-row" data-jid="${esc(c.jid)}">
    <span class="avatar sm cap-av">${initial(c)}</span>
    <div class="cap-info">
      <div class="cap-name">${esc(c.nome || fmtPhone(c.phone))}${c.admin ? '<span class="tag">admin</span>' : ''}</div>
      <small class="muted">${[c.nome && c.phone ? esc(fmtPhone(c.phone)) : '', esc(c.grupo || ''), `captado ${relTime(c.captadoEm)}`].filter(Boolean).join(' · ')}</small>
    </div>
    <div class="cap-acoes">
      ${c.phone ? `<button type="button" class="icon-btn" data-acao="copiar" data-phone="${esc(c.phone)}" title="Copiar o número" aria-label="Copiar o número">${icon('copy')}</button>` : ''}
      <button type="button" class="icon-btn" data-acao="remover" title="Tirar da lista" aria-label="Tirar da lista">${aficon('x')}</button>
    </div>
  </div>`
}

// --- escolher um grupo e ver os participantes ---

async function pickGrupo(inst) {
  if (inst.status !== 'open') return toast('Conecte o número para ver os grupos')
  openModal('Captar de um grupo', `<p class="muted">Escolha o grupo para ver quem está nele.</p>
    <input type="search" id="pg-q" placeholder="Buscar grupo" autocomplete="off">
    <div class="groups" id="pg-list"><p class="muted">Carregando grupos…</p></div>`)
  let groups = []
  const paint = () => {
    const q = ($('#pg-q')?.value || '').trim().toLowerCase()
    const list = groups.filter(g => !q || String(g.subject || '').toLowerCase().includes(q))
    const el = $('#pg-list')
    if (el) el.innerHTML = list.length ? list.map(g => `<button type="button" class="group pg-row" data-id="${esc(g.id)}">
        <div class="group-info"><div class="group-name">${esc(g.subject || '(sem nome)')}${g.watched ? '<span class="tag">acompanhado</span>' : ''}</div>
        <div class="hint">${fmtNum(g.size)} participantes</div></div>${icon('chevron')}</button>`).join('') : '<p class="muted">Nenhum grupo.</p>'
  }
  try {
    groups = (await api(`/instances/${enc(inst.name)}/groups`)).filter(g => !g.isCommunity).sort((a, b) => (b.size || 0) - (a.size || 0))
    paint()
  } catch (err) {
    $('#pg-list').innerHTML = `<p class="error">${esc(err.message)}</p>`
  }
  $('#pg-q').addEventListener('input', paint)
  $('#pg-list').addEventListener('click', e => {
    const b = e.target.closest('[data-id]')
    if (!b) return
    const g = groups.find(x => x.id === b.dataset.id)
    openParticipantes(inst.name, g.id, g.subject)
  })
}

/** Participantes de um grupo, com caixas para escolher quem fica guardado na captação. */
async function openParticipantes(name, gid, subject) {
  openModal(subject || 'Participantes', '<p class="muted">Carregando participantes…</p>')
  $('#modal').classList.add('wide')
  let d
  try {
    d = await api(`/afiliados/captacao/${enc(name)}/grupos/${enc(gid)}`)
  } catch (err) {
    $('#modal-body').innerHTML = `<p class="error">${esc(err.message)}</p>`
    return
  }
  const ps = d.participantes
  const marcados = new Set(ps.filter(p => !p.salvo).map(p => p.jid))
  const salvos = ps.filter(p => p.salvo).length
  $('#modal-body').innerHTML = `
    <p class="muted">${fmtNum(d.grupo.total)} participantes${salvos ? ` · ${fmtNum(salvos)} já guardados` : ''}${d.semNumero ? ` · ${fmtNum(d.semNumero)} com o número escondido pelo grupo` : ''}</p>
    ${d.semNumero ? hint('Alguns grupos escondem o número de quem participa. Esses contatos ficam guardados pelo nome, sem o número.') : ''}
    <div class="cap-filtros"><input type="search" id="pp-q" placeholder="Buscar por nome ou número" autocomplete="off">
      <label class="fx-chip"><input type="checkbox" id="pp-all" checked><span>Marcar todos</span></label></div>
    <div class="groups cap-pp" id="pp-list"></div>
    <div class="row-end"><span class="muted" id="pp-n"></span><button type="button" id="pp-save">${icon('plus')}Guardar na captação</button></div>`
  const count = () => {
    $('#pp-n').textContent = `${fmtNum(marcados.size)} marcado${marcados.size === 1 ? '' : 's'}`
    $('#pp-save').disabled = !marcados.size
  }
  const paint = () => {
    const q = ($('#pp-q')?.value || '').trim().toLowerCase()
    const qd = q.replace(/\D/g, '')
    const list = ps.filter(p => !q || String(p.nome || '').toLowerCase().includes(q) || (qd && String(p.phone || '').includes(qd)))
    $('#pp-list').innerHTML = list.length ? list.map(p => `<label class="group pp-row ${p.salvo ? 'dim' : ''}">
        <input type="checkbox" data-jid="${esc(p.jid)}" ${marcados.has(p.jid) ? 'checked' : ''} ${p.salvo ? 'disabled' : ''}>
        <div class="group-info"><div class="group-name">${esc(p.nome || fmtPhone(p.phone))}${p.admin ? '<span class="tag">admin</span>' : ''}${p.salvo ? '<span class="tag">já guardado</span>' : ''}</div>
        <div class="hint">${p.nome ? esc(fmtPhone(p.phone)) : ''}</div></div></label>`).join('') : '<p class="muted">Ninguém com esse nome.</p>'
    count()
  }
  $('#pp-q').addEventListener('input', paint)
  $('#pp-all').addEventListener('change', e => {
    for (const p of ps) if (!p.salvo) e.target.checked ? marcados.add(p.jid) : marcados.delete(p.jid)
    paint()
  })
  $('#pp-list').addEventListener('change', e => {
    const jid = e.target.dataset.jid
    if (!jid) return
    e.target.checked ? marcados.add(jid) : marcados.delete(jid)
    count()
  })
  $('#pp-save').addEventListener('click', async e => {
    const btn = e.currentTarget
    btn.disabled = true
    try {
      const r = await api(`/afiliados/captacao/${enc(name)}/grupos/${enc(gid)}/salvar`, { method: 'POST', body: { jids: [...marcados] } })
      closeModal()
      toast(`${fmtNum(r.novos)} contato${r.novos === 1 ? '' : 's'} guardado${r.novos === 1 ? '' : 's'}`)
      capState.grupo = gid
      capState.q = ''
      if ($('#cap-list') && capState.pane?.isConnected) secCaptacao(capState.inst, capState.pane)
      else location.hash = '#/automacao/captacao'
    } catch (err) {
      toast(err.message)
      btn.disabled = false
    }
  })
  paint()
}
