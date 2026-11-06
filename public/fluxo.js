// Editor de fluxo de cada número: nós ligados por setas, no jeito do n8n, só que dentro do painel.
// Arrastar move o nó; puxar a bolinha da direita liga num outro nó (ou solta no vazio para criar um);
// tocar no nó abre a edição. Tudo salva sozinho. Usa os ajudantes do app.js e do afiliados.js.
/* global $, $$, api, esc, icon, toast, openModal, enc, refreshInstances, currentNum, noNumber,
   saveState, saveBadge, saveQueue, instances, bolinho, fillGroups, relTime, aficon, route, isAdmin */
/* exported renderFlow */

const FX_W = 236
const FX_H = 66
const FX_ICONS = {
  msg: 'M4 5h16v11H8l-4 4zM8 9h8M8 12h5',
  clock: 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z',
  status: 'M12 3a9 9 0 1 0 9 9M12 7a5 5 0 1 0 5 5',
  calendar: 'M4 6h16v14H4zM4 10h16M9 3v4M15 3v4',
  repeat: 'M17 2l3 3-3 3M4 11V9a4 4 0 0 1 4-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 0 1-4 4H4',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  text: 'M5 6h14M5 12h10M5 18h7',
  copy: 'M9 9h11v11H9zM5 15H4V4h11v1',
  inbox: 'M4 13l2-8h12l2 8M4 13v6h16v-6M4 13h5l1 2h4l1-2h5',
  next: 'M5 12h12M13 6l6 6-6 6',
  filter: 'M4 5h16l-6 8v5l-4 2v-7z',
  branch: 'M6 3v12M6 15a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9c0 6-12 3-12 6',
  hourglass: 'M7 3h10M7 21h10M8 3c0 5 8 6 8 9s-8 4-8 9M16 3c0 5-8 6-8 9s8 4 8 9',
  send: 'M4 12l16-8-6 16-3-7z',
  chat: 'M4 5h16v11H9l-5 4zM8 10h.01M12 10h.01M16 10h.01',
  pulse: 'M3 12h4l3-7 4 14 3-7h4',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  plus: 'M12 5v14M5 12h14',
  minus: 'M5 12h14',
  fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
  play: 'M7 4l13 8-13 8z',
  list: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  reset: 'M4 4v6h6M4 10a8 8 0 1 1 2 6',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13',
  dup: 'M8 8h12v12H8zM4 16V4h12',
  x: 'M6 6l12 12M18 6 6 18',
  power: 'M12 3v8M6.3 6.3a8 8 0 1 0 11.4 0'
}
const fxIcon = n => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${FX_ICONS[n] || FX_ICONS.next}"/></svg>`

const fx = { name: null, auto: null, flow: null, types: {}, cats: [], sel: null, selLink: null, view: { x: 40, y: 40, z: 1 }, run: null, pending: null, groups: null, saveTimer: null }

const fxType = n => fx.types[n.type] || { nome: n.type, params: [], cat: 'outros' }
const fxOuts = n => fxType(n).saidas || ['saída']
const fxNode = id => fx.flow.nodes.find(n => n.id === id)
const LOJA_CURTA = { mercadolivre: 'ML', shopee: 'Shopee', amazon: 'Amazon' }
const plural = (n, s, p) => `${n} ${n === 1 ? s : p}`

