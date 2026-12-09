// Tela Rodízio: cada grupo de destino com a sua fila de números. Um posta de cada vez; quando ele cai ou para de
// responder pelo tempo escolhido, o próximo da fila assume sozinho. Mostra quem posta agora, a última queda, a última
// troca e o histórico, e deixa montar a fila (adicionar, reordenar, tirar, trocar na mão).
// Usa os ajudantes do app.js e do afiliados.js (api, esc, icon, avatar, relTime, fillGroups...).
/* global $, $$, api, esc, hint, icon, toast, openModal, closeModal, enc, refreshInstances, instances, refreshAutos, autos,
   avatar, relTime, fillGroups, fmtNum, STATUS, statusDe, route */
/* exported renderRodizio, updateRodizio */

const rzState = { data: null, abertos: new Set() }

const RZ_EVENTO_ICO = { inicio: ['play', 'ok'], troca: ['restart', 'bad'], manual: ['restart', ''], caiu: ['alert', 'bad'], voltou: ['check', 'ok'], religando: ['plug', ''], bloqueado: ['alert', 'bad'], sem_reserva: ['alert', 'bad'], envio_falhou: ['alert', 'bad'], fila: ['sliders', ''] }

const rzStatus = m => {
  if (!m.existe) return '<span class="status st-logged_out">Conexão apagada</span>'
  const st = statusDe(m)
  return `<span class="status st-${esc(m.status)}">${esc(st.label)}</span>`
}
const rzData = iso => (iso ? new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : '')

async function renderRodizio() {
  $('#view').innerHTML = `<section class="view af">
    <div class="view-head"><div><h1>Rodízio de números</h1>
      <p class="muted">Cada grupo tem a sua fila de números. Um posta de cada vez; se ele cair ou ficar sem responder pelo tempo escolhido, o próximo da fila assume sozinho. Quem caiu continua na fila e volta quando reconectar.</p></div>
      <button type="button" id="rz-novo">${icon('plus')}Novo grupo</button></div>
    <div id="rz-body" class="stack"><p class="muted pad">Carregando…</p></div></section>`
  $('#rz-novo').addEventListener('click', openNovoGrupo)
  $('#rz-body').addEventListener('click', onRodizioClick)
  $('#rz-body').addEventListener('change', onRodizioChange)
  await updateRodizio()
}

/** Busca de novo e repinta (chamado também quando um número cai/volta ou o rodízio troca). */
async function updateRodizio() {
  if (route.view !== 'rodizio' || !$('#rz-body')) return
  // não repinta embaixo de quem está mexendo num campo
  if ($('#rz-body').contains(document.activeElement) && document.activeElement.matches('select, input')) return
  await refreshInstances()
  rzState.data = await api('/afiliados/rodizios')
  paintRodizio()
}

function paintRodizio() {
  const d = rzState.data
  const box = $('#rz-body')
  if (!d.grupos.length) {
    box.innerHTML = `<div class="card"><p class="muted">Nenhum grupo recebe ofertas ainda. Toque em <b>Novo grupo</b>, escolha o número principal e o grupo de destino; depois adicione os outros números na fila.</p></div>`
    return
  }
  box.innerHTML = `${resumoRodizio(d.grupos)}${d.grupos.map(g => grupoCard(g, d)).join('')}`
}

function resumoRodizio(grupos) {
  const ok = grupos.filter(g => g.membros.some(m => m.daVez && m.status === 'open') || (!g.existe && g.membros[0]?.status === 'open')).length
  const prob = grupos.filter(g => g.problema).length
  return `<div class="rz-resumo">
    <span class="pill">${icon('users')}${grupos.length} grupo${grupos.length > 1 ? 's' : ''}</span>
    <span class="pill">${icon('send')}${ok} postando agora</span>
    ${prob ? `<span class="pill rz-pill-bad">${icon('alert')}${prob} com problema</span>` : ''}
  </div>`
}

