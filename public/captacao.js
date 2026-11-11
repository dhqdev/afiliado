// Automação › Captação: guarda os participantes dos grupos de um número e convida cada um para o grupo de ofertas,
// com uma mensagem padrão que varia a cada envio. Um clique por contato ou a automação (poucos por dia, espaçados).
// Usa os ajudantes do app.js e do afiliados.js (api, esc, icon, waFormat, barChart, relTime...).
/* global $, $$, api, esc, hint, icon, aficon, toast, openModal, closeModal, enc, fmtNum, autoSave, saveBadge, toggleRow,
   formValues, waFormat, relTime, barChart, pct, paneHead, momoBox, copy */
/* exported secCaptacao, openParticipantes */

const CAP_STATUS = {
  novo: ['Na fila', 'info'],
  enviado: ['Convidado', 'muted'],
  respondeu: ['Respondeu', 'warn'],
  entrou: ['Entrou no grupo', 'ok'],
  bloqueado: ['Não enviar', 'bad'],
  falhou: ['Falhou', 'bad']
}
const CAP_ABAS = [['resumo', 'Resumo'], ['contatos', 'Contatos'], ['mensagem', 'Mensagem'], ['automacao', 'Automação'], ['exclusao', 'Não enviar']]
const CAP_RITMOS = [
  ['cauteloso', 'Cauteloso', 5, 15, 40, 'Até 5 por dia, 15 a 40 min entre eles. Para começar e para número novo.'],
  ['moderado', 'Moderado', 10, 8, 20, 'Até 10 por dia, 8 a 20 min. Número com semanas de uso e sem aviso.'],
  ['firme', 'Firme', 20, 5, 15, 'Até 20 por dia, 5 a 15 min. Só se quase ninguém responder SAIR.']
]
const capState = { aba: 'resumo', filtro: { status: '', grupo: '', q: '' } }

const capBadge = s => {
  const [l, c] = CAP_STATUS[s] || [s, 'muted']
  return `<span class="badge b-${c}">${esc(l)}</span>`
}
const fmtPhone = p => {
  const d = String(p || '')
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) return `(${d.slice(2, 4)}) ${d.slice(4, -4)}-${d.slice(-4)}`
  return d ? `+${d}` : 'número oculto pelo grupo'
}
const initial = c => esc((c.nome || '#').trim()[0]?.toUpperCase() || '#')

const riscoHtml = () => `<div class="warn-box">${icon('alert')}<div><b>Cuidado com o banimento.</b> Mandar mensagem para quem nunca falou com o número é o que mais derruba conta no WhatsApp:
  basta algumas pessoas tocarem em <i>Denunciar</i>. Use um número que <b>não</b> é o principal, aquecido há semanas, e comece com <b>5 a 10 por dia</b>.
  Se mais de 1 em cada 10 responder SAIR, diminua.</div></div>`

async function secCaptacao(inst, pane) {
  pane.innerHTML = `${paneHead('Captação', `Convide quem está nos grupos do <b>${esc(inst.name)}</b> para o seu grupo de ofertas: um clique por contato ou a automação, poucos por dia.`, saveBadge)}
    ${riscoHtml()}
    <div class="cap-top">
      <div class="seg" id="cap-abas">${CAP_ABAS.map(([k, l]) => `<button type="button" data-aba="${k}" class="${capState.aba === k ? 'on' : ''}">${l}</button>`).join('')}</div>
      <button type="button" class="small" id="cap-captar">${icon('users')}Captar de um grupo</button>
    </div>
    <div id="cap-body" class="stack"><p class="muted">Carregando…</p></div>`
  $('#cap-abas').addEventListener('click', e => {
    const b = e.target.closest('[data-aba]')
    if (!b) return
    capState.aba = b.dataset.aba
    $$('#cap-abas button').forEach(x => x.classList.toggle('on', x === b))
    capRender(inst)
  })
  $('#cap-captar').addEventListener('click', () => pickGrupo(inst))
  capRender(inst)
}

async function capRender(inst) {
  const box = $('#cap-body')
  if (!box) return
  try {
    const fn = { resumo: capResumo, contatos: capContatos, mensagem: capMensagem, automacao: capAutomacao, exclusao: capExclusao }[capState.aba] || capResumo
    await fn(inst, box)
  } catch (err) {
    box.innerHTML = `<div class="card"><p class="error">${esc(err.message)}</p></div>`
  }
}