/** Linha curta embaixo do nome do nó: o que ele está configurado para fazer. */
function fxSummary(n) {
  const p = n.params || {}
  const lines = t => String(t || '').split('\n').filter(s => s.trim()).length
  switch (n.type) {
    case 'gatilho.mensagem': {
      const ls = p.leitores?.length ? p.leitores : [fx.name]
      const grupos = ls.reduce((a, name) => a + (instances.find(i => i.name === name)?.watchedGroups || 0), 0)
      return `${ls.length > 1 || ls[0] !== fx.name ? ls.join(', ') : 'Grupos deste número'} · ${plural(grupos, 'grupo', 'grupos')}`
    }
    case 'gatilho.ritmo': return `${{ cauteloso: 'Cauteloso', normal: 'Normal', personalizado: `${p.postsPorDia}/dia` }[p.ritmo] || p.ritmo} · ${p.horaInicio}–${p.horaFim}`
    case 'gatilho.status': return p.statusAtivo ? `${p.statusPorDia} por dia` : 'Desligado'
    case 'gatilho.agenda': return `às ${p.hora}`
    case 'gatilho.intervalo': return `a cada ${p.minutos} min${p.soNoHorario ? ' · no horário' : ''}`
    case 'oferta.converter': return (p.lojas || []).map(l => LOJA_CURTA[l]).join(' · ') || 'Nenhuma loja'
    case 'oferta.legenda': return [p.tirarConvites && 'Sem convites', lines(p.removerLinhas) && `apaga ${lines(p.removerLinhas)}`, lines(p.trocar) && `troca ${lines(p.trocar)}`, (p.inicio || p.fim) && 'texto extra'].filter(Boolean).join(' · ') || 'Sem mudanças'
    case 'oferta.repetida': return `1 vez a cada ${plural(p.dias, 'dia', 'dias')}`
    case 'oferta.fila': return 'Fila deste número'
    case 'oferta.proxima': return `até ${p.idadeMaximaHoras}h · ${p.ordemFila === 'recentes' ? 'recentes primeiro' : 'ordem de chegada'}`
    case 'logica.filtro': return [(p.lojas || []).length < 3 && (p.lojas || []).map(l => LOJA_CURTA[l]).join('/'), lines(p.exigir) && `exige ${lines(p.exigir)}`, lines(p.bloquear) && `bloqueia ${lines(p.bloquear)}`, p.soComFoto && 'com foto'].filter(Boolean).join(' · ') || 'Deixa tudo passar'
    case 'logica.se': {
      const t = fxType(n).params
      const lab = (k, v) => t.find(x => x.key === k)?.options?.find(o => o.v === v)?.l || v
      return `${lab('campo', p.campo)} ${lab('op', p.op)} "${p.valor || ''}"`
    }
    case 'logica.esperar': return `${p.min}–${p.max} segundos`
    case 'whatsapp.postar': return fx.groups?.find(g => g.id === p.grupoDestino)?.subject || (p.grupoDestino ? 'Grupo escolhido' : 'Escolha o grupo')
    case 'whatsapp.status': return `${p.statusOnde === 'numero' ? 'Status do número' : 'Status do grupo'} · ${p.statusFormato === 'foto' ? 'foto' : 'cartão do link'}`
    case 'whatsapp.mensagem': return p.para ? `para ${p.para}` : 'para o número de alerta'
    case 'outros.relatorio': return p.soSeProblema ? 'Só segue se tiver problema' : 'Sempre segue'
    case 'outros.http': return p.url ? p.url.replace(/^https?:\/\//, '').split('/')[0] : 'Sem URL'
  }
  return ''
}

// --- tela ---

async function renderFlow() {
  await refreshInstances()
  const inst = currentNum()
  $('#view').innerHTML = `<section class="view fx">
    <div class="view-head fx-head">
      <div><h1>Fluxo</h1><p class="muted" id="fx-desc">O caminho das ofertas, nó por nó.</p></div>
      <div class="head-actions" id="fx-acts"></div>
    </div>
    <div id="fx-body"><p class="muted">Carregando…</p></div>
  </section>`
  if (!inst) return noNumber($('#fx-body'))
  const [view, meta] = await Promise.all([
    api(`/afiliados/automacoes/${enc(inst.name)}`),
    Object.keys(fx.types).length ? null : api('/afiliados/info')
  ])
  if (meta) {
    fx.types = meta.fluxo.tipos
    fx.cats = meta.fluxo.categorias
  }
  if (fx.name !== inst.name) {
    fx.sel = null
    fx.run = null
    fx.groups = null
    fx.fitted = false
  }
  fx.name = inst.name
  fx.auto = view
  fx.flow = structuredClone(view.fluxo)
  $('#fx-desc').innerHTML = `O caminho das ofertas do <b>${esc(inst.name)}</b>: arraste os nós, puxe a bolinha da direita para ligar e toque num nó para editar.`
  if (!view.existe) return paintFlowEmpty(inst, view)
  paintFlowActs()
  paintFlowEditor()
  if (inst.status === 'open' && !fx.groups) {
    api(`/instances/${enc(inst.name)}/groups`).then(g => {
      fx.groups = g
      paintNodes()
    }).catch(() => {})
  }
}

function paintFlowEmpty(inst, view) {
  const feeds = view.alimenta?.length ? `<p class="muted">Hoje os grupos dele alimentam o <b>${view.alimenta.map(esc).join(', ')}</b>.</p>` : ''
  $('#fx-body').innerHTML = `<div class="card fx-empty">
    ${bolinho('thinking', 72)}
    <div><h3>O ${esc(inst.name)} ainda não posta ofertas</h3>
      <p class="muted">Crie a automação dele com o fluxo pronto: lê os grupos acompanhados, troca os links pelos seus, guarda na fila e posta no grupo dele no ritmo cauteloso. Depois é só ajustar cada nó.</p>
      ${feeds}
      <div class="row-end"><button type="button" id="fx-create">${fxIcon('plus')}Criar com o fluxo pronto</button></div></div>
  </div>`
  $('#fx-create').addEventListener('click', async e => {
    e.currentTarget.disabled = true
    try {
      await api(`/afiliados/automacoes/${enc(inst.name)}`, { method: 'PUT', body: { motor: 'interno' } })
      toast('Fluxo criado. Escolha o grupo de destino no nó "Postar no grupo".')
      renderFlow()
    } catch (err) {
      toast(err.message)
      e.currentTarget.disabled = false
    }
  })
}

function paintFlowActs() {
  const motor = fx.auto.motor
  $('#fx-acts').innerHTML = `${saveBadge}
    ${isAdmin() ? `<div class="seg fx-motor" id="fx-motor" title="Quem roda este fluxo">
      <button type="button" data-motor="interno" class="${motor === 'interno' ? 'on' : ''}">Roda no painel</button>
      <button type="button" data-motor="n8n" class="${motor === 'n8n' ? 'on' : ''}">Pelo n8n</button>
    </div>` : ''}
    <button type="button" class="ghost" id="fx-runs">${fxIcon('list')}<span class="hide-sm">Execuções</span></button>
    <button type="button" id="fx-test">${fxIcon('play')}Testar</button>`
  $('#fx-motor')?.addEventListener('click', async e => {
    const b = e.target.closest('[data-motor]')
    if (!b || b.dataset.motor === fx.auto.motor) return
    const msg = b.dataset.motor === 'interno'
      ? `A partir de agora o painel troca os links e posta pelo ${fx.name}, seguindo este fluxo. O n8n deixa de receber as capturas deste número. Continuar?`
      : `O ${fx.name} volta a ser rodado pelo fluxo do n8n (captura, links e sonda de 2 em 2 min). Continuar?`
    if (!confirm(msg)) return
    try {
      fx.auto = await api(`/afiliados/automacoes/${enc(fx.name)}`, { method: 'PUT', body: { motor: b.dataset.motor } })
      toast(b.dataset.motor === 'interno' ? 'Pronto: este número roda pelo painel' : 'Pronto: este número roda pelo n8n')
      paintFlowActs()
      paintFlowBanner()
    } catch (err) {
      toast(err.message)
    }
  })
  $('#fx-test').addEventListener('click', openFlowTest)
  $('#fx-runs').addEventListener('click', openRuns)
}

function paintFlowBanner() {
  const el = $('#fx-banner')
  if (!el) return
  const a = fx.auto
  el.innerHTML = a.motor === 'n8n'
    ? `<div class="fx-note">${aficon('pulse')}<span>Hoje este número roda <b>pelo n8n</b>: o fluxo abaixo mostra o mesmo caminho e já vale para grupo, ritmo e status. Quando quiser deixar o n8n, toque em <b>Roda no painel</b>.</span></div>`
    : a.config.envioPausado ? `<div class="fx-note warn">${icon('pause')}<span>O envio deste número está <b>pausado</b>: a captura continua e nada é postado.</span></div>` : ''
}

function paintFlowEditor() {
  $('#fx-body').innerHTML = `<div id="fx-banner"></div>
    <div class="fx-wrap" id="fx-wrap">
      <div class="fx-canvas" id="fx-canvas" tabindex="0" aria-label="Fluxo">
        <div class="fx-world" id="fx-world">
          <svg class="fx-links" id="fx-links" aria-hidden="true"></svg>
          <div id="fx-nodes"></div>
          <button type="button" class="fx-unlink" id="fx-unlink" hidden aria-label="Apagar ligação">${fxIcon('x')}</button>
        </div>
      </div>
      <div class="fx-tools">
        <button type="button" class="fx-add" id="fx-add">${fxIcon('plus')}<span>Nó</span></button>
        <span class="fx-zoom">
          <button type="button" class="icon-btn" data-zoom="-1" aria-label="Diminuir">${fxIcon('minus')}</button>
          <button type="button" class="icon-btn" data-zoom="0" aria-label="Encaixar">${fxIcon('fit')}</button>
          <button type="button" class="icon-btn" data-zoom="1" aria-label="Aumentar">${fxIcon('plus')}</button>
        </span>
        <span class="fx-runchip" id="fx-runchip" hidden></span>
      </div>
      <aside class="fx-panel" id="fx-panel" hidden></aside>
    </div>`
  paintFlowBanner()
  paintNodes()
  if (!fx.fitted) {
    fitView()
    fx.fitted = true
  }
  applyView()
  bindCanvas()
  paintRunChip()
  if (fx.sel && fxNode(fx.sel)) openNodePanel(fx.sel)
}

// --- desenho ---

function portPos(n, out) {
  const outs = fxOuts(n).length
  return out === -1 ? { x: n.x, y: n.y + FX_H / 2 } : { x: n.x + FX_W, y: n.y + (FX_H * (out + 1)) / (outs + 1) }
}

function curve(a, b) {
  const dx = Math.max(50, Math.abs(b.x - a.x) / 2) + (b.x < a.x ? 60 : 0)
  return `M${a.x},${a.y} C${a.x + dx},${a.y} ${b.x - dx},${b.y} ${b.x},${b.y}`
}

function paintNodes() {
  const box = $('#fx-nodes')
  if (!box) return
  const run = fx.run?.byId || {}
  box.innerHTML = fx.flow.nodes.map(n => {
    const t = fxType(n)
    const outs = fxOuts(n)
    const r = run[n.id]
    const rc = r ? (!r.ok ? (r.erro ? 'run-bad' : 'run-stop') : 'run-ok') : ''
    return `<div class="fn cat-${t.cat}${t.trigger ? ' trig' : ''}${n.off ? ' off' : ''}${fx.sel === n.id ? ' sel' : ''} ${rc}" data-id="${esc(n.id)}" style="transform:translate(${n.x}px,${n.y}px)">
      ${t.trigger ? '' : '<span class="fn-in" data-in></span>'}
      <span class="fn-ico">${fxIcon(t.icon)}</span>
      <span class="fn-text"><b>${esc(n.name || t.nome)}</b><small>${esc(fxSummary(n))}</small></span>
      ${outs.map((label, i) => `<span class="fn-out" data-out="${i}" style="top:${(FX_H * (i + 1)) / (outs.length + 1)}px">${outs.length > 1 ? `<em>${esc(label)}</em>` : ''}</span>`).join('')}
      ${r ? `<span class="fn-run" title="${esc(r.nota || '')}">${r.ok ? '✓' : r.erro ? '!' : '■'}</span>` : ''}
      ${n.off ? `<span class="fn-off" title="Desligado">${fxIcon('power')}</span>` : ''}
    </div>`
  }).join('')
  paintLinks()
}

function paintLinks(temp) {
  const svg = $('#fx-links')
  if (!svg) return
  const path = fx.run?.path || new Set()
  svg.innerHTML = fx.flow.links.map((l, i) => {
    const a = fxNode(l.from)
    const b = fxNode(l.to)
    if (!a || !b) return ''
    const d = curve(portPos(a, l.out), portPos(b, -1))
    const on = path.has(`${l.from}>${l.to}`)
    return `<path class="fl-hit" d="${d}" data-link="${i}"/><path class="fl${fx.selLink === i ? ' sel' : ''}${on ? ' ran' : ''}" d="${d}"/>`
  }).join('') + (temp ? `<path class="fl temp" d="${temp}"/>` : '')
  const btn = $('#fx-unlink')
  const l = fx.flow.links[fx.selLink]
  if (btn) {
    btn.hidden = !l
    if (l) {
      const a = portPos(fxNode(l.from), l.out)
      const b = portPos(fxNode(l.to), -1)
      btn.style.transform = `translate(${(a.x + b.x) / 2 - 14}px,${(a.y + b.y) / 2 - 14}px)`
    }
  }
}

function applyView() {
  const w = $('#fx-world')
  if (w) w.style.transform = `translate(${fx.view.x}px,${fx.view.y}px) scale(${fx.view.z})`
  $('#fx-canvas')?.style.setProperty('--z', fx.view.z)
  $('#fx-canvas')?.style.setProperty('--bgx', `${fx.view.x}px`)
  $('#fx-canvas')?.style.setProperty('--bgy', `${fx.view.y}px`)
}

function fitView() {
  const c = $('#fx-canvas')
  if (!c || !fx.flow.nodes.length) return
  const xs = fx.flow.nodes.map(n => n.x)
  const ys = fx.flow.nodes.map(n => n.y)
  const minX = Math.min(...xs)
  const minY = Math.min(...ys)
  const w = Math.max(...xs) + FX_W - minX
  const h = Math.max(...ys) + FX_H - minY
  const pad = 48
  // tela grande: o desenho cresce para ocupar o espaço (até 1,45x)
  const fit = Math.min(1.45, (c.clientWidth - pad * 2) / w, (c.clientHeight - pad * 2) / h)
  // tela estreita: em vez de encolher tudo até não dar para ler, mostra o começo do fluxo legível (arraste para ver o resto)
  if (fit < 0.55) {
    const z = 0.55
    fx.view = { z, x: 24 - minX * z, y: 24 - minY * z }
    return
  }
  const z = fit
  fx.view = { z, x: (c.clientWidth - w * z) / 2 - minX * z, y: (c.clientHeight - h * z) / 2 - minY * z }
}

function zoomAt(factor, cx, cy) {
  const v = fx.view
  const z = Math.max(0.3, Math.min(1.8, v.z * factor))
  v.x = cx - ((cx - v.x) * z) / v.z
  v.y = cy - ((cy - v.y) * z) / v.z
  v.z = z
  applyView()
}

const toWorld = (c, ev) => {
  const r = c.getBoundingClientRect()
  return { x: (ev.clientX - r.left - fx.view.x) / fx.view.z, y: (ev.clientY - r.top - fx.view.y) / fx.view.z }
}

// --- mexer no canvas: arrastar nó, puxar ligação, mover a tela, zoom ---

function bindCanvas() {
  const c = $('#fx-canvas')
  const pointers = new Map()
  let act = null
  c.addEventListener('pointerdown', e => {
    if (e.button > 0) return
    pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (pointers.size === 2) {
      // pinça no celular: zoom
      const [p1, p2] = [...pointers.values()]
      act = { kind: 'pinch', d: Math.hypot(p1.x - p2.x, p1.y - p2.y) }
      return
    }
    const out = e.target.closest('.fn-out')
    const node = e.target.closest('.fn')
    const hit = e.target.closest('.fl-hit')
    if (e.target.closest('.fx-unlink')) return
    c.setPointerCapture(e.pointerId)
    if (out && node) {
      act = { kind: 'link', from: node.dataset.id, out: Number(out.dataset.out) }
    } else if (node) {
      const n = fxNode(node.dataset.id)
      const w = toWorld(c, e)
      act = { kind: 'drag', id: n.id, dx: w.x - n.x, dy: w.y - n.y, sx: e.clientX, sy: e.clientY, moved: false }
    } else if (hit) {
      act = { kind: 'linksel', i: Number(hit.dataset.link) }
    } else {
      act = { kind: 'pan', sx: e.clientX, sy: e.clientY, vx: fx.view.x, vy: fx.view.y, moved: false }
    }
  })
  c.addEventListener('pointermove', e => {
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (!act) return
    if (act.kind === 'pinch' && pointers.size === 2) {
      const [p1, p2] = [...pointers.values()]
      const d = Math.hypot(p1.x - p2.x, p1.y - p2.y)
      const r = c.getBoundingClientRect()
      zoomAt(d / act.d, (p1.x + p2.x) / 2 - r.left, (p1.y + p2.y) / 2 - r.top)
      act.d = d
    } else if (act.kind === 'drag') {
      if (!act.moved && Math.hypot(e.clientX - act.sx, e.clientY - act.sy) < 4) return
      act.moved = true
      const n = fxNode(act.id)
      const w = toWorld(c, e)
      n.x = Math.round((w.x - act.dx) / 10) * 10
      n.y = Math.round((w.y - act.dy) / 10) * 10
      const el = c.querySelector(`.fn[data-id="${CSS.escape(n.id)}"]`)
      if (el) el.style.transform = `translate(${n.x}px,${n.y}px)`
      paintLinks()
    } else if (act.kind === 'link') {
      const a = portPos(fxNode(act.from), act.out)
      paintLinks(curve(a, toWorld(c, e)))
    } else if (act.kind === 'pan') {
      if (Math.hypot(e.clientX - act.sx, e.clientY - act.sy) > 3) act.moved = true
      fx.view.x = act.vx + e.clientX - act.sx
      fx.view.y = act.vy + e.clientY - act.sy
      applyView()
    }
  })
  const end = e => {
    pointers.delete(e.pointerId)
    if (!act) return
    const a = act
    act = null
    if (a.kind === 'drag') {
      if (a.moved) scheduleSave()
      else selectNode(a.id)
    } else if (a.kind === 'link') {
      const target = document.elementFromPoint(e.clientX, e.clientY)?.closest('.fn')
      if (target && target.dataset.id !== a.from) {
        addLink(a.from, a.out, target.dataset.id)
      } else if (!target) {
        // soltou no vazio: escolher o nó que nasce ligado ali
        const w = toWorld(c, e)
        fx.pending = { from: a.from, out: a.out, x: Math.round(w.x / 10) * 10, y: Math.round((w.y - FX_H / 2) / 10) * 10 }
        openCatalog()
      }
      paintLinks()
    } else if (a.kind === 'linksel') {
      fx.selLink = a.i
      fx.sel = null
      fxClosePanel()
      paintNodes()
    } else if (a.kind === 'pan' && !a.moved) {
      fx.sel = null
      fx.selLink = null
      fxClosePanel()
      paintNodes()
    }
  }
  c.addEventListener('pointerup', end)
  c.addEventListener('pointercancel', end)
  c.addEventListener('wheel', e => {
    e.preventDefault()
    const r = c.getBoundingClientRect()
    // como no n8n: rolar move a tela; Ctrl (ou pinça do trackpad) aproxima
    if (e.ctrlKey || e.metaKey) zoomAt(Math.exp(-e.deltaY / 300), e.clientX - r.left, e.clientY - r.top)
    else {
      fx.view.x -= e.deltaX
      fx.view.y -= e.deltaY
      applyView()
    }
  }, { passive: false })
  c.addEventListener('dblclick', e => {
    if (e.target.closest('.fn')) return
    const w = toWorld(c, e)
    fx.pending = { x: Math.round(w.x / 10) * 10, y: Math.round(w.y / 10) * 10 }
    openCatalog()
  })
  c.addEventListener('keydown', e => {
    if (e.target !== c) return
    if (e.key === 'Delete' || e.key === 'Backspace') {
      if (fx.selLink !== null && fx.flow.links[fx.selLink]) removeLink(fx.selLink)
      else if (fx.sel) removeNode(fx.sel)
    } else if (e.key === 'Escape') fxClosePanel()
  })
  $('#fx-unlink').addEventListener('click', () => removeLink(fx.selLink))
  $('#fx-add').addEventListener('click', () => {
    fx.pending = null
    openCatalog()
  })
  $('.fx-zoom').addEventListener('click', e => {
    const b = e.target.closest('[data-zoom]')
    if (!b) return
    const k = Number(b.dataset.zoom)
    if (k === 0) {
      fitView()
      applyView()
    } else zoomAt(k > 0 ? 1.2 : 1 / 1.2, c.clientWidth / 2, c.clientHeight / 2)
  })
}

// --- editar o fluxo ---

function addLink(from, out, to) {
  const b = fxNode(to)
  if (fxType(b).trigger) return toast('Gatilho não recebe seta: ele é o começo do caminho.')
  if (fx.flow.links.some(l => l.from === from && l.out === out && l.to === to)) return
  fx.flow.links.push({ from, out, to })
  clearRun()
  paintLinks()
  scheduleSave()
}

function removeLink(i) {
  fx.flow.links.splice(i, 1)
  fx.selLink = null
  paintLinks()
  scheduleSave()
}

function removeNode(id) {
  const n = fxNode(id)
  if (!n || !confirm(`Apagar o nó "${n.name || fxType(n).nome}"?`)) return
  fx.flow.nodes = fx.flow.nodes.filter(x => x.id !== id)
  fx.flow.links = fx.flow.links.filter(l => l.from !== id && l.to !== id)
  fx.sel = null
  fxClosePanel()
  clearRun()
  paintNodes()
  scheduleSave()
}

function newId(type) {
  const base = type.split('.')[1]
  let i = 1
  while (fxNode(`${base}-${i}`)) i++
  return `${base}-${i}`
}

/** Valores iniciais de um nó novo (os ligados à configuração do número vêm dela). */
function defaultsOf(type) {
  const p = {}
  for (const f of fx.types[type].params) {
    if (f.kind === 'info') continue
    p[f.key] = f.bind ? fx.auto.config[f.key] : structuredClone(f.default ?? (f.kind === 'bool' ? false : ''))
  }
  return p
}

function addNode(type) {
  const t = fx.types[type]
  const pend = fx.pending
  const from = pend?.from ? fxNode(pend.from) : !pend && fx.sel ? fxNode(fx.sel) : null
  let x
  let y
  if (pend && 'x' in pend) {
    x = pend.x
    y = pend.y
  } else if (from) {
    x = from.x + FX_W + 60
    y = from.y
  } else {
    const c = $('#fx-canvas')
    x = Math.round(((c.clientWidth / 2 - fx.view.x) / fx.view.z - FX_W / 2) / 10) * 10
    y = Math.round(((c.clientHeight / 2 - fx.view.y) / fx.view.z - FX_H / 2) / 10) * 10
  }
  // não nasce em cima de outro
  while (fx.flow.nodes.some(n => Math.abs(n.x - x) < FX_W - 20 && Math.abs(n.y - y) < FX_H + 10)) y += FX_H + 30
  const n = { id: newId(type), type, x, y, params: defaultsOf(type) }
  fx.flow.nodes.push(n)
  if (from && !t.trigger) {
    const out = pend?.out ?? 0
    // como no n8n: com um nó escolhido, o novo entra no meio do caminho (o que vinha depois passa a vir depois dele)
    if (!pend) for (const l of fx.flow.links) if (l.from === from.id && l.out === out) Object.assign(l, { from: n.id, out: 0 })
    fx.flow.links.push({ from: from.id, out, to: n.id })
    if (!pend) for (const m of fx.flow.nodes) if (m !== n && m.y === from.y && m.x > from.x) m.x += FX_W + 60
    if (!pend) n.y = from.y
  }
  fx.pending = null
  fx.sel = n.id
  clearRun()
  paintNodes()
  scheduleSave()
  openNodePanel(n.id)
}

function scheduleSave() {
  clearTimeout(fx.saveTimer)
  saveQueue.add(saveFlow)
  saveState('saving')
  fx.saveTimer = setTimeout(saveFlow, 700)
}

async function saveFlow() {
  clearTimeout(fx.saveTimer)
  saveQueue.delete(saveFlow)
  if (!fx.name || !fx.flow) return
  try {
    const out = await api(`/afiliados/automacoes/${enc(fx.name)}`, { method: 'PUT', body: { fluxo: fx.flow } })
    fx.auto = { ...out, fluxo: fx.flow }
    saveState('ok', 'Salvo')
  } catch (err) {
    saveState('bad', err.message)
    toast(err.message)
  }
}

// --- painel lateral: catálogo e edição do nó ---

function fxClosePanel() {
  const p = $('#fx-panel')
  if (p) {
    p.hidden = true
    p.innerHTML = ''
  }
  $('#fx-wrap')?.classList.remove('with-panel')
}

function fxShowPanel(html) {
  const p = $('#fx-panel')
  p.innerHTML = html
  p.hidden = false
  $('#fx-wrap').classList.add('with-panel')
  p.querySelector('[data-close]')?.addEventListener('click', () => {
    fx.sel = null
    fxClosePanel()
    paintNodes()
  })
  return p
}

function openCatalog() {
  const from = fx.pending?.from ? fxNode(fx.pending.from) : !fx.pending && fx.sel ? fxNode(fx.sel) : null
  const list = q => fx.cats.map(c => {
    const items = Object.entries(fx.types).filter(([, t]) => t.cat === c.id && (!q || `${t.nome} ${t.desc}`.toLowerCase().includes(q)))
    if (!items.length) return ''
    return `<div class="fx-cat"><p class="side-label">${esc(c.nome)}</p>${items.map(([k, t]) => `<button type="button" class="fx-type cat-${t.cat}" data-type="${k}">
      <span class="fn-ico">${fxIcon(t.icon)}</span><span class="fn-text"><b>${esc(t.nome)}</b><small>${esc(t.desc)}</small></span></button>`).join('')}</div>`
  }).join('') || '<p class="muted pad">Nada com esse nome.</p>'
  const p = fxShowPanel(`<div class="fx-ph"><b>Adicionar nó</b><button type="button" class="icon-btn" data-close aria-label="Fechar">${fxIcon('x')}</button></div>
    ${from ? `<p class="hint">Vai nascer ligado depois de <b>${esc(from.name || fxType(from).nome)}</b>.</p>` : ''}
    <label class="fx-search">${icon('search')}<input type="search" id="fx-q" placeholder="Procurar nó" autocomplete="off"></label>
    <div id="fx-types">${list('')}</div>`)
  const q = $('#fx-q')
  q.addEventListener('input', () => ($('#fx-types').innerHTML = list(q.value.trim().toLowerCase())))
  p.addEventListener('click', e => {
    const b = e.target.closest('[data-type]')
    if (b) addNode(b.dataset.type)
  })
  if (window.matchMedia('(min-width: 768px)').matches) q.focus()
}

function selectNode(id) {
  fx.sel = id
  fx.selLink = null
  paintNodes()
  openNodePanel(id)
  $('#fx-canvas')?.focus({ preventScroll: true })
}

function fieldFor(f, n) {
  const v = n.params[f.key]
  const name = `p-${f.key}`
  const help = f.hint ? `<small class="hint">${esc(f.hint)}</small>` : ''
  switch (f.kind) {
    case 'info': return `<p class="note">${esc(f.label)}</p>`
    case 'bool': return `<label class="trow"><span class="trow-text"><b>${esc(f.label)}</b>${help}</span><input type="checkbox" class="switch" data-key="${f.key}" ${v ? 'checked' : ''}></label>`
    case 'textarea': return `<label class="field"><span>${esc(f.label)}</span><textarea data-key="${f.key}" rows="3">${esc(v)}</textarea>${help}</label>`
    case 'select': return `<label class="field"><span>${esc(f.label)}</span><select data-key="${f.key}">${f.options.map(o => `<option value="${esc(o.v)}" ${o.v === v ? 'selected' : ''}>${esc(o.l)}</option>`).join('')}</select>${help}</label>`
    case 'multi':
    case 'conexoes': {
      const opts = f.kind === 'multi' ? f.options : instances.map(i => ({ v: i.name, l: `${i.name}${i.watchedGroups ? ` · ${plural(i.watchedGroups, 'grupo', 'grupos')}` : ''}` }))
      const cur = Array.isArray(v) ? v : []
      return `<div class="field"><span>${esc(f.label)}</span><div class="fx-chips" data-multi="${f.key}">${opts.map(o => `<label class="fx-chip"><input type="checkbox" value="${esc(o.v)}" ${cur.includes(o.v) ? 'checked' : ''}><span>${esc(o.l)}</span></label>`).join('')}</div>${help}</div>`
    }
    case 'grupo': return `<label class="field"><span>${esc(f.label)}</span><select data-key="${f.key}" id="fx-group"><option value="${esc(v)}">${esc(v || 'Escolha…')}</option></select><small class="hint">O número precisa estar no grupo (e ser admin, se só admins postam).</small></label>`
    case 'number': return `<label class="field"><span>${esc(f.label)}</span><input type="number" inputmode="numeric" min="${f.min ?? 0}" data-key="${f.key}" value="${esc(v)}" name="${name}">${help}</label>`
    case 'time': return `<label class="field"><span>${esc(f.label)}</span><input type="time" data-key="${f.key}" value="${esc(v)}">${help}</label>`
    default: return `<label class="field"><span>${esc(f.label)}</span><input data-key="${f.key}" value="${esc(v)}" autocomplete="off">${help}</label>`
  }
}

function openNodePanel(id) {
  const n = fxNode(id)
  if (!n) return fxClosePanel()
  const t = fxType(n)
  const visible = f => !f.when || Object.entries(f.when).every(([k, v]) => n.params[k] === v)
  const r = fx.run?.byId?.[n.id]
  const p = fxShowPanel(`<div class="fx-ph cat-${t.cat}"><span class="fn-ico">${fxIcon(t.icon)}</span>
      <input class="fx-name" id="fx-name" value="${esc(n.name || t.nome)}" aria-label="Nome do nó" maxlength="60">
      <button type="button" class="icon-btn" data-close aria-label="Fechar">${fxIcon('x')}</button></div>
    <p class="hint">${esc(t.desc)}${t.params.some(f => f.bind) ? ' Os campos com • valem também na Automação deste número.' : ''}</p>
    ${r ? `<div class="result ${r.ok ? 'ok' : 'bad'}">${r.ok ? '✓' : r.erro ? '✕' : '■'} ${esc(r.nota || (r.ok ? 'passou' : 'parou aqui'))}${r.ms ? ` <span class="muted">· ${r.ms} ms</span>` : ''}</div>` : ''}
    <form class="stack fx-form" id="fx-form" autocomplete="off">
      ${t.params.filter(visible).map(f => fieldFor({ ...f, label: f.bind ? `${f.label} •` : f.label }, n)).join('')}
    </form>
    <div class="fx-pact">
      <label class="trow"><span class="trow-text"><b>Desligar este nó</b><small class="hint">O fluxo passa direto por ele${t.trigger ? ' (gatilho desligado não dispara)' : ''}.</small></span><input type="checkbox" class="switch" id="fx-off" ${n.off ? 'checked' : ''}></label>
      <div class="row-end">
        <button type="button" class="ghost small" id="fx-dup">${fxIcon('dup')}Duplicar</button>
        <button type="button" class="ghost small danger-t" id="fx-del">${fxIcon('trash')}Apagar</button>
      </div>
    </div>`)
  const form = $('#fx-form')
  const g = $('#fx-group')
  if (g) {
    fillGroups(g, fx.name, n.params.grupoDestino).then(() => {
      if (!fx.groups) api(`/instances/${enc(fx.name)}/groups`).then(list => { fx.groups = list; paintNodes() }).catch(() => {})
    })
  }
  const set = (key, value, repaintPanel) => {
    n.params[key] = value
    const def = t.params.find(f => f.key === key)
    // o mesmo valor em todos os nós que mostram essa configuração do número
    if (def?.bind) {
      fx.auto.config[key] = value
      for (const other of fx.flow.nodes) if (other !== n && fxType(other).params.some(f => f.key === key && f.bind)) other.params[key] = value
    }
    paintNodes()
    scheduleSave()
    if (repaintPanel) openNodePanel(id)
  }
  form.addEventListener('input', e => {
    const el = e.target
    if (!el.dataset.key || el.type === 'checkbox' || el.tagName === 'SELECT') return
    set(el.dataset.key, el.type === 'number' ? Number(el.value) : el.value)
  })
  form.addEventListener('change', e => {
    const el = e.target
    const multi = el.closest('[data-multi]')
    if (multi) return set(multi.dataset.multi, $$('input:checked', multi).map(i => i.value))
    if (!el.dataset.key) return
    if (el.type === 'checkbox') return set(el.dataset.key, el.checked)
    if (el.tagName === 'SELECT') return set(el.dataset.key, el.value, t.params.some(f => f.when && el.dataset.key in f.when))
  })
  form.addEventListener('submit', e => e.preventDefault())
  $('#fx-name').addEventListener('input', e => {
    n.name = e.target.value.trim() && e.target.value.trim() !== t.nome ? e.target.value.trim() : undefined
    paintNodes()
    scheduleSave()
  })
  $('#fx-off').addEventListener('change', e => {
    n.off = e.target.checked || undefined
    paintNodes()
    scheduleSave()
  })
  $('#fx-dup').addEventListener('click', () => {
    const c = { ...structuredClone(n), id: newId(n.type), x: n.x + 30, y: n.y + FX_H + 30 }
    fx.flow.nodes.push(c)
    fx.sel = c.id
    paintNodes()
    scheduleSave()
    openNodePanel(c.id)
  })
  $('#fx-del').addEventListener('click', () => removeNode(n.id))
  return p
}

// --- testar e execuções ---

function clearRun() {
  if (!fx.run) return
  fx.run = null
  paintRunChip()
}

/** Marca no desenho por onde a execução passou (✓ passou, ■ parou num filtro, ! erro). */
function showRun(run, label) {
  const byId = {}
  const path = new Set()
  let prev = null
  for (const s of run.passos || []) {
    byId[s.id] = { ...s, erro: !s.ok && run.status === 'erro' && s === run.passos[run.passos.length - 1] }
    if (prev) path.add(`${prev}>${s.id}`)
    prev = s.id
  }
  fx.run = { byId, path, label, status: run.status }
  paintNodes()
  paintRunChip()
}

function paintRunChip() {
  const el = $('#fx-runchip')
  if (!el) return
  el.hidden = !fx.run
  if (!fx.run) return
  const st = { ok: ['b-ok', 'Completo'], parou: ['b-muted', 'Parou num filtro'], erro: ['b-bad', 'Erro'] }[fx.run.status] || ['b-muted', fx.run.status]
  el.innerHTML = `<span class="badge ${st[0]}">${st[1]}</span><span class="muted">${esc(fx.run.label)}</span><button type="button" class="icon-btn" aria-label="Limpar">${fxIcon('x')}</button>`
  el.querySelector('button').onclick = () => {
    fx.run = null
    paintNodes()
    paintRunChip()
    if (fx.sel) openNodePanel(fx.sel)
  }
}

function openFlowTest() {
  const trigs = fx.flow.nodes.filter(n => fxType(n).trigger)
  if (!trigs.length) return toast('O fluxo não tem gatilho. Adicione um em + Nó › Gatilhos.')
  const first = trigs.find(n => n.type === 'gatilho.mensagem') || trigs[0]
  openModal('Testar o fluxo', `<form id="fx-tform" class="stack">
      <p class="hint">Roda o caminho de verdade (troca os links nas lojas), mas <b>não guarda, não posta e não manda nada</b>. Bom para conferir cookies e filtros.</p>
      <label class="field"><span>Começar por</span><select name="gatilho">${trigs.map(n => `<option value="${esc(n.id)}" ${n === first ? 'selected' : ''}>${esc(n.name || fxType(n).nome)}</option>`).join('')}</select></label>
      <label class="field" id="fx-tmsg"><span>Mensagem de exemplo</span><textarea name="texto" rows="5" placeholder="Cole aqui uma oferta de um grupo, com o link">${esc(fx.lastTestText || '')}</textarea></label>
      <div id="fx-tout"></div>
      <div class="row-end"><button type="submit">${fxIcon('play')}Rodar teste</button></div>
    </form>`)
  const form = $('#fx-tform')
  const sync = () => ($('#fx-tmsg').hidden = fxNode(form.gatilho.value)?.type !== 'gatilho.mensagem')
  form.gatilho.addEventListener('change', sync)
  sync()
  form.addEventListener('submit', async e => {
    e.preventDefault()
    const btn = form.querySelector('button[type=submit]')
    btn.disabled = true
    $('#fx-tout').innerHTML = '<p class="muted">Rodando…</p>'
    fx.lastTestText = form.texto.value
    try {
      const run = await api(`/afiliados/automacoes/${enc(fx.name)}/fluxo/testar`, { method: 'POST', body: { gatilho: form.gatilho.value, texto: form.texto.value, fluxo: fx.flow } })
      showRun(run, 'teste')
      $('#fx-tout').innerHTML = runSteps(run)
    } catch (err) {
      $('#fx-tout').innerHTML = `<div class="result bad">✕ ${esc(err.message)}</div>`
    }
    btn.disabled = false
  })
}

function runSteps(run) {
  return `<div class="fx-steps">${(run.passos || []).map(s => {
    const n = fxNode(s.id)
    const nome = n ? n.name || fxType(n).nome : fx.types[s.type]?.nome || s.type
    const cls = s.ok ? 'ok' : run.status === 'erro' && s === run.passos[run.passos.length - 1] ? 'erro' : 'stop'
    return `<div class="fx-step ${cls}"><i></i><span><b>${esc(nome)}</b><small>${esc(s.nota || (s.ok ? 'passou' : 'parou aqui'))}</small></span><em>${s.ms} ms</em></div>`
  }).join('')}</div>`
}

async function openRuns() {
  const p = fxShowPanel(`<div class="fx-ph"><b>Execuções</b><button type="button" class="icon-btn" data-close aria-label="Fechar">${fxIcon('x')}</button></div>
    <p class="hint">As últimas rodadas deste número (ficam 3 dias). Toque numa para ver o caminho no desenho.</p>
    <div id="fx-runs-list"><p class="muted">Carregando…</p></div>`)
  let runs = []
  try {
    runs = await api(`/afiliados/automacoes/${enc(fx.name)}/execucoes?limit=40`)
  } catch (err) {
    $('#fx-runs-list').innerHTML = `<div class="result bad">✕ ${esc(err.message)}</div>`
    return
  }
  const st = { ok: ['ok', 'Completo'], parou: ['stop', 'Parou'], erro: ['erro', 'Erro'] }
  $('#fx-runs-list').innerHTML = runs.length
    ? runs.map((r, i) => {
      const trig = fxNode(r.gatilho)
      return `<button type="button" class="fx-runrow ${st[r.status]?.[0] || ''}" data-run="${i}"><i></i>
        <span><b>${esc(trig ? trig.name || fxType(trig).nome : fx.types[r.tipo]?.nome || r.tipo)}</b><small>${esc(r.erro || r.resumo || `${st[r.status]?.[1] || r.status} · ${r.passos.length} passos`)}</small></span>
        <em>${relTime(r.em)}</em></button>`
    }).join('')
    : `<div class="empty small">${bolinho('idle', 48)}<p class="muted">Nada rodou ainda${fx.auto.motor === 'n8n' ? ': este número está pelo n8n' : ''}.</p></div>`
  p.addEventListener('click', e => {
    const b = e.target.closest('[data-run]')
    if (!b) return
    const r = runs[Number(b.dataset.run)]
    showRun({ status: r.status, passos: r.passos }, relTime(r.em))
    $$('.fx-runrow', p).forEach(x => x.classList.toggle('on', x === b))
    let det = p.querySelector('.fx-rundet')
    if (!det) {
      det = document.createElement('div')
      det.className = 'fx-rundet'
      b.after(det)
    } else b.after(det)
    det.innerHTML = runSteps({ status: r.status, passos: r.passos })
  })
}

// fecha a folha de teste com Esc sem perder o desenho
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && route?.view === 'flow' && $('#fx-panel') && !$('#fx-panel').hidden && !document.querySelector('dialog[open]')) {
    fx.sel = null
    fxClosePanel()
    paintNodes()
  }
})