function grupoCard(g, d) {
  const nome = g.grupo?.nome || g.grupo?.id || 'Sem grupo de destino'
  const quem = g.membros.find(m => m.nome === g.postador) || g.membros[0]
  const ligado = g.existe && g.ativo
  const usados = new Set(d.grupos.flatMap(x => (x.existe ? x.membros.map(m => m.nome) : [x.numero])))
  // o dono do grupo pode voltar para a fila; outro número que já posta no grupo dele, não
  const livres = instances.filter(i => !usados.has(i.name) && (i.name === g.numero || !autos.some(a => a.numero === i.name)))
  const aberto = rzState.abertos.has(g.numero)

  let agora
  if (!g.grupo) agora = `<div class="rz-agora bad">${icon('alert')}<span>Defina o grupo de destino de <b>${esc(g.numero)}</b> em <a href="#/automacao/envio?n=${enc(g.numero)}">Automação › Envio</a>.</span></div>`
  else {
    const ok = quem?.status === 'open'
    agora = `<div class="rz-agora ${ok ? 'ok' : 'bad'}">
      ${quem ? avatar({ name: quem.nome, status: quem.status, profileName: quem.profileName, profilePicUrl: quem.profilePicUrl }, 'sm') : ''}
      <span class="grow"><small class="muted">${g.pausado ? 'Envio pausado · quem posta quando voltar' : 'Postando agora'}</small>
        <b>${esc(quem?.nome || '—')}</b>${quem?.phone ? ` <span class="muted">+${esc(quem.phone)}</span>` : ''}
        ${ligado && g.atualDesde ? `<small class="muted">desde ${rzData(g.atualDesde)} (${relTime(g.atualDesde)})</small>` : ''}</span>
      ${quem ? rzStatus(quem) : ''}
    </div>`
    if (g.problema) {
      agora += `<div class="rz-aviso">${icon('alert')}<span><b>${esc(g.atual)}</b> ${esc(g.problema.motivo)} desde ${clockRz(g.problema.desde)}.
        ${g.trocaEm ? `O próximo da fila assume ${relTime(g.trocaEm, { future: true })} se ele não voltar.` : 'Trocando para o próximo da fila…'}</span></div>`
    }
  }

  const linhas = []
  if (g.ultimaTroca) linhas.push(`<li><span class="muted">Última troca</span><b>${relTime(g.ultimaTroca.em)}</b><small>${esc(g.ultimaTroca.detalhe || '')}</small></li>`)
  if (g.ultimaQueda) linhas.push(`<li><span class="muted">Última queda</span><b>${relTime(g.ultimaQueda.em)}</b><small>${esc(g.ultimaQueda.numero || '')}${g.ultimaQueda.detalhe ? ` · ${esc(g.ultimaQueda.detalhe)}` : ''}</small></li>`)
  if (ligado) linhas.push(`<li><span class="muted">Troca depois de</span><b>${g.toleranciaMin} min</b><small>fora do ar ou sem conseguir postar</small></li>`)

  const fila = g.existe
    ? g.membros.map((m, i) => membroRow(g, m, i, g.membros.length)).join('')
    : `<p class="muted">Só o <b>${esc(g.numero)}</b> posta neste grupo. Monte a fila para ter números de reserva.</p>`

  return `<div class="card rz-card" data-grupo="${esc(g.numero)}">
    <div class="card-head">
      <div class="card-title">${icon('users')}<b>${esc(nome)}</b></div>
      ${g.existe ? `<span class="badge ${ligado ? 'b-ok' : ''}">${ligado ? 'Rodízio ligado' : 'Rodízio desligado'}</span>` : '<span class="badge">Sem rodízio</span>'}
    </div>
    ${agora}
    ${linhas.length ? `<ul class="rz-fatos">${linhas.join('')}</ul>` : ''}
    <div class="rz-sec">
      <div class="rz-sec-head"><b>Fila de números</b>${hint('De cima para baixo: quando o da vez cai, assume o próximo conectado logo abaixo dele (e depois volta para o começo). Todos precisam estar no grupo, e ser admin se só admins postam.')}</div>
      <div class="rz-fila">${fila}</div>
      ${g.existe
        ? `<div class="row rz-add">
            <select data-rz="novo" aria-label="Número para adicionar">${livres.length ? `<option value="">Adicionar número na fila…</option>${livres.map(i => `<option value="${esc(i.name)}">${esc(i.name)}${i.phone ? ` · +${esc(i.phone)}` : ''} · ${esc(STATUS[i.status]?.label || i.status)}</option>`).join('')}` : '<option value="">Nenhum número livre (conecte um em Números)</option>'}</select>
            <button type="button" class="ghost small" data-rz="adicionar" ${livres.length ? '' : 'disabled'}>${icon('plus')}Adicionar</button>
          </div>`
        : `<div class="row-end"><button type="button" class="small" data-rz="criar">${icon('plus')}Montar fila</button></div>`}
    </div>
    ${g.existe ? `<div class="rz-sec rz-ajustes">
      <label class="trow"><span class="trow-text"><b>Rodízio ligado</b><small class="hint">Desligado, só o ${esc(g.numero)} posta, sem trocar.</small></span>
        <input type="checkbox" class="switch" data-rz="ativo" ${g.ativo ? 'checked' : ''}></label>
      <label class="field"><span>Trocar quando o da vez ficar fora ou sem postar por</span>
        <select data-rz="tolerancia">${d.tolerancias.map(t => `<option value="${t}" ${t === g.toleranciaMin ? 'selected' : ''}>${t < 60 ? `${t} minutos` : `${t / 60} hora${t > 60 ? 's' : ''}`}</option>`).join('')}</select>
        ${hint('Deslogado, bloqueado ou desligado troca na hora. Caiu e está reconectando, ou os envios estão falhando: espera esse tempo para dar chance de voltar.')}</label>
    </div>` : ''}
    <div class="rz-sec">
      <button type="button" class="ghost small rz-hist-btn" data-rz="historico">${icon('clock')}${aberto ? 'Esconder histórico' : `Ver histórico (${g.eventos.length})`}</button>
      ${aberto ? `<div class="feed rz-hist">${g.eventos.length ? g.eventos.map(eventoRow).join('') : '<p class="muted pad">Nada aconteceu ainda.</p>'}</div>` : ''}
    </div>
  </div>`
}