// --- Resumo: o dia, o funil e os últimos 14 dias ---

async function capResumo(inst, box) {
  const d = await api(`/afiliados/captacao/${enc(inst.name)}/resumo`)
  const c = d.config
  const kpi = (label, value, sub, cls = '') => `<div class="kpi ${cls}"><small>${label}</small><b>${value}</b><span>${sub}</span></div>`
  const s = d.porStatus
  const enviados = s.enviado + s.respondeu + s.entrou
  const fila = s.novo
  let say
  if (c.aviso) say = ['alerta', esc(c.aviso)]
  else if (d.taxaSaida !== null && d.taxaSaida >= 10) say = ['alerta', `<b>${d.taxaSaida}%</b> das pessoas pediram para sair. É sinal de que estão achando invasivo: diminua o limite por dia ou mude a mensagem antes que venham as denúncias.`]
  else if (!fila && !enviados) say = ['oi', 'Comece tocando em <b>Captar de um grupo</b>: escolha um grupo, veja quem está lá e salve os contatos. Depois é só convidar.']
  else if (!c.automatico) say = ['pensando', `Tem <b>${fmtNum(fila)}</b> na fila. Convide um por um em <b>Contatos</b>, ou ligue a <b>Automação</b> para sair sozinho, ${c.limiteDia} por dia.`]
  else say = ['feliz', `Automação ligada: até <b>${c.limiteDia}</b> convites por dia, das ${esc(c.horaInicio)} às ${esc(c.horaFim)}.${c.proximoEm ? ` Próximo ${relTime(c.proximoEm, { future: true })}.` : ''}`]
  box.innerHTML = `
    ${momoBox(say[0], say[1])}
    <div class="kpis">
      ${kpi('Captados hoje', fmtNum(d.hoje.captados), `${fmtNum(fila)} na fila`)}
      ${kpi('Convites hoje', `${fmtNum(d.hoje.enviados)}<em>/${c.limiteDia}</em>`, `<span class="meter"><i style="width:${Math.min(100, pct(d.hoje.enviados, c.limiteDia))}%"></i></span>`)}
      ${kpi('Entraram hoje', fmtNum(d.hoje.entraram), d.taxaEntrada !== null ? `${d.taxaEntrada}% de quem foi convidado` : 'ainda sem convites')}
      ${kpi('Pediram para sair', fmtNum(d.hoje.sairam), d.taxaSaida !== null ? `${d.taxaSaida}% no total` : 'hoje', d.taxaSaida >= 10 ? 'warn' : '')}
    </div>
    <div class="cols-2 top">
      <div class="card">
        <div class="card-title">${aficon('chart')}<b>Últimos 14 dias</b></div>
        ${barChart(d.serie.map(x => x.dia), [
          { name: 'Convites', values: d.serie.map(x => x.enviados), cls: 'c-b' },
          { name: 'Entraram', values: d.serie.map(x => x.entraram), cls: 'c-a' },
          { name: 'Saíram', values: d.serie.map(x => x.sairam), cls: 'c-bad' }
        ], { height: 140 })}
      </div>
      <div class="card">
        <div class="card-title">${icon('users')}<b>Funil</b></div>
        <div class="cap-funil">
          ${[['novo', 'Na fila', s.novo], ['enviado', 'Convidados sem resposta', s.enviado], ['respondeu', 'Responderam', s.respondeu], ['entrou', 'Entraram no grupo', s.entrou], ['bloqueado', 'Não enviar', s.bloqueado], ['falhou', 'Falharam', s.falhou]]
            .map(([k, l, n]) => `<button type="button" class="cap-funil-row" data-status="${k}"><span>${capBadge(k)}</span><span class="muted">${l}</span><b>${fmtNum(n)}</b></button>`).join('')}
        </div>
        ${hint('“Entrou no grupo” só aparece quando este número (ou outro conectado aqui) está no grupo do convite. Toque numa linha para ver os contatos.')}
      </div>
    </div>`
  box.querySelector('.cap-funil').addEventListener('click', e => {
    const b = e.target.closest('[data-status]')
    if (!b) return
    capState.filtro.status = b.dataset.status
    capIrPara(inst, 'contatos')
  })
}

function capIrPara(inst, aba) {
  capState.aba = aba
  $$('#cap-abas button').forEach(x => x.classList.toggle('on', x.dataset.aba === aba))
  capRender(inst)
}