const clockRz = iso => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })

function membroRow(g, m, i, total) {
  const tags = []
  if (m.daVez) tags.push('<span class="badge b-info">Postando agora</span>')
  if (m.noGrupo === false) tags.push('<span class="badge b-bad">Fora do grupo</span>')
  else if (m.noGrupo && m.soAdmins && !m.admin) tags.push('<span class="badge b-bad">Não é admin</span>')
  else if (m.noGrupo) tags.push(`<span class="badge b-ok">No grupo${m.admin ? ' · admin' : ''}</span>`)
  if (m.falhaEnvio) tags.push(`<span class="badge b-warn" title="${esc(m.falhaEnvio)}">Envio falhando</span>`)
  const info = [
    m.phone ? `+${esc(m.phone)}` : '',
    m.postadasHoje ? `${fmtNum(m.postadasHoje)} post${m.postadasHoje > 1 ? 's' : ''} hoje` : '',
    m.status !== 'open' && m.foraDesde ? `fora do ar ${relTime(m.foraDesde)}` : '',
    m.ultimaQueda ? `última queda ${relTime(m.ultimaQueda)}` : 'nunca caiu'
  ].filter(Boolean).join(' · ')
  return `<div class="rz-membro ${m.daVez ? 'on' : ''}" data-numero="${esc(m.nome)}">
    <span class="rz-pos">${i + 1}</span>
    ${avatar({ name: m.nome, status: m.status, profileName: m.profileName, profilePicUrl: m.profilePicUrl }, 'sm')}
    <span class="grow rz-quem"><b>${esc(m.nome)}</b><small class="muted">${info}</small>
      ${m.erro ? `<small class="rz-erro">${esc(m.erro)}</small>` : ''}
      <span class="rz-tags">${rzStatus(m)}${tags.join('')}</span></span>
    <span class="rz-acts">
      ${!m.daVez && m.status === 'open' ? `<button type="button" class="ghost small" data-rz="usar" title="Este número passa a postar agora">Usar agora</button>` : ''}
      ${m.status !== 'open' && m.existe ? `<a class="ghost small btn" href="#/i/${enc(m.nome)}" title="Abrir o número para conectar">Conectar</a>` : ''}
      <button type="button" class="ghost small icon-only" data-rz="subir" ${i === 0 ? 'disabled' : ''} aria-label="Subir na fila" title="Subir na fila">${icon('back')}</button>
      <button type="button" class="ghost small icon-only" data-rz="descer" ${i === total - 1 ? 'disabled' : ''} aria-label="Descer na fila" title="Descer na fila">${icon('chevron')}</button>
      <button type="button" class="ghost small icon-only danger" data-rz="tirar" aria-label="Tirar da fila" title="Tirar da fila">${icon('x')}</button>
    </span>
  </div>`
}

function eventoRow(e) {
  const [ic, cls] = RZ_EVENTO_ICO[e.tipo] || ['clock', '']
  return `<div class="feed-row"><span class="feed-ico ${cls}">${icon(ic)}</span>
    <span class="grow"><span class="feed-txt"><b>${esc(e.titulo)}</b>${e.numero ? ` · ${esc(e.numero)}` : ''}</span>${e.detalhe ? `<small><span class="muted">${esc(e.detalhe)}</span></small>` : ''}</span>
    <time class="muted" title="${esc(new Date(e.em).toLocaleString('pt-BR'))}">${rzData(e.em)}</time></div>`
}

const grupoDe = el => rzState.data.grupos.find(g => g.numero === el.closest('[data-grupo]')?.dataset.grupo)

async function salvaGrupo(g, body, msg = 'Salvo') {
  try {
    const out = await api(`/afiliados/rodizios/${enc(g.numero)}`, { method: 'PUT', body })
    Object.assign(g, out)
    paintRodizio()
    toast(msg)
  } catch (err) {
    toast(err.message)
    paintRodizio()
  }
}

async function onRodizioClick(e) {
  const b = e.target.closest('[data-rz]')
  if (!b || b.tagName === 'SELECT' || b.tagName === 'INPUT') return
  const g = grupoDe(b)
  if (!g) return
  const act = b.dataset.rz
  const nomes = g.membros.map(m => m.nome)
  const n = b.closest('[data-numero]')?.dataset.numero
  if (act === 'historico') {
    if (rzState.abertos.has(g.numero)) rzState.abertos.delete(g.numero)
    else rzState.abertos.add(g.numero)
    return paintRodizio()
  }
  b.disabled = true
  if (act === 'criar') return salvaGrupo(g, { numeros: [g.numero], ativo: true }, 'Fila criada: agora adicione os números de reserva')
  if (act === 'adicionar') {
    const novo = b.closest('.rz-card').querySelector('[data-rz=novo]').value
    if (!novo) {
      b.disabled = false
      return toast('Escolha o número')
    }
    return salvaGrupo(g, { numeros: [...nomes, novo] }, `${novo} entrou na fila`)
  }
  if (act === 'subir' || act === 'descer') {
    const i = nomes.indexOf(n)
    const j = act === 'subir' ? i - 1 : i + 1
    if (j < 0 || j >= nomes.length) return
    ;[nomes[i], nomes[j]] = [nomes[j], nomes[i]]
    return salvaGrupo(g, { numeros: nomes }, 'Ordem salva')
  }
  if (act === 'tirar') {
    if (!confirm(`Tirar o ${n} da fila deste grupo? Ele continua conectado, só não posta mais aqui.`)) {
      b.disabled = false
      return
    }
    return salvaGrupo(g, { numeros: nomes.filter(x => x !== n) }, `${n} saiu da fila`)
  }
  if (act === 'usar') {
    try {
      Object.assign(g, await api(`/afiliados/rodizios/${enc(g.numero)}/usar`, { method: 'POST', body: { numero: n } }))
      toast(`${n} passou a postar`)
    } catch (err) {
      toast(err.message)
    }
    paintRodizio()
  }
}