// --- Contatos: a lista com as ações de cada um ---

async function capContatos(inst, box) {
  const f = capState.filtro
  box.innerHTML = `<div class="card">
      <div class="cap-filtros">
        <input type="search" id="cap-q" placeholder="Buscar por nome ou número" value="${esc(f.q)}" autocomplete="off">
        <select id="cap-st"><option value="">Todos os status</option>${Object.entries(CAP_STATUS).map(([k, [l]]) => `<option value="${k}" ${f.status === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <select id="cap-gr"><option value="">Todos os grupos</option></select>
      </div>
      <p class="muted small" id="cap-count"></p>
      <div class="cap-list" id="cap-list"><p class="muted">Carregando…</p></div>
      <div class="row-end"><button type="button" class="ghost small" id="cap-mais" hidden>Carregar mais</button></div>
    </div>
    <div class="row-end"><button type="button" class="ghost small danger-t" id="cap-limpar">${icon('trash')}Esvaziar a fila</button></div>`
  let lista = []
  let total = 0
  const load = async (append = false) => {
    const qs = new URLSearchParams({ limit: 50, offset: append ? lista.length : 0 })
    if (f.status) qs.set('status', f.status)
    if (f.grupo) qs.set('grupo', f.grupo)
    if (f.q) qs.set('q', f.q)
    const r = await api(`/afiliados/captacao/${enc(inst.name)}/contatos?${qs}`)
    lista = append ? lista.concat(r.contatos) : r.contatos
    total = r.total
    const sel = $('#cap-gr')
    if (sel && sel.options.length === 1) sel.innerHTML += r.grupos.map(g => `<option value="${esc(g.id)}" ${f.grupo === g.id ? 'selected' : ''}>${esc(g.nome || g.id)} (${fmtNum(g.n)})</option>`).join('')
    paint()
  }
  const paint = () => {
    const el = $('#cap-list')
    if (!el) return
    $('#cap-count').textContent = `${fmtNum(total)} contato${total === 1 ? '' : 's'}`
    $('#cap-mais').hidden = lista.length >= total
    el.innerHTML = lista.length ? lista.map(capRow).join('') : `<div class="empty small">${icon('users')}<p>${f.status || f.grupo || f.q ? 'Nenhum contato com esse filtro.' : 'Nenhum contato ainda. Toque em <b>Captar de um grupo</b>.'}</p></div>`
  }
  let t = null
  $('#cap-q').addEventListener('input', e => {
    clearTimeout(t)
    t = setTimeout(() => { f.q = e.target.value.trim(); load() }, 300)
  })
  $('#cap-st').addEventListener('change', e => { f.status = e.target.value; load() })
  $('#cap-gr').addEventListener('change', e => { f.grupo = e.target.value; load() })
  $('#cap-mais').addEventListener('click', () => load(true))
  $('#cap-limpar').addEventListener('click', async () => {
    if (!confirm('Tirar da fila todos os contatos que ainda não receberam o convite? Quem já foi convidado e a lista de não enviar continuam.')) return
    const r = await api(`/afiliados/captacao/${enc(inst.name)}/limpar-fila`, { method: 'POST' })
    toast(`${fmtNum(r.removidos)} contatos tirados da fila`)
    load()
  })
  $('#cap-list').addEventListener('click', async e => {
    const b = e.target.closest('[data-acao]')
    if (!b) return
    const jid = b.closest('[data-jid]').dataset.jid
    const acao = b.dataset.acao
    const base = `/afiliados/captacao/${enc(inst.name)}`
    b.disabled = true
    try {
      if (acao === 'enviar') {
        b.innerHTML = `${icon('clock')}Enviando…`
        await api(`${base}/enviar`, { method: 'POST', body: { jid } })
        toast('Convite enviado')
      } else if (acao === 'celular') {
        // abre a aba antes do await: o navegador do celular bloqueia janela aberta depois de esperar a rede
        const win = window.open('', '_blank')
        try {
          const r = await api(`${base}/celular`, { method: 'POST', body: { jid } })
          if (win) win.location = r.url
          else location.href = r.url
        } catch (err) {
          win?.close()
          throw err
        }
      } else if (acao === 'bloquear') {
        await api(`${base}/bloquear`, { method: 'POST', body: { jid } })
        toast('Este contato nunca vai receber convite')
      } else if (acao === 'liberar') {
        await api(`${base}/desbloquear`, { method: 'POST', body: { jid } })
        toast('Contato liberado')
      } else if (acao === 'remover') {
        await api(`${base}/remover`, { method: 'POST', body: { jid } })
      } else if (acao === 'copiar') {
        b.disabled = false
        return copy(b.dataset.phone, 'Número copiado')
      }
      await load()
    } catch (err) {
      toast(err.message)
      await load().catch(() => {})
    }
  })
  await load()
}

function capRow(c) {
  const quando = c.status === 'novo' ? `captado ${relTime(c.captadoEm)}`
    : c.status === 'entrou' ? `entrou ${relTime(c.entrouEm)}`
    : c.status === 'respondeu' ? `respondeu ${relTime(c.respondidoEm)}`
    : c.status === 'bloqueado' ? (c.motivo === 'sair' ? `pediu para sair ${relTime(c.bloqueadoEm)}` : 'você colocou na lista')
    : c.status === 'falhou' ? esc(c.erro || 'falhou')
    : `convidado ${relTime(c.enviadoEm)}${c.via === 'celular' ? ' pelo celular' : c.via === 'automacao' ? ' pela automação' : ''}`
  const pode = (c.status === 'novo' || c.status === 'falhou') && !c.outroNumero
  const acoes = [
    pode ? `<button type="button" class="small" data-acao="enviar" title="Enviar o convite por este número">${icon('send')}Convidar</button>` : '',
    pode && c.phone ? `<button type="button" class="ghost small" data-acao="celular" title="Abrir no WhatsApp do celular com a mensagem pronta">${icon('phone')}<span class="hide-sm">Pelo celular</span></button>` : '',
    c.status === 'bloqueado' && c.motivo !== 'sair' ? `<button type="button" class="ghost small" data-acao="liberar">Liberar</button>` : '',
    c.status !== 'bloqueado' ? `<button type="button" class="icon-btn" data-acao="bloquear" title="Nunca enviar para este contato" aria-label="Nunca enviar">${aficon('x')}</button>` : '',
    c.status !== 'bloqueado' ? `<button type="button" class="icon-btn" data-acao="remover" title="Tirar da lista" aria-label="Tirar da lista">${icon('trash')}</button>` : ''
  ].join('')
  return `<div class="cap-row" data-jid="${esc(c.jid)}">
    <span class="avatar sm cap-av">${initial(c)}</span>
    <div class="cap-info">
      <div class="cap-name">${esc(c.nome || fmtPhone(c.phone))} ${capBadge(c.status)}${c.admin ? '<span class="tag">admin</span>' : ''}${c.outroNumero ? '<span class="tag">já convidado por outro número</span>' : ''}</div>
      <small class="muted">${c.nome && c.phone ? `<button type="button" class="link-btn" data-acao="copiar" data-phone="${esc(c.phone)}">${esc(fmtPhone(c.phone))}</button> · ` : ''}${esc(c.grupo || '')}${c.grupo ? ' · ' : ''}${quando}</small>
    </div>
    <div class="cap-acoes">${acoes}</div>
  </div>`
}

// --- Mensagem: o texto padrão, o link e a prévia ---

async function capMensagem(inst, box) {
  const c = await api(`/afiliados/captacao/${enc(inst.name)}`)
  box.innerHTML = `<form id="cap-form" class="cols-2 top">
      <div class="card">
        <div class="card-title">${icon('chat')}<b>Mensagem do convite</b></div>
        <label class="field"><span>Link do seu grupo</span><input name="link" type="url" value="${esc(c.link)}" placeholder="https://chat.whatsapp.com/…" autocomplete="off">
          ${hint('O convite do grupo onde você posta as ofertas. No WhatsApp: dados do grupo › Convidar via link.')}</label>
        <label class="field"><span>Texto</span><textarea name="mensagem" rows="13" maxlength="1500">${esc(c.mensagem)}</textarea>
          ${hint('<code>{nome}</code> vira o primeiro nome da pessoa (some se o WhatsApp não mostrar), <code>{grupo}</code> o grupo onde você a encontrou e <code>{link}</code> o link acima. <code>{Oi|Olá|Opa}</code> sorteia uma das opções a cada envio: assim ninguém recebe o mesmo texto idêntico, que é o que o WhatsApp vê como disparo em massa. Deixe sempre o aviso do SAIR.')}</label>
        <div class="row-end"><button type="button" class="ghost small" id="cap-padrao">${aficon('undo')}Voltar para a mensagem padrão</button></div>
        <label class="field"><span>Resposta para quem manda SAIR</span><input name="respostaSair" value="${esc(c.respostaSair)}" maxlength="300">
          ${hint('Sai uma vez só, e a pessoa vai para a lista de não enviar de todos os seus números. Vazio = não responde.')}</label>
      </div>
      <div class="card">
        <div class="card-head"><div class="card-title">${icon('eye')}<b>Como chega</b></div><button type="button" class="ghost small" id="cap-sortear">${icon('restart')}Sortear de novo</button></div>
        ${hint('Três exemplos com nomes e grupos de mentira, cada um com um sorteio diferente.')}
        <div id="cap-previa" class="cap-previa"></div>
      </div>
    </form>`
  const form = $('#cap-form')
  const previa = async () => {
    try {
      const textos = await api(`/afiliados/captacao/${enc(inst.name)}/previa`, { method: 'POST', body: { mensagem: form.mensagem.value, link: form.link.value } })
      const el = $('#cap-previa')
      if (el) el.innerHTML = textos.map(t => `<div class="wa-preview cap-bubble">${waFormat(t)}</div>`).join('')
    } catch {}
  }
  let t = null
  form.addEventListener('input', () => { clearTimeout(t); t = setTimeout(previa, 400) })
  $('#cap-sortear').addEventListener('click', previa)
  $('#cap-padrao').addEventListener('click', () => {
    if (!confirm('Trocar o texto pela mensagem padrão?')) return
    form.mensagem.value = c.padrao.mensagem
    form.mensagem.dispatchEvent(new Event('input', { bubbles: true }))
  })
  autoSave(form, async names => {
    await api(`/afiliados/captacao/${enc(inst.name)}`, { method: 'PUT', body: formValues(form, names) })
  }, 'Salvo')
  previa()
}

// --- Automação: quantos por dia, em que horário e com que intervalo ---

async function capAutomacao(inst, box) {
  const c = await api(`/afiliados/captacao/${enc(inst.name)}`)
  const atual = CAP_RITMOS.find(r => r[2] === c.limiteDia && r[3] === c.intervaloMin && r[4] === c.intervaloMax)?.[0] || 'personalizado'
  const num = (k, label, max, help = '') => `<label class="field"><span>${label}</span><input name="${k}" type="number" min="1" max="${max}" inputmode="numeric" value="${esc(c[k])}">${help ? hint(help) : ''}</label>`
  box.innerHTML = `<form id="cap-form" class="stack">
      ${c.aviso ? `<div class="warn-box">${icon('alert')}<div>${esc(c.aviso)}</div></div>` : ''}
      <div class="card">
        ${toggleRow('automatico', 'Convidar sozinho todo dia', 'Pega o próximo da fila (na ordem em que foram captados) e manda o convite com "digitando…", um de cada vez, com um intervalo sorteado. Para sozinha se 3 envios seguidos falharem.', c.automatico)}
        <p class="note" id="cap-hoje"></p>
      </div>
      <div class="card">
        <div class="card-title">${icon('clock')}<b>Quantos por dia</b></div>
        <div class="pace-pick" id="cap-ritmo">${CAP_RITMOS.map(([k, l, , , , d]) => `<label class="pace ${atual === k ? 'on' : ''}"><input type="radio" name="_ritmo" value="${k}" ${atual === k ? 'checked' : ''}><b>${l}</b><small>${d}</small></label>`).join('')}
          <label class="pace ${atual === 'personalizado' ? 'on' : ''}"><input type="radio" name="_ritmo" value="personalizado" ${atual === 'personalizado' ? 'checked' : ''}><b>Personalizado</b><small>Você escolhe, até ${c.teto} por dia.</small></label></div>
        <div class="grid-2" id="cap-custom" ${atual === 'personalizado' ? '' : 'hidden'}>
          ${num('limiteDia', 'Convites por dia', c.teto, `Vale também para os convites que você manda na mão. O máximo é ${c.teto}.`)}
          <span></span>
          ${num('intervaloMin', 'Intervalo mínimo (min)', 240)}
          ${num('intervaloMax', 'Intervalo máximo (min)', 480)}
        </div>
      </div>
      <div class="card">
        <div class="card-title">${icon('clock')}<b>Horário</b></div>
        <div class="grid-2">
          <label class="field"><span>Começa às</span><input name="horaInicio" type="time" value="${esc(c.horaInicio)}"></label>
          <label class="field"><span>Termina às</span><input name="horaFim" type="time" value="${esc(c.horaFim)}"></label>
        </div>
        ${hint('Mensagem de desconhecido de madrugada vira denúncia. Horário comercial é o mais seguro.')}
        ${toggleRow('pularAdmins', 'Não captar os admins dos grupos', 'Os donos dos grupos de onde você tira os contatos são os que mais denunciam (e podem te tirar do grupo). Dá para salvar um admin escolhendo ele na lista.', c.pularAdmins)}
      </div>
    </form>`
  const form = $('#cap-form')
  const hoje = () => api(`/afiliados/captacao/${enc(inst.name)}/resumo`).then(d => {
    const el = $('#cap-hoje')
    if (!el) return
    const cf = d.config
    el.innerHTML = `Hoje: <b>${fmtNum(d.hoje.enviados)}</b> de ${cf.limiteDia} convites · <b>${fmtNum(d.porStatus.novo)}</b> na fila.${!d.conectado ? ' <b>A conexão está desligada.</b>' : cf.automatico && cf.proximoEm ? ` Próximo ${relTime(cf.proximoEm, { future: true })}.` : ''}`
  }).catch(() => {})
  hoje()
  $('#cap-ritmo').addEventListener('change', e => {
    $$('#cap-ritmo .pace').forEach(p => p.classList.toggle('on', p.querySelector('input').checked))
    const r = CAP_RITMOS.find(x => x[0] === e.target.value)
    $('#cap-custom').hidden = !!r
    if (r) {
      form.limiteDia.value = Math.min(r[2], c.teto)
      form.intervaloMin.value = r[3]
      form.intervaloMax.value = r[4]
      for (const k of ['limiteDia', 'intervaloMin', 'intervaloMax']) form[k].dispatchEvent(new Event('change', { bubbles: true }))
    }
  })
  form.automatico.addEventListener('change', e => {
    if (e.target.checked && !confirm(`Ligar os convites automáticos? Saem até ${form.limiteDia.value} por dia, das ${form.horaInicio.value} às ${form.horaFim.value}, para quem ainda não falou com este número. Isso tem risco de banimento.`)) {
      e.target.checked = false
      e.stopImmediatePropagation()
    }
  }, true)
  autoSave(form, async names => {
    await api(`/afiliados/captacao/${enc(inst.name)}`, { method: 'PUT', body: formValues(form, names) })
    hoje()
  }, 'Salvo')
}

// --- Não enviar: quem pediu SAIR e os números que você colocar ---

async function capExclusao(inst, box) {
  box.innerHTML = `<div class="cols-2 top">
      <div class="card">
        <div class="card-title">${aficon('x')}<b>Colocar números na lista</b></div>
        ${hint('Clientes, amigos, a família, quem já reclamou… Um por linha, com DDD. Vale para todos os seus números.')}
        <textarea id="cap-nums" rows="6" placeholder="(11) 99999-0000&#10;5521988887777"></textarea>
        <div class="row-end"><button type="button" class="small" id="cap-add">Adicionar à lista</button></div>
      </div>
      <div class="card">
        <div class="card-title">${icon('users')}<b>Na lista</b></div>
        ${hint('Quem respondeu SAIR fica aqui para sempre e não dá para liberar. Os que você colocou, dá.')}
        <div class="cap-list" id="cap-bl"><p class="muted">Carregando…</p></div>
      </div>
    </div>`
  const load = async () => {
    const r = await api(`/afiliados/captacao/${enc(inst.name)}/contatos?status=bloqueado&limit=200`)
    const el = $('#cap-bl')
    if (el) el.innerHTML = r.contatos.length ? r.contatos.map(capRow).join('') : '<p class="muted">Ninguém na lista ainda.</p>'
  }
  $('#cap-add').addEventListener('click', async () => {
    try {
      const r = await api(`/afiliados/captacao/${enc(inst.name)}/exclusao`, { method: 'POST', body: { numeros: $('#cap-nums').value } })
      toast(`${fmtNum(r.adicionados)} número${r.adicionados === 1 ? '' : 's'} na lista`)
      $('#cap-nums').value = ''
      load()
    } catch (err) {
      toast(err.message)
    }
  })
  $('#cap-bl').addEventListener('click', async e => {
    const b = e.target.closest('[data-acao="liberar"]')
    if (!b) return
    try {
      await api(`/afiliados/captacao/${enc(inst.name)}/desbloquear`, { method: 'POST', body: { jid: b.closest('[data-jid]').dataset.jid } })
      load()
    } catch (err) {
      toast(err.message)
    }
  })
  await load()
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

/** Participantes de um grupo, com caixas para escolher quem vai para a captação. */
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
  const livres = p => !p.status && !p.noSeuGrupo
  const marcados = new Set(ps.filter(p => livres(p) && !p.admin).map(p => p.jid))
  $('#modal-body').innerHTML = `
    <p class="muted">${fmtNum(d.grupo.total)} participantes · ${fmtNum(ps.filter(p => p.status).length)} já na captação${ps.some(p => p.noSeuGrupo) ? ` · ${fmtNum(ps.filter(p => p.noSeuGrupo).length)} já no seu grupo` : ''}${d.semNumero ? ` · ${fmtNum(d.semNumero)} com o número escondido pelo grupo` : ''}</p>
    ${d.semNumero ? hint('Alguns grupos escondem o número de quem participa. Esses contatos podem receber o convite pelo painel, mas não pelo celular.') : ''}
    <div class="cap-filtros"><input type="search" id="pp-q" placeholder="Buscar por nome ou número" autocomplete="off">
      <label class="fx-chip"><input type="checkbox" id="pp-all"><span>Marcar todos</span></label></div>
    <div class="groups cap-pp" id="pp-list"></div>
    <div class="row-end"><span class="muted" id="pp-n"></span><button type="button" id="pp-save">${icon('plus')}Salvar na captação</button></div>`
  const paint = () => {
    const q = ($('#pp-q')?.value || '').trim().toLowerCase()
    const list = ps.filter(p => !q || String(p.nome || '').toLowerCase().includes(q) || String(p.phone || '').includes(q.replace(/\D/g, '') || '§'))
    $('#pp-list').innerHTML = list.length ? list.map(p => `<label class="group pp-row ${livres(p) ? '' : 'dim'}">
        <input type="checkbox" data-jid="${esc(p.jid)}" ${marcados.has(p.jid) ? 'checked' : ''} ${livres(p) ? '' : 'disabled'}>
        <div class="group-info"><div class="group-name">${esc(p.nome || fmtPhone(p.phone))}${p.admin ? '<span class="tag">admin</span>' : ''}${p.noSeuGrupo ? '<span class="tag">já está no seu grupo</span>' : ''}${p.status ? capBadge(p.status) : ''}</div>
        <div class="hint">${p.nome ? esc(fmtPhone(p.phone)) : ''}</div></div></label>`).join('') : '<p class="muted">Ninguém com esse nome.</p>'
    $('#pp-n').textContent = `${fmtNum(marcados.size)} marcado${marcados.size === 1 ? '' : 's'}`
    $('#pp-save').disabled = !marcados.size
  }
  $('#pp-q').addEventListener('input', paint)
  $('#pp-all').addEventListener('change', e => {
    for (const p of ps) if (livres(p)) e.target.checked ? marcados.add(p.jid) : marcados.delete(p.jid)
    paint()
  })
  $('#pp-list').addEventListener('change', e => {
    const jid = e.target.dataset.jid
    if (!jid) return
    e.target.checked ? marcados.add(jid) : marcados.delete(jid)
    $('#pp-n').textContent = `${fmtNum(marcados.size)} marcado${marcados.size === 1 ? '' : 's'}`
    $('#pp-save').disabled = !marcados.size
  })
  $('#pp-save').addEventListener('click', async e => {
    e.currentTarget.disabled = true
    try {
      const r = await api(`/afiliados/captacao/${enc(name)}/grupos/${enc(gid)}/salvar`, { method: 'POST', body: { jids: [...marcados] } })
      closeModal()
      toast(`${fmtNum(r.novos)} contato${r.novos === 1 ? '' : 's'} na fila de convites`)
      if ($('#cap-body')) capIrPara({ name }, 'contatos')
      else location.hash = '#/automacao/captacao'
    } catch (err) {
      toast(err.message)
      e.currentTarget.disabled = false
    }
  })
  paint()
}