async function onRodizioChange(e) {
  const el = e.target.closest('[data-rz]')
  if (!el) return
  const g = grupoDe(el)
  if (!g) return
  if (el.dataset.rz === 'ativo') await salvaGrupo(g, { ativo: el.checked }, el.checked ? 'Rodízio ligado' : 'Rodízio desligado')
  if (el.dataset.rz === 'tolerancia') await salvaGrupo(g, { toleranciaMin: Number(el.value) }, 'Tempo salvo')
}

/** Novo grupo: um número principal (que ainda não posta) e o grupo de destino dele; a fila começa com ele. */
function openNovoGrupo() {
  const usados = new Set((rzState.data?.grupos || []).flatMap(g => g.membros.map(m => m.nome)))
  const livres = instances.filter(i => !usados.has(i.name) && !autos.some(a => a.numero === i.name))
  if (!livres.length) return toast('Todos os números já estão em algum grupo. Conecte um número novo em Números.')
  openModal('Novo grupo de postagem', `<form id="rz-form" class="stack">
      <p class="muted">Escolha o número principal e o grupo onde ele vai postar. Depois é só adicionar os outros números na fila deste grupo.</p>
      <label class="field"><span>Número principal</span><select name="numero" id="rz-num">${livres.map(i => `<option value="${esc(i.name)}" ${i.status === 'open' ? '' : 'disabled'}>${esc(i.name)}${i.phone ? ` · +${esc(i.phone)}` : ''}${i.status === 'open' ? '' : ' (desconectado)'}</option>`).join('')}</select>
        ${hint('Precisa estar conectado para listar os grupos. O ritmo, o fluxo e a fila de ofertas do grupo ficam com ele (em Automação).')}</label>
      <label class="field"><span>Grupo de destino</span><select name="grupo" id="rz-grupo"><option value="">Escolha o número…</option></select></label>
      <div class="field"><span>Ofertas vêm dos grupos acompanhados de</span>
        <div class="fx-chips">${instances.map(i => `<label class="fx-chip"><input type="checkbox" name="leitores" value="${esc(i.name)}" ${i.watchedGroups ? 'checked' : ''}><span>${esc(i.name)} · ${fmtNum(i.watchedGroups)} grupos</span></label>`).join('')}</div>
        ${hint('Os números que leem os grupos de ofertas. Pode ser o mesmo de outro grupo: cada grupo tem a sua fila de ofertas.')}</div>
      <p id="rz-erro" class="error" hidden></p>
      <div class="row-end"><button type="button" class="ghost" id="rz-cancel">Cancelar</button><button type="submit">Criar grupo</button></div>
    </form>`)
  const sel = $('#rz-num')
  const first = livres.find(i => i.status === 'open')
  if (first) sel.value = first.name
  const carrega = () => fillGroups($('#rz-grupo'), sel.value, '')
  sel.addEventListener('change', carrega)
  if (first) carrega()
  $('#rz-cancel').addEventListener('click', closeModal)
  $('#rz-form').addEventListener('submit', async e => {
    e.preventDefault()
    const f = e.target
    const numero = f.numero.value
    const grupo = f.grupo.value
    const leitores = $$('input[name=leitores]:checked', f).map(x => x.value)
    const err = $('#rz-erro')
    err.hidden = true
    if (!numero || !grupo) {
      err.textContent = 'Escolha o número e o grupo.'
      err.hidden = false
      return
    }
    f.querySelector('[type=submit]').disabled = true
    try {
      await api(`/afiliados/automacoes/${enc(numero)}`, { method: 'PUT', body: { config: { grupoDestino: grupo, leitores } } })
      await api(`/afiliados/rodizios/${enc(numero)}`, { method: 'PUT', body: { numeros: [numero], ativo: true } })
      await refreshAutos()
      closeModal()
      toast('Grupo criado. Ajuste o ritmo dele em Automação e adicione os números de reserva aqui.')
      await updateRodizio()
    } catch (ex) {
      err.textContent = ex.message
      err.hidden = false
      f.querySelector('[type=submit]').disabled = false
    }
  })
}
