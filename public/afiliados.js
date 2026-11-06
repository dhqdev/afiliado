// Telas da plataforma de afiliados: Início, Ofertas, Automação e Métricas de cada número.
// Usa os ajudantes do app.js (api, esc, icon, momo...), carregado logo depois deste arquivo.
/* global $, $$, api, esc, hint, icon, momo, momoBox, toast, fmtNum, openModal, closeModal, copy, enc, avatar,
   STATUS, onSubmit, paneHead, toggleRow, apiKey, refreshInstances, route, isAdmin, updateCard, paintUpdate, workspace,
   paintNumPicker, currentNum, noNumber, autoSave, saveBadge, flushSaves, tabGroups, tabStatus, tabComportamento, tabEvents,
   instances, numFilter, refreshAutos, autos */
/* exported renderOverview, updateOverview, renderOffers, renderAutomation, tabMetricas, AF_ICONS, AUTO_SECTIONS, fillGroups, relTime, aficon */

const AF_ICONS = {
  chart: 'M4 20V10M10 20V4M16 20v-7M22 20H2',
  story: 'M12 3a9 9 0 0 1 6.4 2.6M20.5 9.5a9 9 0 0 1 0 5M18.4 18.4A9 9 0 0 1 12 21M5.6 18.4A9 9 0 0 1 3 12M3.6 8.5A9 9 0 0 1 8.5 3.7M12 8.5v7M8.5 12h7',
  tag: 'M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8zM7.5 7.5h.01',
  inbox: 'M22 12h-6l-2 3h-4l-2-3H2M5.5 5h13L22 12v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z',
  pulse: 'M22 12h-4l-3 9L9 3l-3 9H2',
  cookie: 'M12 2a10 10 0 1 0 10 10 4 4 0 0 1-5-5 4 4 0 0 1-5-5zM8.5 8.5h.01M16 15.5h.01M12 12h.01M11 17h.01M7 14h.01',
  play2: 'M5 3l14 9-14 9z',
  undo: 'M3 7v6h6M3 13a9 9 0 1 0 3-7.7L3 8',
  x: 'M6 6l12 12M18 6 6 18',
  ext: 'M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6',
  next: 'M5 4l10 8-10 8zM19 5v14'
}

const OFFER_STATUS = {
  pronta: ['Na fila', 'info'],
  postando: ['Postando', 'warn'],
  enviada: ['Enviada', 'ok'],
  sem_imagem: ['Sem imagem', 'muted'],
  erro_afiliado: ['Erro no link', 'bad'],
  erro_envio: ['Erro no envio', 'bad'],
  descartada: ['Descartada', 'muted']
}
const STORES = { mercadolivre: ['Mercado Livre', 'ml'], shopee: ['Shopee', 'shp'], amazon: ['Amazon', 'amz'] }
const ROLES = { postador: 'Postador', leitor: 'Leitor' }
const RITMO_TXT = {
  cauteloso: ['Cauteloso', 'Até 40 posts por dia, 25 a 45 min entre eles (9 a 15 nos picos). Para começar e para números novos.'],
  normal: ['Normal', 'Até 60 posts por dia, 13 a 27 min (6 a 11 nos picos). Para números aquecidos, depois de 1 a 2 semanas sem aviso.'],
  personalizado: ['Personalizado', 'Você define o teto do dia e os intervalos.']
}
const afState = { dias: 7, data: null, loadedAt: 0, cfg: null, sync: null, offers: { status: '', loja: '', q: '', list: [], end: false } }
// as ofertas ficam 7 dias no banco (AFILIADOS_RETENTION_DAYS); o Início mostra hoje ou a semana
const retencao = () => afState.sync?.retencaoDias || 7

const aficon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${AF_ICONS[name]}"/></svg>`
const offerBadge = s => {
  const [label, cls] = OFFER_STATUS[s] || [s, 'muted']
  return `<span class="badge b-${cls}">${esc(label)}</span>`
}
const storeBadge = s => {
  const [label, cls] = STORES[s] || [s, '']
  return `<span class="store s-${cls}">${esc(label)}</span>`
}
/** Quando a oferta some sozinha, pelo prazo de limpeza do número dela (1 = à meia-noite). */
function apagaEm(o) {
  const d = o.limpezaDias || retencao()
  const dia = new Date(o.criadaEm)
  dia.setHours(0, 0, 0, 0)
  dia.setDate(dia.getDate() + d)
  const quando = dia.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
  return d === 1 ? `à meia-noite (${quando}), a limpeza deste número é diária` : `${quando} à meia-noite (limpeza a cada ${d} dias)`
}
const pct = (a, b) => (b ? Math.round((a / b) * 100) : 0)

function relTime(iso, { future = false } = {}) {
  if (!iso) return ''
  const diff = new Date(iso).getTime() - Date.now()
  const abs = Math.abs(diff)
  const min = Math.round(abs / 60_000)
  let txt
  if (min < 1) txt = 'agora'
  else if (min < 60) txt = `${min} min`
  else if (min < 24 * 60) txt = `${Math.floor(min / 60)}h${String(min % 60).padStart(2, '0')}`
  else txt = `${Math.round(min / 1440)} dia${min >= 2880 ? 's' : ''}`
  if (txt === 'agora') return txt
  return (future || diff > 0) ? `em ${txt}` : `há ${txt}`
}
const clock = iso => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })
const dayLabel = d => {
  const [, m, day] = d.split('-')
  return `${day}/${m}`
}
const weekday = d => new Date(`${d}T12:00:00`).toLocaleDateString('pt-BR', { weekday: 'short' }).replace('.', '')

// --- gráficos (SVG simples, sem biblioteca) ---

/** Barras agrupadas por dia. series: [{ name, values, cls }] */
function barChart(labels, series, { height = 168 } = {}) {
  // barras num SVG que estica na largura; eixos em HTML, para o texto não deformar
  const n = labels.length
  const max = Math.max(1, ...series.flatMap(s => s.values))
  const nice = niceMax(max)
  const slot = 10
  const groupW = Math.min(slot * 0.68, 7)
  const barW = groupW / series.length
  const y = v => 100 * (1 - v / nice)
  const ticks = [nice, nice / 2, 0]
  const grid = ticks.map(t => `<line x1="0" x2="${n * slot}" y1="${y(t)}" y2="${y(t)}" class="grid-l"/>`).join('')
  const bars = labels.map((lab, i) => {
    const x0 = slot * i + (slot - groupW) / 2
    return series.map((s, j) => {
      const v = s.values[i] || 0
      const h = v ? Math.max(1.2, 100 - y(v)) : 0
      return `<rect x="${x0 + j * barW + barW * 0.08}" y="${100 - h}" width="${barW * 0.84}" height="${h}" class="${s.cls}"><title>${esc(s.name)} · ${esc(dayLabel(lab))}: ${fmtNum(v)}</title></rect>`
    }).join('')
  }).join('')
  const every = n > 14 ? Math.ceil(n / 8) : 1
  const xs = labels.map((lab, i) => `<span>${i % every === 0 || i === n - 1 ? esc(n <= 7 ? weekday(lab) : dayLabel(lab)) : ''}</span>`).join('')
  const legend = series.length > 1 ? `<div class="legend">${series.map(s => `<span><i class="${s.cls}"></i>${esc(s.name)}</span>`).join('')}</div>` : ''
  return `${legend}<div class="chart-wrap" style="--h:${height}px">
    <div class="y-axis">${ticks.map(t => `<span style="top:${y(t)}%">${fmtNum(t)}</span>`).join('')}</div>
    <div class="plot"><svg class="chart" viewBox="0 0 ${n * slot} 100" preserveAspectRatio="none" role="img">${grid}${bars}</svg>
    <div class="x-axis" style="grid-template-columns:repeat(${n},minmax(0,1fr))">${xs}</div></div></div>`
}

function niceMax(v) {
  if (v <= 4) return 4
  const p = 10 ** Math.floor(Math.log10(v))
  const steps = [1, 2, 2.5, 5, 10].map(s => s * p)
  return steps.find(s => s >= v) || v
}

function sparkline(values, cls = 'c-a') {
  const w = 100
  const h = 26
  const max = Math.max(1, ...values)
  const step = values.length > 1 ? w / (values.length - 1) : w
  const pts = values.map((v, i) => `${(i * step).toFixed(1)},${(h - 2 - (v / max) * (h - 4)).toFixed(1)}`)
  return `<svg class="spark ${cls}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" aria-hidden="true"><polyline points="${pts.join(' ')}"/></svg>`
}

// --- Visão geral ---

async function renderOverview() {
  if (afState.dias > 7) afState.dias = 7
  $('#view').innerHTML = `
    <section class="view af">
      <div class="view-head">
        <div><h1>Início</h1><p class="muted" id="ov-date"></p></div>
        <div class="head-actions">
          <div class="seg" id="ov-days">${[[1, 'Hoje'], [7, '7 dias']].map(([v, l]) => `<button type="button" data-val="${v}" class="${afState.dias === v ? 'on' : ''}">${l}</button>`).join('')}</div>
          <button class="ghost" id="ov-pause"></button>
        </div>
      </div>
      <div id="ov-body"><p class="muted">Carregando…</p></div>
    </section>`
  $('#ov-date').textContent = `${new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })} · ${numFilter() || 'todos os números'}`
  $('#ov-days').addEventListener('click', e => {
    const b = e.target.closest('button[data-val]')
    if (!b) return
    afState.dias = Number(b.dataset.val)
    $$('#ov-days button').forEach(x => x.classList.toggle('on', x === b))
    loadOverview().catch(err => toast(err.message))
  })
  $('#ov-pause').addEventListener('click', async () => {
    const paused = afState.data?.envioPausado
    try {
      await api('/afiliados/pausa', { method: 'POST', body: { pausado: !paused, numero: numFilter() || undefined } })
      const quem = numFilter() ? ` do ${numFilter()}` : ' de todos os números'
      toast(paused ? `Envio${quem} retomado` : `Envio${quem} pausado. A captura continua.`)
      await loadOverview()
    } catch (err) {
      toast(err.message)
    }
  })
  await loadOverview()
}

async function loadOverview() {
  const [data, ultimas, sync] = await Promise.all([
    api(`/afiliados/visao?dias=${afState.dias}${numQs()}`),
    api(`/afiliados/ofertas?limit=14${numQs()}`),
    isAdmin() ? api('/afiliados/sync').catch(() => null) : null
  ])
  afState.data = data
  afState.sync = sync
  afState.loadedAt = Date.now()
  paintOverview(data, ultimas)
}

/** Atualização periódica (chamada pelo tick do app.js): no máximo a cada 15 s. */
function updateOverview() {
  // não repinta enquanto você digita em algum campo do Início (ex.: o webhook de atualização)
  if (Date.now() - afState.loadedAt < 15_000 || !$('#ov-body') || $('#ov-body').contains(document.activeElement)) return
  loadOverview().catch(() => {})
}

function overviewMomo(d) {
  const bad = d.saude.filter(s => s.nivel === 'erro')
  if (d.envioPausado) return ['dormindo', 'O envio está <b>pausado</b>. As ofertas continuam sendo capturadas e esperam na fila.']
  if (bad.length) return ['alerta', `${esc(bad[0].titulo)}: ${esc(bad[0].detalhe)}${bad.length > 1 ? ` E mais ${bad.length - 1} ponto${bad.length > 2 ? 's' : ''} em <b>Saúde</b>.` : ''} <a href="${healthLink(bad[0].chave) || '#/automacao'}">Resolver</a>`]
  const r = d.ritmo
  if (r.proximoEm) return ['feliz', `Tudo certo. Próximo post <b>${relTime(r.proximoEm, { future: true })}</b> (${r.enviadosHoje} de ${r.postsPorDia} hoje).`]
  return ['oi', `Tudo certo. ${esc(r.motivo === 'fila vazia' ? 'A fila está vazia: o próximo post sai assim que chegar uma oferta.' : `Agora: ${r.motivo}.`)}`]
}

function ritmoLine(r, paused) {
  if (paused) return '<span class="badge b-muted">Pausado</span>'
  if (r.bloqueado) return `<span class="badge b-bad">Parado</span><span class="muted">${esc(r.motivo)}</span>`
  const next = r.proximoEm ? `próximo ${relTime(r.proximoEm, { future: true })} · ${clock(r.proximoEm)}` : esc(r.motivo)
  return `<span class="badge b-ok">Ativo</span><span class="muted">${next}</span>`
}

function paintOverview(d, ultimas) {
  const btn = $('#ov-pause')
  if (btn) btn.innerHTML = d.envioPausado ? `${aficon('play2')}Retomar envio` : `${icon('pause')}Pausar envio`
  const say = overviewMomo(d)
  const periodo = afState.dias === 1 ? 'hoje' : `${afState.dias} dias`
  const sum = k => d.serie.reduce((a, s) => a + (s[k] || 0), 0)
  const r = d.ritmo
  const kpi = (label, value, sub, cls = '') => `<div class="kpi ${cls}"><small>${label}</small><b>${value}</b><span>${sub}</span></div>`
  const totalCap = sum('capturadas')
  const totalEnv = sum('enviadas')

  $('#ov-body').innerHTML = `
    ${momoBox(say[0], say[1])}
    <div class="kpis">
      ${kpi('Capturadas hoje', fmtNum(d.hoje.capturadas), `${fmtNum(totalCap)} em ${periodo}`)}
      ${kpi('Postadas hoje', `${fmtNum(r.enviadosHoje)}<em>/${r.postsPorDia}</em>`, `<span class="meter"><i style="width:${Math.min(100, pct(r.enviadosHoje, r.postsPorDia))}%"></i></span>`)}
      ${kpi('Na fila', fmtNum(d.hoje.fila), 'prontas para postar')}
      ${kpi('Erros hoje', fmtNum(d.hoje.erros), d.hoje.erros ? '<a href="#/ofertas?status=erro_afiliado,erro_envio">ver ofertas</a>' : 'nenhum', d.hoje.erros ? 'warn' : '')}
    </div>
    <div class="ov-cols">
      <div class="ov-main">
        <div class="card">
          <div class="card-head"><div class="card-title">${aficon('chart')}<b>Ofertas por dia</b></div><div class="ritmo-line">${ritmoLine(r, d.envioPausado)}</div></div>
          ${barChart(d.serie.map(s => s.dia), [
            { name: 'Capturadas', values: d.serie.map(s => s.capturadas), cls: 'c-b' },
            { name: 'Postadas', values: d.serie.map(s => s.enviadas), cls: 'c-a' }
          ], { height: 140 })}
          <p class="hint">${totalCap ? `${pct(totalEnv, totalCap)}% das capturadas foram postadas em ${periodo}. ` : ''}Ritmo <b>${esc(RITMO_TXT[r.modo]?.[0] || r.modo)}</b>, das ${esc(r.horaInicio)} às ${esc(r.horaFim)}.</p>
        </div>
        <div class="card">
          <div class="card-head"><div class="card-title">${icon('clock')}<b>O que está acontecendo</b></div><a href="#/ofertas" class="muted small-link">Todas as ofertas ${icon('chevron')}</a></div>
          <div class="feed" id="ov-feed">${activityFeed(ultimas)}</div>
        </div>
        <div class="ov-pair">
          <div class="card">
            <div class="card-title">${aficon('tag')}<b>Por loja</b></div>
            ${d.lojas.length ? `<table class="tbl"><thead><tr><th></th><th>Capturadas</th><th>Postadas</th><th>Erros</th></tr></thead><tbody>
              ${d.lojas.map(l => `<tr><td>${storeBadge(l.loja)}</td><td>${fmtNum(l.capturadas)}</td><td>${fmtNum(l.enviadas)}</td><td class="${l.erros ? 'bad-t' : ''}">${fmtNum(l.erros)}</td></tr>`).join('')}
            </tbody></table>` : '<p class="muted">Sem ofertas no período.</p>'}
          </div>
          <div class="card">
            <div class="card-title">${icon('users')}<b>Grupos que mais rendem</b></div>
            ${d.fontes.length ? `<div class="rank">${d.fontes.map(f => `<div class="rank-row"><span class="grow"><b>${esc(f.nome || f.grupo)}</b><small class="muted">${fmtNum(f.enviadas)} postadas</small></span><span class="rank-bar"><i style="width:${pct(f.capturadas, d.fontes[0].capturadas)}%"></i></span><b class="num">${fmtNum(f.capturadas)}</b></div>`).join('')}</div>` : '<p class="muted">Nenhuma captura no período.</p>'}
          </div>
        </div>
        <div class="section-title"><h2>Números</h2><a href="#/numeros" class="muted small-link">Conexões ${icon('chevron')}</a></div>
        <div class="num-grid">${d.numeros.length ? d.numeros.map(numberCard).join('') : `<div class="empty">${momo('pensando', 56)}<p><b>Nenhum número ainda.</b></p><a class="btn" href="#/numeros">Conectar um número</a></div>`}</div>
      </div>
      <div class="ov-side">
        ${healthCard(d.saude)}
        ${afState.sync?.usado ? n8nCard(afState.sync) : ''}
        <div id="upd-slot"></div>
        ${groupCard(d.grupo)}
      </div>
    </div>`
  $('#ov-feed').addEventListener('click', onOfferClick)
  // o cartão de atualização é o mesmo elemento sempre (não perde o que você digitou quando o Início repinta)
  const upd = isAdmin() && updateCard()
  if (upd) {
    $('#upd-slot').replaceWith(upd)
    if (!upd.dataset.painted) {
      upd.dataset.painted = '1'
      paintUpdate()
    }
    if (location.hash.includes('atualizar') && !afState.updScrolled) {
      afState.updScrolled = true
      upd.scrollIntoView({ block: 'center', behavior: 'smooth' })
    }
  } else $('#upd-slot')?.remove()
}

/** As últimas coisas que aconteceram com as ofertas, da mais nova para a mais velha. */
function activityFeed(list) {
  const ev = []
  for (const o of list) {
    const push = e => ev.push({ ...e, o, what })
    const what = String(o.legenda || '').replace(/https?:\/\/\S+/g, '').replace(/[*_~]/g, '').replace(/\s+/g, ' ').trim().slice(0, 90)
    const src = o.grupoOrigemNome ? ` de <b>${esc(o.grupoOrigemNome)}</b>` : ''
    push({ at: o.criadaEm, ic: 'inbox', cls: '', txt: `Capturada${src}${o.instanciaOrigem ? ` pelo ${esc(o.instanciaOrigem)}` : ''}` })
    if (o.enviadaEm) push({ at: o.enviadaEm, ic: 'send', cls: 'ok', txt: `Postada no grupo${o.instanciaEnvio ? ` pelo ${esc(o.instanciaEnvio)}` : ''}` })
    if (o.statusEm && !o.statusErro) push({ at: o.statusEm, ic: 'story', cls: 'ok', txt: 'Postada no status' })
    if (o.status === 'erro_afiliado' || o.status === 'erro_envio') push({ at: o.enviadaEm || o.criadaEm, ic: 'alert', cls: 'bad', txt: `${o.status === 'erro_afiliado' ? 'Erro no link' : 'Erro no envio'}: ${esc(o.erro || 'sem detalhe')}` })
  }
  ev.sort((a, b) => new Date(b.at) - new Date(a.at))
  if (!ev.length) return `<p class="muted pad">Assim que um grupo acompanhado mandar uma oferta, ela aparece aqui.</p>`
  return ev.slice(0, 12).map(e => `<button type="button" class="feed-row" data-id="${e.o.id}">
      <span class="feed-ico ${e.cls}">${icon(e.ic)}</span>
      <span class="grow"><span class="feed-txt">${e.txt}</span><small>${storeBadge(e.o.loja)}<span class="muted">${esc(e.what || 'Sem legenda')}</span></small></span>
      <time class="muted">${clock(e.at)}</time></button>`).join('')
}

/** Cartão do n8n no Início: se o fluxo está conversando com o painel. */
function n8nCard(s) {
  if (!s) return ''
  return `<a class="card link-card-big" href="#/automacao/n8n">
    <div class="card-head"><div class="card-title">${icon('flow')}<b>n8n</b></div>${syncChip(s).replace(/^<a /, '<span ').replace(/<\/a>$/, '</span>').replace(/ href="[^"]*"/, '')}</div>
    <div class="mini-kv"><span>Última captura</span><b>${s.captura ? relTime(s.captura) : '–'}</b></div>
    <div class="mini-kv"><span>Última oferta convertida</span><b>${s.oferta ? relTime(s.oferta) : '–'}</b></div>
    <div class="mini-kv"><span>Leu a configuração</span><b>${s.configuracao ? relTime(s.configuracao) : '–'}</b></div>
    ${s.capturaErro ? `<p class="warn-box">${icon('alert')}${esc(s.capturaErro)}</p>` : ''}
  </a>`
}

/** Para onde levar quem toca em "ajustar" num ponto da Saúde (chave:número leva já com o número escolhido). */
function healthLink(chave) {
  const [k, num] = String(chave).split(':')
  const to = ({
    postador: '#/automacao/envio',
    destino: '#/automacao/envio',
    'cookie-ml': '#/automacao/contas',
    'cookie-amazon': '#/automacao/contas',
    shopee: '#/automacao/contas',
    tags: '#/automacao/contas',
    n8n: '#/automacao/n8n',
    leitores: '#/automacao/grupos',
    fluxo: '#/fluxo',
    status: '#/automacao/status'
  })[k]
  return to ? `${to}${num ? `?n=${enc(num)}` : ''}` : ''
}

/** ?numero=... das telas que filtram pelo número do topo (vazio = todos). */
const numQs = () => (numFilter() ? `&numero=${enc(numFilter())}` : '')

/** Saúde: o que precisa de atenção aparece inteiro; o que está em dia vira uma linha só. */
function healthCard(list) {
  const bad = list.filter(h => !h.ok)
  const ok = list.filter(h => h.ok)
  return `<div class="card">
    <div class="card-head"><div class="card-title">${aficon('pulse')}<b>Saúde</b></div>${bad.length ? `<span class="badge b-warn">${bad.length} para ver</span>` : '<span class="badge b-ok">Tudo certo</span>'}</div>
    <div class="health">${bad.map(healthRow).join('')}</div>
    ${ok.length ? `<details class="health-ok"><summary>${ok.length} ${ok.length > 1 ? 'pontos em dia' : 'ponto em dia'}</summary><div class="health">${ok.map(healthRow).join('')}</div></details>` : ''}
  </div>`
}

function healthRow(h) {
  let det = h.detalhe
  if (h.chave === 'captura' && h.ok) det = `capturada ${relTime(det)}`
  const fix = !h.ok && healthLink(h.chave) ? ` <a href="${healthLink(h.chave)}">ajustar</a>` : ''
  return `<div class="h-row h-${h.nivel}"><i></i><span><b>${esc(h.titulo)}</b><small>${esc(det)}${fix}</small></span></div>`
}

function numberCard(n) {
  const roles = n.papeis.map(p => `<span class="role r-${p}">${ROLES[p] || p}</span>`).join('')
  const m = (k, label) => `<div><b>${fmtNum(n.hoje[k])}</b><small>${label}</small></div>`
  const main = n.papeis.includes('postador') ? 'postadas' : n.papeis.includes('leitor') ? 'capturas' : 'recebidas'
  return `<a class="ncard" href="#/metricas/${enc(n.name)}">
    <div class="ncard-top">${avatar(n, 'sm')}<span class="who"><b>${esc(n.name)}</b><small>${n.phone ? `+${esc(n.phone)}` : esc(STATUS[n.status]?.label || n.status)}</small></span><span class="roles">${roles}</span></div>
    <div class="ncard-metrics">${m('recebidas', 'recebidas')}${m('enviadas', 'enviadas')}${m('capturas', 'capturas')}${m('postadas', 'postadas')}${m('entradas', 'entradas')}</div>
    <div class="ncard-foot"><small class="muted">${esc(({ postadas: 'Postadas', capturas: 'Capturas', recebidas: 'Recebidas' })[main])} · ${n.dias.length} dias</small>${sparkline(n.serie[main])}</div>
  </a>`
}

function groupCard(g) {
  if (!g) {
    const varios = !numFilter() && autos.length > 1
    return `<div class="card"><div class="card-title">${icon('users')}<b>Seu grupo</b></div>
      <p class="muted">${varios ? 'Cada número posta num grupo: escolha um número no topo para ver o dele.' : 'Escolha o grupo de destino em <a href="#/automacao/envio">Automação › Envio</a> para acompanhar entradas e saídas.'}</p></div>`
  }
  const ent = g.entradas.reduce((a, b) => a + b, 0)
  const sai = g.saidas.reduce((a, b) => a + b, 0)
  const saldo = ent - sai
  return `<div class="card">
    <div class="card-title">${icon('users')}<b>${esc(g.nome || 'Seu grupo')}</b>${g.admin ? '<span class="role r-postador">Admin</span>' : ''}</div>
    <div class="mini-kpis">
      <div><b>${g.membros !== null && g.membros !== undefined ? fmtNum(g.membros) : '–'}</b><small>membros</small></div>
      <div><b class="ok-t">+${fmtNum(ent)}</b><small>entradas</small></div>
      <div><b class="bad-t">−${fmtNum(sai)}</b><small>saídas</small></div>
      <div><b>${saldo >= 0 ? '+' : '−'}${fmtNum(Math.abs(saldo))}</b><small>saldo</small></div>
    </div>
    ${g.dias?.length > 1 ? barChart(g.dias, [{ name: 'Entradas', values: g.entradas, cls: 'c-ok' }, { name: 'Saídas', values: g.saidas, cls: 'c-bad' }], { height: 120 }) : ''}
    ${g.erro ? `<p class="hint">${esc(g.erro)}</p>` : ''}
  </div>`
}

// --- Ofertas ---

const cleanText = o => String(o.legenda || o.erro || '').replace(/https?:\/\/\S+/g, '').replace(/(^|\s)[*_~]+|[*_~]+(?=\s|$)/g, '$1').replace(/\s+/g, ' ').trim()
const shortDay = iso => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })

/** Uma oferta na lista: no notebook vira uma linha de tabela (loja, origem, horário, status); no celular, um cartão. */
function offerRow(o) {
  const thumb = o.imagemUrl ? `<img src="${esc(o.imagemUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''
  const text = cleanText(o)
  const posted = o.enviadaEm ? `postada ${clock(o.enviadaEm)}${o.instanciaEnvio ? ` · ${esc(o.instanciaEnvio)}` : ''}` : ''
  const side = posted || (o.erro && o.status.startsWith('erro') ? esc(o.erro).slice(0, 60) : '')
  const del = o.status !== 'postando' ? `<button type="button" class="o-del" data-del="${o.id}" title="Excluir esta oferta" aria-label="Excluir">${icon('trash')}</button>` : ''
  return `<div class="orow" role="button" tabindex="0" data-id="${o.id}">
    <span class="thumb s-${(STORES[o.loja] || [])[1] || ''}">${aficon('tag')}${thumb}</span>
    <span class="o-main"><span class="offer-text">${esc(text || 'Sem legenda')}</span>
      <small class="o-sub">${storeBadge(o.loja)}${o.origem === 'busca' ? '<span>busca própria</span>' : o.grupoOrigemNome ? `<span>de ${esc(o.grupoOrigemNome)}</span>` : ''}<span>${esc(relTime(o.criadaEm))}</span></small></span>
    <span class="o-col o-store">${storeBadge(o.loja)}</span>
    <span class="o-col o-src"><b>${esc(o.origem === 'busca' ? 'Busca própria' : o.grupoOrigemNome || o.grupoOrigem || '–')}</b><small>${o.instanciaOrigem ? `lida por ${esc(o.instanciaOrigem)}` : ''}</small></span>
    <span class="o-col o-time"><b>${clock(o.criadaEm)}</b><small>${shortDay(o.criadaEm)}</small></span>
    <span class="o-col o-st">${offerBadge(o.status)}${side ? `<small>${side}</small>` : ''}</span>
    <span class="o-act">${del}</span>
  </div>`
}
const offerHead = `<div class="orow o-head" aria-hidden="true"><span></span><span>Oferta</span><span class="o-col o-store">Loja</span><span class="o-col o-src">Origem</span><span class="o-col o-time">Capturada</span><span class="o-col o-st">Status</span><span class="o-act"></span></div>`

async function onOfferClick(e) {
  const del = e.target.closest('[data-del]')
  if (del) {
    e.stopPropagation()
    if (!confirm('Excluir esta oferta de vez? Ela some da fila e da lista.')) return
    del.disabled = true
    try {
      await api(`/afiliados/ofertas/${del.dataset.del}`, { method: 'DELETE' })
      del.closest('.orow')?.remove()
      toast('Oferta excluída')
      if (route.view === 'offers') paintOfferKpis()
    } catch (err) {
      toast(err.message)
      del.disabled = false
    }
    return
  }
  const b = e.target.closest('[data-id]')
  if (!b) return
  try {
    openOffer(await api(`/afiliados/ofertas/${b.dataset.id}`))
  } catch (err) {
    toast(err.message)
  }
}

/** Formatação do WhatsApp (*negrito*, _itálico_, ~riscado~) e links clicáveis, para a prévia. */
function waFormat(text) {
  return esc(text)
    .replace(/(https?:\/\/[^\s<]+)/g, '<a href="$1" target="_blank" rel="noopener noreferrer">$1</a>')
    .replace(/(^|\s)\*([^*\n]+)\*/g, '$1<b>$2</b>')
    .replace(/(^|\s)_([^_\n]+)_/g, '$1<i>$2</i>')
    .replace(/(^|\s)~([^~\n]+)~/g, '$1<s>$2</s>')
}

async function mediaBlobUrl(o) {
  if (!o.imagemMensagemId) return null
  const inst = o.imagemInstancia || o.instanciaOrigem
  if (!inst) return null
  try {
    const res = await fetch(`/api/instances/${enc(inst)}/messages/${enc(o.imagemMensagemId)}/media`, { headers: { apikey: apiKey } })
    if (!res.ok) return null
    return URL.createObjectURL(await res.blob())
  } catch {
    return null
  }
}

function openOffer(o) {
  const canPost = ['pronta', 'sem_imagem', 'erro_envio', 'descartada', 'enviada'].includes(o.status)
  const link = (label, url) => (url ? `<div class="kv"><small>${label}</small><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url)}</a></div>` : '')
  openModal(`Oferta #${o.id}`, `
    <div class="offer-detail">
      <div class="od-msg"><div class="wa"><div class="bubble">
        <div class="bubble-img" id="of-img">${o.imagemUrl ? `<img src="${esc(o.imagemUrl)}" alt="" referrerpolicy="no-referrer">` : ''}</div>
        <p>${waFormat(o.legenda || '')}</p>
        <small>${o.enviadaEm ? clock(o.enviadaEm) : ''}</small>
      </div></div></div>
      <div class="od-info">
      <div class="offer-meta">${storeBadge(o.loja)}${offerBadge(o.status)}${o.proxima ? '<span class="badge b-ok">Próxima da fila</span>' : ''}<span class="muted">${new Date(o.criadaEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span></div>
      ${o.erro ? `<div class="warn-box">${icon('alert')}<span>${esc(o.erro)}</span></div>` : ''}
      <div class="kvs">
        ${link('Seu link', o.linkAfiliado)}
        ${link('Link original', o.linkOriginal)}
        ${o.origem === 'busca' ? '<div class="kv"><small>De onde veio</small><span>Busca própria (achada nas lojas pelo painel)</span></div>' : ''}
        ${o.grupoOrigem ? `<div class="kv"><small>Capturada no grupo</small><span>${esc(o.grupoOrigemNome || o.grupoOrigem)}${o.instanciaOrigem ? ` · lida pelo ${esc(o.instanciaOrigem)}` : ''}</span></div>` : ''}
        <div class="kv"><small>Capturada</small><span>${new Date(o.criadaEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} (${esc(relTime(o.criadaEm))})</span></div>
        ${o.produtoId ? `<div class="kv"><small>Produto</small><span><code>${esc(o.produtoId)}</code></span></div>` : ''}
        ${o.grupoDestino ? `<div class="kv"><small>Grupo de destino</small><span><code>${esc(o.grupoDestino)}</code></span></div>` : ''}
        ${o.enviadaEm ? `<div class="kv"><small>Postada</small><span>${new Date(o.enviadaEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} por ${esc(o.instanciaEnvio || '')}</span></div>` : ''}
        <div class="kv"><small>Apagada sozinha</small><span>${apagaEm(o)}</span></div>
        ${o.statusEm ? `<div class="kv"><small>Status do WhatsApp</small><span>${o.statusErro ? `não saiu: ${esc(o.statusErro)}` : `no status desde ${new Date(o.statusEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`}</span></div>` : ''}
      </div>
      <div class="row-end">
        <button class="ghost small" data-act="copy">${icon('copy')}Copiar legenda</button>
        ${o.status !== 'postando' ? `<button class="ghost small danger" data-act="excluir">${icon('trash')}Excluir</button>` : ''}
        ${o.status !== 'descartada' && o.status !== 'postando' ? `<button class="ghost small danger" data-act="descartar">${aficon('x')}Descartar</button>` : ''}
        ${['pronta', 'sem_imagem', 'erro_envio', 'descartada'].includes(o.status) && !o.proxima ? `<button class="ghost small" data-act="proxima">${aficon('next')}Postar em seguida</button>` : ''}
        ${['erro_envio', 'descartada', 'sem_imagem', 'erro_afiliado'].includes(o.status) ? `<button class="ghost small" data-act="reenfileirar">${aficon('undo')}Voltar para a fila</button>` : ''}
        ${o.status === 'enviada' && (o.imagemMensagemId || o.imagemUrl || o.linkAfiliado) ? `<button class="ghost small" data-act="status">${aficon('story')}Postar no status</button>` : ''}
        ${canPost ? `<button class="small" data-act="postar">${icon('send')}Postar agora</button>` : ''}
      </div>
      </div>
    </div>`)
  $('#modal').classList.add('wide')
  mediaBlobUrl(o).then(url => {
    if (url && $('#of-img')) $('#of-img').innerHTML = `<img src="${url}" alt="">`
  })
  $('#modal-body .row-end').addEventListener('click', async e => {
    const b = e.target.closest('button[data-act]')
    if (!b) return
    const act = b.dataset.act
    if (act === 'copy') return copy(o.legenda || '', 'Legenda copiada')
    if (act === 'postar' && !confirm('Postar esta oferta agora no grupo de destino, fora do ritmo?')) return
    if (act === 'excluir' && !confirm('Excluir esta oferta de vez? Ela some da fila e da lista.')) return
    if (act === 'status' && !confirm('Postar esta oferta agora no status? Sai onde está escolhido em Automação › Status do WhatsApp (grupo ou número).')) return
    b.disabled = true
    try {
      if (act === 'status') {
        b.textContent = 'Postando…'
        const r = await api(`/afiliados/ofertas/${o.id}/status`, { method: 'POST' }).catch(err => ({ ok: false, erro: err.message }))
        toast(r.ok ? `${r.onde === 'grupo' ? 'No status do grupo' : `No status para ${r.recipients} contatos`}${r.cartao ? ` · cartão ${r.cartao}` : ''}` : `Não deu: ${r.erro}`)
        openOffer(await api(`/afiliados/ofertas/${o.id}`))
      } else if (act === 'postar') {
        b.textContent = 'Postando…'
        const r = await api(`/afiliados/ofertas/${o.id}/postar`, { method: 'POST', body: { manual: true } })
        toast(r.ok ? `Postada (${r.via})` : `Não deu: ${r.erro}`)
        openOffer(r.oferta)
      } else if (act === 'excluir') {
        await api(`/afiliados/ofertas/${o.id}`, { method: 'DELETE' })
        toast('Oferta excluída')
        closeModal()
      } else if (act === 'proxima') {
        openOffer(await api(`/afiliados/ofertas/${o.id}/proxima`, { method: 'POST', body: {} }))
        toast('É a próxima a sair na fila')
      } else {
        const r = await api(`/afiliados/ofertas/${o.id}/${act}`, { method: 'POST' })
        toast(act === 'descartar' ? 'Oferta descartada' : 'Voltou para a fila')
        openOffer(r)
      }
      refreshOffersList()
    } catch (err) {
      toast(err.message)
      b.disabled = false
    }
  })
}

const OFFER_FILTERS = [
  ['', 'Todas'],
  ['pronta', 'Fila'],
  ['enviada', 'Enviadas'],
  ['erro_afiliado,erro_envio', 'Com erro'],
  ['sem_imagem,descartada', 'Fora da fila']
]

async function renderOffers() {
  const st = afState.offers
  const qs = new URLSearchParams(location.hash.split('?')[1] || '')
  if (qs.has('status')) st.status = qs.get('status')
  $('#view').innerHTML = `
    <section class="view af">
      <div class="view-head"><div><h1>Ofertas</h1><p class="muted">${numFilter() ? `As ofertas do <b>${esc(numFilter())}</b>` : 'Tudo o que foi capturado nos grupos acompanhados'}, com o seu link. Em <b>Fila</b> você vê a ordem de cada número, escolhe a próxima, exclui e define de quanto em quanto tempo a fila zera.</p></div></div>
      <div class="kpis" id="of-kpis"></div>
      <div class="toolbar">
        <div class="seg" id="of-status">${OFFER_FILTERS.map(([v, l]) => `<button type="button" data-val="${v}" class="${st.status === v ? 'on' : ''}">${l}</button>`).join('')}</div>
        <select id="of-loja" aria-label="Loja"><option value="">Todas as lojas</option>${Object.entries(STORES).map(([k, [l]]) => `<option value="${k}" ${st.loja === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
        <label class="search">${icon('search')}<input id="of-q" type="search" placeholder="Pesquisar na legenda" value="${esc(st.q)}" aria-label="Pesquisar"></label>
      </div>
      <div class="offers" id="of-list"><p class="muted pad">Carregando…</p></div>
      <div class="row-end"><button class="ghost" id="of-more" hidden>Carregar mais</button></div>
    </section>`
  $('#of-status').addEventListener('click', e => {
    const b = e.target.closest('button[data-val]')
    if (!b) return
    st.status = b.dataset.val
    $$('#of-status button').forEach(x => x.classList.toggle('on', x === b))
    loadOffers(true)
  })
  $('#of-loja').addEventListener('change', e => { st.loja = e.target.value; loadOffers(true) })
  let t
  $('#of-q').addEventListener('input', e => {
    clearTimeout(t)
    t = setTimeout(() => { st.q = e.target.value.trim(); loadOffers(true) }, 300)
  })
  $('#of-list').addEventListener('click', e => (st.status === 'pronta' ? onQueueClick(e) : onOfferClick(e)))
  $('#of-list').addEventListener('change', onQueueChange)
  $('#of-list').addEventListener('keydown', e => {
    if (e.key === 'Enter' && e.target.matches('.orow[data-id]')) onOfferClick(e)
  })
  $('#of-more').addEventListener('click', () => loadOffers(false))
  paintOfferKpis()
  await loadOffers(true)
}

/** Números da semana em cima da lista: quanto entrou, quanto saiu, o que espera e o que deu erro. */
async function paintOfferKpis() {
  try {
    const d = await api(`/afiliados/visao?dias=${retencao()}${numQs()}`)
    const sum = k => d.serie.reduce((a, s) => a + (s[k] || 0), 0)
    const kpi = (label, value, sub, cls = '') => `<div class="kpi ${cls}"><small>${label}</small><b>${value}</b><span>${sub}</span></div>`
    const el = $('#of-kpis')
    if (el) {
      el.innerHTML = `${kpi('Capturadas', fmtNum(sum('capturadas')), `em ${retencao()} dias · ${fmtNum(d.hoje.capturadas)} hoje`)}
        ${kpi('Postadas', fmtNum(sum('enviadas')), `${fmtNum(d.ritmo.enviadosHoje)} hoje`)}
        ${kpi('Na fila', fmtNum(d.hoje.fila), 'esperando a vez')}
        ${kpi('Com erro hoje', fmtNum(d.hoje.erros), d.hoje.erros ? 'toque em "Com erro"' : 'nenhum', d.hoje.erros ? 'warn' : '')}`
    }
  } catch {}
}

async function loadOffers(reset) {
  const st = afState.offers
  if (st.status === 'pronta') return loadQueues()
  const params = new URLSearchParams({ limit: 40 })
  if (st.status) params.set('status', st.status)
  if (st.loja) params.set('loja', st.loja)
  if (st.q) params.set('q', st.q)
  if (numFilter()) params.set('numero', numFilter())
  if (!reset && st.list.length) params.set('antes', st.list[st.list.length - 1].id)
  const page = await api(`/afiliados/ofertas?${params}`)
  st.list = reset ? page : st.list.concat(page)
  st.end = page.length < 40
  const box = $('#of-list')
  if (!box) return
  box.classList.remove('queues')
  box.innerHTML = st.list.length
    ? offerHead + st.list.map(offerRow).join('')
    : `<div class="empty">${momo('pensando', 56)}<p><b>Nenhuma oferta com esse filtro.</b></p><p class="muted">As ofertas chegam quando um grupo acompanhado manda um link do Mercado Livre, da Shopee ou da Amazon.</p></div>`
  $('#of-more').hidden = st.end
}

function refreshOffersList() {
  if (route.view === 'offers') loadOffers(true).catch(() => {})
  if (route.view === 'overview') { afState.loadedAt = 0; updateOverview() }
}

// --- Automação: tudo do número escolhido no topo; embaixo, o que vale para todos ---

const AUTO_SECTIONS = [
  {
    group: 'Este número',
    items: [
      ['envio', 'Envio', 'send', 'Se ele posta, em qual grupo e quem roda'],
      ['fluxo', 'Fluxo', 'nodes', 'O caminho das ofertas, nó por nó'],
      ['ritmo', 'Ritmo e horário', 'clock', 'Quantos posts por dia e em que horário'],
      ['grupos', 'Grupos', 'users', 'De quais grupos ele copia ofertas'],
      ['status', 'Status do WhatsApp', 'story', 'Status automático e postar na mão'],
      ['busca', 'Busca própria', 'search', 'Opcional: o painel acha ofertas nas lojas sozinho'],
      ['comportamento', 'Comportamento', 'sliders', 'Ritmo humano, ligações e leitura']
    ]
  },
  {
    group: 'Vale para todos',
    items: [
      ['contas', 'Contas de afiliado', 'tag', 'Shopee, Amazon e Mercado Livre'],
      ['ia', 'Textos por IA', 'spark', 'Chave do OpenRouter para escrever as legendas'],
      ['geral', 'Captura e alertas', 'alert', 'Ligar a captura e o número de alerta'],
      ['n8n', 'Fluxo do n8n', 'flow', 'Para os números que rodam pelo n8n']
    ]
  },
  {
    group: 'Avançado',
    items: [
      ['webhook', 'Webhook', 'link', 'Eventos deste número para outra URL'],
      ['websocket', 'WebSocket', 'plug', 'Eventos em tempo real']
    ]
  }
]
// cliente do white label: sem n8n, webhook e WebSocket (são da plataforma)
const SO_DONO = ['n8n', 'webhook', 'websocket']
const autoSections = () => (isAdmin() ? AUTO_SECTIONS : AUTO_SECTIONS.map(g => ({ ...g, items: g.items.filter(i => !SO_DONO.includes(i[0])) })).filter(g => g.items.length))
const NUMBER_SECS = ['envio', 'fluxo', 'ritmo', 'grupos', 'status', 'busca', 'comportamento', 'webhook', 'websocket']
const SAVED_MSG = 'Salvo'
const FLOW_JSON = 'https://github.com/dhqdev/afiliado/blob/main/integrations/n8n/afiliado-em-uso.json'

async function renderAutomation(prev) {
  await refreshInstances()
  const inst = currentNum()
  const [cfg, auto] = await Promise.all([api('/afiliados/config'), inst ? api(`/afiliados/automacoes/${enc(inst.name)}`) : null])
  afState.cfg = cfg
  afState.auto = auto
  const ws = workspace({
    view: 'automation',
    title: 'Automação',
    desc: 'Tudo do número escolhido no topo: cada número posta no grupo dele, no ritmo dele. Salva sozinho.',
    extra: '<span id="sync-chip"></span>',
    base: '#/automacao',
    sections: autoSections(),
    sec: route.sec,
    prev
  })
  paintSyncChip()
  if (!ws) return
  if (ws.key === 'fluxo') return location.replace('#/fluxo')
  if (NUMBER_SECS.includes(ws.key) && !inst) return noNumber(ws.pane)
  if (!isAdmin() && SO_DONO.includes(ws.key)) return location.replace('#/automacao/envio')
  await (AUTO_RENDER[ws.key] || AUTO_RENDER.envio)(inst, ws.pane, cfg)
}

const syncChip = s => (s.ligado
  ? `<a class="sync-chip ok" href="#/automacao/n8n" title="O fluxo do n8n está chamando o painel"><i></i>n8n sincronizado · ${relTime(s.sonda)}</a>`
  : `<a class="sync-chip bad" href="#/automacao/n8n" title="O fluxo do n8n não chamou o painel nos últimos 5 minutos"><i></i>${s.sonda ? `n8n parado desde ${relTime(s.sonda)}` : 'n8n ainda não chamou o painel'}</a>`)

async function paintSyncChip() {
  if (!isAdmin()) return
  try {
    afState.sync = await api('/afiliados/sync')
  } catch {
    return
  }
  const el = $('#sync-chip')
  // só faz sentido mostrar a sincronia quando algum número roda pelo n8n
  if (el) el.innerHTML = afState.sync.usado ? syncChip(afState.sync) : ''
}

/** Valores dos campos que mudaram (caixas com o mesmo nome viram lista). */
function formValues(form, names) {
  const body = {}
  for (const n of names) {
    const el = form.elements[n]
    if (!el || n.startsWith('_')) continue
    if (el instanceof RadioNodeList) {
      const list = [...el]
      body[n] = list[0]?.type === 'checkbox' ? list.filter(x => x.checked).map(x => x.value) : el.value
    } else if (el.type === 'checkbox') body[n] = el.dataset.multi !== undefined ? (el.checked ? [el.value] : []) : el.checked
    else body[n] = el.value
  }
  return body
}

/** Salva o que vale para todos os números (contas, alertas, n8n). */
async function saveCfg(form, names, extra = {}) {
  const body = { ...formValues(form, names), ...extra }
  if ('shopeeAppSecret' in body && !body.shopeeAppSecret) delete body.shopeeAppSecret
  if (!Object.keys(body).length) return afState.cfg
  afState.cfg = await api('/afiliados/config', { method: 'PUT', body })
  return afState.cfg
}

/** Salva o que é só do número (grupo, ritmo, status...). */
async function saveAuto(name, body) {
  afState.auto = await api(`/afiliados/automacoes/${enc(name)}`, { method: 'PUT', body })
  refreshAutos().then(paintNumPicker)
  return afState.auto
}

/** Lista os grupos de um número num <select>, sem os acompanhados (o destino nunca é capturado de volta). */
async function fillGroups(sel, name, cur) {
  sel.innerHTML = '<option value="">Carregando grupos…</option>'
  try {
    const groups = await api(`/instances/${enc(name)}/groups`)
    const list = groups.filter(g => g.canSend !== false && !g.watched)
    sel.innerHTML = `<option value="">Escolha…</option>${list.map(g => `<option value="${esc(g.id)}" ${g.id === cur ? 'selected' : ''}>${esc(g.subject || g.id)}${g.isAdmin ? ' · admin' : ''} · ${fmtNum(g.size)} membros</option>`).join('')}
      ${cur && !list.some(g => g.id === cur) ? `<option value="${esc(cur)}" selected>${esc(cur)}</option>` : ''}`
  } catch {
    sel.innerHTML = `<option value="${esc(cur)}">${esc(cur || 'Conecte o número para listar os grupos')}</option>`
  }
}

/** Seção de um número que ainda não posta: o atalho para ligar. */
const notPosting = (inst, what) => `<div class="card"><p class="muted">O <b>${esc(inst.name)}</b> ainda não posta ofertas, então ${what}. <a href="#/automacao/envio">Ligar em Envio</a>.</p></div>`

// Envio: este número posta? em qual grupo? quem roda o fluxo dele e de quais números ele lê
function secEnvio(inst, pane) {
  const a = afState.auto
  const c = a.config
  const posts = a.existe
  const others = instances.filter(i => i.name !== inst.name)
  const leitores = c.leitores?.length ? c.leitores : [inst.name]
  pane.innerHTML = `${paneHead('Envio', `O que o <b>${esc(inst.name)}</b> faz com as ofertas.`, saveBadge)}
    <form id="au-form" class="stack">
      <div class="card">
        ${toggleRow('_posta', 'Este número posta ofertas', 'Posta no grupo dele, no ritmo dele e com o fluxo dele. Vários números podem postar ao mesmo tempo, cada um no seu grupo.', posts)}
        ${a.alimenta?.length ? `<p class="note">Os grupos deste número alimentam o <b>${a.alimenta.map(esc).join(', ')}</b>.</p>` : ''}
      </div>
      <div class="stack" id="au-posta" ${posts ? '' : 'hidden'}>
        <div class="card">
          <div class="card-title">${icon('send')}<b>Para onde</b></div>
          <label class="field"><span>Grupo de destino</span>
            <select name="grupoDestino" id="au-group"><option value="${esc(c.grupoDestino)}">${esc(c.grupoDestino || 'Escolha…')}</option></select>
            ${hint('Onde as ofertas deste número são postadas. Ele precisa estar no grupo (e ser admin, se só admins postam). Cada número tem o seu grupo.')}</label>
          <label class="field"><span>Como posta</span><select name="postFormato">
            ${[['cartao', 'Cartão do link, igual aos grupos grandes'], ['original', 'Foto com a legenda como veio']].map(([v, l]) => `<option value="${v}" ${(c.postFormato || 'cartao') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
            ${hint('Cartão: foto grande do produto com nome e preço, e embaixo 🛒 nome, ❌ ~De~, 💸 *Por* e 👉🔗 link.')}</label>
          ${toggleRow('envioPausado', 'Pausar o envio deste número', 'A captura continua; nada é postado até você retomar.', c.envioPausado)}
          ${toggleRow('ativo', 'Capturar ofertas para este número', 'Desligado, nada novo entra na fila dele.', c.ativo)}
        </div>
        <div class="card">
          <div class="card-title">${icon('users')}<b>De onde vêm as ofertas</b></div>
          <div class="field"><span>Ler os grupos acompanhados de</span>
            <div class="fx-chips">${[inst, ...others].map(i => `<label class="fx-chip"><input type="checkbox" name="leitores" value="${esc(i.name)}" ${leitores.includes(i.name) ? 'checked' : ''}><span>${esc(i.name)}${i.name === inst.name ? ' (este)' : ''} · ${fmtNum(i.watchedGroups)} grupos</span></label>`).join('')}</div>
            ${hint('Dá para usar outro número só como leitor (ele lê os grupos e este posta), o que protege o número que posta.')}</div>
        </div>
        <div class="card" ${isAdmin() ? '' : 'hidden'}>
          <div class="card-title">${icon('nodes')}<b>Quem roda</b></div>
          <div class="pace-pick" id="au-motor">
            <label class="pace ${a.motor === 'interno' ? 'on' : ''}"><input type="radio" name="_motor" value="interno" ${a.motor === 'interno' ? 'checked' : ''}><b>Este painel</b><small>O fluxo do painel troca os links e posta. Sem n8n.</small></label>
            <label class="pace ${a.motor === 'n8n' ? 'on' : ''}"><input type="radio" name="_motor" value="n8n" ${a.motor === 'n8n' ? 'checked' : ''}><b>n8n</b><small>Como era antes: o fluxo do n8n converte e chama o painel.</small></label>
          </div>
          <a class="small-link" href="#/fluxo">${icon('nodes')}Abrir o fluxo deste número ${icon('chevron')}</a>
        </div>
      </div>
    </form>`
  const form = $('#au-form')
  if (posts) fillGroups($('#au-group'), inst.name, c.grupoDestino)
  autoSave(form, async names => {
    if (names.includes('_posta')) {
      const on = form._posta.checked
      if (!on && !confirm(`O ${inst.name} para de postar e o fluxo dele é apagado. As ofertas já capturadas continuam em Ofertas. Continuar?`)) {
        form._posta.checked = true
        return
      }
      if (on) {
        await saveAuto(inst.name, { motor: 'interno' })
        fillGroups($('#au-group'), inst.name, '')
      } else {
        await api(`/afiliados/automacoes/${enc(inst.name)}`, { method: 'DELETE' })
        afState.auto = await api(`/afiliados/automacoes/${enc(inst.name)}`)
        refreshAutos().then(paintNumPicker)
      }
      $('#au-posta').hidden = !on
      return
    }
    if (names.includes('_motor')) {
      const motor = form._motor.value
      $$('#au-motor .pace').forEach(p => p.classList.toggle('on', p.querySelector('input').checked))
      await saveAuto(inst.name, { motor })
    }
    const body = formValues(form, names.filter(n => n !== '_motor'))
    if (Object.keys(body).length) await saveAuto(inst.name, { config: body })
  }, SAVED_MSG)
}

// cores do fundo do status com link (as mesmas de src/afiliados/status-link.js)
const STATUS_CORES_UI = [['auto', 'Uma cor diferente a cada post'], ['#128c7e', 'Verde WhatsApp'], ['#6510e0', 'Roxo'], ['#1f5fbf', 'Azul'], ['#d9480f', 'Laranja'], ['#c2185b', 'Rosa'], ['#212121', 'Preto']]

// Status do WhatsApp: o automático (ofertas no status do número) e o feito na mão
async function secStatus(inst, pane) {
  const a = afState.auto
  const c = a.config
  pane.innerHTML = `${paneHead('Status do WhatsApp', `Ofertas no status e status feitos na mão no <b>${esc(inst.name)}</b>.`, saveBadge)}
    ${a.existe ? `<form class="card" id="au-form">
      <div class="card-title">${aficon('story')}<b>Status automático das ofertas</b></div>
      ${toggleRow('statusAtivo', 'Postar ofertas no status', 'Repete no status algumas ofertas que já saíram no grupo, espalhadas no horário de funcionamento.', c.statusAtivo)}
      <div class="grid-2">
        <label class="field"><span>Status por dia</span><input name="statusPorDia" type="number" min="1" max="30" inputmode="numeric" value="${esc(c.statusPorDia)}">
          ${hint('Sugestão: 10. Só entram ofertas com foto, uma vez cada.')}</label>
        <div class="field"><span>Hoje</span><p class="muted" id="au-status">…</p></div>
      </div>
      <label class="field"><span>Onde sai</span><select name="statusOnde">
        ${[['grupo', 'No status do grupo de destino'], ['numero', 'No status do número (para os contatos)']].map(([v, l]) => `<option value="${v}" ${(c.statusOnde || 'grupo') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
        ${hint('No grupo, aparece para quem está nele, com "Adicionado por" o seu número, igual aos grupos grandes de ofertas.')}</label>
      <div class="grid-2">
        <label class="field"><span>Como sai</span><select name="statusFormato">
          ${[['link', 'Texto com o cartão do link'], ['foto', 'Foto com a legenda']].map(([v, l]) => `<option value="${v}" ${(c.statusFormato || 'link') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
          ${hint('Com o cartão, quem vê o status toca na foto ou no link e vai direto para a loja.')}</label>
        <label class="field" id="au-cor" ${c.statusFormato === 'foto' ? 'hidden' : ''}><span>Cor do fundo</span><select name="statusCor">
          ${STATUS_CORES_UI.map(([v, l]) => `<option value="${v}" ${(c.statusCor || 'auto') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
      </div>
    </form>` : notPosting(inst, 'não tem status automático')}
    <div id="st-manual" class="stack"></div>`
  if (a.existe) {
    autoSave($('#au-form'), names => saveAuto(inst.name, { config: formValues($('#au-form'), names) }), SAVED_MSG)
    $('#au-form [name=statusFormato]').addEventListener('change', e => { $('#au-cor').hidden = e.target.value === 'foto' })
    api(`/afiliados/status?numero=${enc(inst.name)}`).then(st => {
      const el = $('#au-status')
      if (!el) return
      const quando = st.proximoEm && new Date(st.proximoEm).toDateString() !== new Date().toDateString() ? 'amanhã ' : ''
      const prox = st.proximoEm && st.motivo !== 'desligado' ? ` · próximo ${new Date(st.proximoEm) <= new Date() ? 'em instantes' : `${quando}às ${clock(st.proximoEm)}`}` : ''
      el.textContent = st.ativo ? `${st.feitosHoje} de ${st.porDia} postados${prox}` : 'Desligado'
    }).catch(() => {})
  }
  await tabStatus(inst, $('#st-manual'))
}

// Ritmo e horário do número: quantos posts, de quanto em quanto tempo e em que janela do dia
function secRitmo(inst, pane) {
  const a = afState.auto
  const c = a.config
  if (!a.existe) {
    pane.innerHTML = `${paneHead('Ritmo e horário', '')}${notPosting(inst, 'não tem ritmo')}`
    return
  }
  const num = (k, label, help) => `<label class="field"><span>${label}</span><input name="${k}" type="number" min="1" inputmode="numeric" value="${esc(c[k])}">${help ? hint(help) : ''}</label>`
  pane.innerHTML = `${paneHead('Ritmo e horário', `Só do <b>${esc(inst.name)}</b>. Ritmo de pessoa: intervalos sorteados, mais curtos no almoço e à noite, com pulos aleatórios.`, saveBadge)}
    <form id="au-form" class="stack">
      <div class="card">
        <div class="card-title">${icon('clock')}<b>Ritmo da postagem</b></div>
        <div class="pace-pick" id="au-ritmo">${Object.entries(RITMO_TXT).map(([k, [l, d]]) => `<label class="pace ${c.ritmo === k ? 'on' : ''}"><input type="radio" name="ritmo" value="${k}" ${c.ritmo === k ? 'checked' : ''}><b>${l}</b><small>${d}</small></label>`).join('')}</div>
        <div class="grid-2" id="au-custom" ${c.ritmo === 'personalizado' ? '' : 'hidden'}>
          ${num('postsPorDia', 'Máximo de posts por dia')}
          ${num('intervaloMin', 'Intervalo mínimo (min)')}
          ${num('intervaloMax', 'Intervalo máximo (min)')}
          ${num('picoMin', 'Mínimo nos picos (min)', 'Picos: 11:30 às 14:00 e 20:00 às 21:30.')}
          ${num('picoMax', 'Máximo nos picos (min)')}
        </div>
      </div>
      <div class="card">
        <div class="card-title">${icon('clock')}<b>Horário</b></div>
        <div class="grid-2">
          <label class="field"><span>Começa às</span><input name="horaInicio" type="time" value="${esc(c.horaInicio)}"></label>
          <label class="field"><span>Termina às</span><input name="horaFim" type="time" value="${esc(c.horaFim)}"></label>
        </div>
        ${num('idadeMaximaHoras', 'Idade máxima da oferta (horas)', 'Ofertas mais velhas não são postadas (costumam ter acabado).')}
        <p class="note" id="au-next"></p>
      </div>
    </form>`
  const form = $('#au-form')
  $('#au-ritmo').addEventListener('change', e => {
    $$('#au-ritmo .pace').forEach(p => p.classList.toggle('on', p.querySelector('input').checked))
    $('#au-custom').hidden = e.target.value !== 'personalizado'
  })
  const next = () => api(`/afiliados/ritmo?numero=${enc(inst.name)}`).then(r => {
    const el = $('#au-next')
    if (el) el.innerHTML = `Hoje: <b>${fmtNum(r.enviadosHoje)}</b> de ${fmtNum(r.postsPorDia)} posts. ${r.proximoEm ? `Próximo ${relTime(r.proximoEm, { future: true })} (${clock(r.proximoEm)}).` : esc(r.motivo || '')}`
  }).catch(() => {})
  next()
  autoSave(form, async names => {
    await saveAuto(inst.name, { config: formValues(form, names) })
    next()
  }, SAVED_MSG)
}

// Captura e alertas: as chaves gerais
function secGeral(inst, pane, cfg) {
  pane.innerHTML = `${paneHead('Captura e alertas', 'Vale para todos os números.', saveBadge)}
    <form id="au-form" class="card">
      ${toggleRow('ativo', 'Capturar ofertas', 'Liga a leitura dos grupos acompanhados de todos os números. Desligado, nada novo entra em fila nenhuma.', cfg.ativo)}
      <label class="field"><span>Número para alertas <span class="opt">(opcional)</span></span><input name="numeroAlerta" value="${esc(cfg.numeroAlerta)}" placeholder="5519999999999" inputmode="tel">
        ${hint('Às 23:30 o fluxo de cada número confere tudo e só manda mensagem para cá se algo estiver errado.')}</label>
    </form>`
  autoSave($('#au-form'), names => saveCfg($('#au-form'), names), SAVED_MSG)
}

// Contas de afiliado: uma caixa por loja com o que ela precisa
function secContas(inst, pane, cfg) {
  const ck = cfg.cookies
  const cookieRow = loja => {
    const c = ck[loja]
    const st = !c.definido ? '<span class="badge b-muted">Não colado</span>'
      : c.vencido ? '<span class="badge b-bad">Vencido</span>'
        : c.diasRestantes !== null && c.diasRestantes !== undefined ? `<span class="badge ${c.diasRestantes <= 5 ? 'b-warn' : 'b-ok'}">Vence em ${c.diasRestantes} dias</span>`
          : '<span class="badge b-ok">Salvo</span>'
    return `<div class="list-row"><span class="grow"><b>Cookie</b><small class="muted">${c.definido ? `Colado ${relTime(c.salvoEm)}` : 'Usado para gerar o seu link'}</small></span>${st}
      <button type="button" class="ghost small" data-cookie="${loja}">${c.definido ? 'Trocar' : 'Colar'}</button></div>`
  }
  const ready = ok => (ok ? '<span class="badge b-ok">Pronta</span>' : '<span class="badge b-warn">Falta configurar</span>')
  const shpOk = cfg.shopeeAppId && cfg.shopeeAppSecretDefinido
  const amzOk = cfg.tagAmazon && ck.amazon.definido && !ck.amazon.vencido
  const mlOk = cfg.tagMercadoLivre && ck.mercadolivre.definido && !ck.mercadolivre.vencido
  pane.innerHTML = `${paneHead('Contas de afiliado', 'O que cada loja precisa para o n8n trocar o link da oferta pelo seu.', saveBadge)}
    <form id="au-form" class="stack">
      <div class="card acct">
        <div class="card-head"><div class="card-title">${storeBadge('shopee')}</div>${ready(shpOk)}</div>
        ${hint('Pela API de afiliados da Shopee: o link sai pronto, sem cookie. App ID e segredo ficam em affiliate.shopee.com.br › Open API.')}
        <div class="grid-2">
          <label class="field"><span>App ID</span><input name="shopeeAppId" value="${esc(cfg.shopeeAppId)}" autocomplete="off" inputmode="numeric"></label>
          <label class="field"><span>Segredo</span><input name="shopeeAppSecret" type="password" data-lazy autocomplete="new-password" placeholder="${cfg.shopeeAppSecretDefinido ? '•••••••• salvo (vazio = manter)' : 'segredo da API de afiliados'}"></label>
        </div>
      </div>
      <div class="card acct">
        <div class="card-head"><div class="card-title">${storeBadge('amazon')}</div>${ready(amzOk)}</div>
        ${hint('A tag de associado e o cookie de quem está logado em amazon.com.br (precisa ter <code>session-token</code>, <code>at-acbbr</code>, <code>ubid-acbbr</code> e <code>session-id</code>).')}
        <label class="field"><span>Tag de associado</span><input name="tagAmazon" value="${esc(cfg.tagAmazon)}" placeholder="seunome-20" autocomplete="off"></label>
        <div class="list">${cookieRow('amazon')}</div>
        <details class="adv"><summary><b>Avançado</b></summary>
          <label class="field"><span>Marketplace da Amazon</span><input name="marketplaceIdAmazon" value="${esc(cfg.marketplaceIdAmazon)}">${hint('526970 é o Brasil. Só mude se usar outra Amazon.')}</label>
        </details>
      </div>
      <div class="card acct">
        <div class="card-head"><div class="card-title">${storeBadge('mercadolivre')}</div>${ready(mlOk)}</div>
        ${hint('A etiqueta de afiliado e o cookie do painel de afiliados (precisa ter <code>nsa_rotok</code> e <code>ssid</code>). Ele vence a cada ~30 dias; o painel avisa antes.')}
        <label class="field"><span>Etiqueta (tag)</span><input name="tagMercadoLivre" value="${esc(cfg.tagMercadoLivre)}" placeholder="suaetiqueta" autocomplete="off"></label>
        <div class="list">${cookieRow('mercadolivre')}</div>
      </div>
      ${hint('Como pegar o cookie: no computador, entre logado na loja, abra o DevTools › Rede, clique em qualquer requisição e copie o cabeçalho <code>Cookie</code> inteiro.')}
    </form>`
  const form = $('#au-form')
  autoSave(form, async names => {
    await saveCfg(form, names)
    if (names.includes('shopeeAppSecret') && form.shopeeAppSecret.value) {
      form.shopeeAppSecret.value = ''
      form.shopeeAppSecret.placeholder = '•••••••• salvo (vazio = manter)'
    }
  }, SAVED_MSG)
  form.addEventListener('click', e => {
    const b = e.target.closest('button[data-cookie]')
    if (!b) return
    flushSaves()
    openCookie(b.dataset.cookie, async () => {
      afState.cfg = await api('/afiliados/config')
      if (route.view === 'automation' && route.sec === 'contas') secContas(inst, pane, afState.cfg)
    })
  })
}

function openCookie(loja, done) {
  const label = loja === 'amazon' ? 'Amazon' : 'Mercado Livre'
  openModal(`Cookie · ${label}`, `
    <form id="ck-form">
      ${hint(loja === 'amazon'
        ? 'Logado em amazon.com.br com a conta de associado. Precisa ter <code>session-token</code>, <code>at-acbbr</code>, <code>ubid-acbbr</code> e <code>session-id</code>.'
        : 'Logado no painel de afiliados do Mercado Livre. Precisa ter <code>nsa_rotok</code> e <code>ssid</code>; a validade é lida do próprio cookie.')}
      <textarea name="cookie" rows="6" placeholder="cole o cookie inteiro aqui" required></textarea>
      <div id="ck-result"></div>
      <div class="row-end"><button type="submit">Conferir e salvar</button></div>
    </form>`)
  onSubmit($('#ck-form'), async e => {
    try {
      const r = await api('/afiliados/cookies', { method: 'POST', body: { loja, cookie: new FormData(e.target).get('cookie') } })
      toast(r.mensagem)
      closeModal()
      done?.()
    } catch (err) {
      $('#ck-result').innerHTML = `<div class="result bad">✕ ${esc(err.message)}</div>`
    }
  })
}

/** As 4 conversas entre o painel e o n8n, com a última vez de cada uma. */
function syncRows(s) {
  const fresh = (iso, min) => iso && Date.now() - new Date(iso).getTime() < min * 60_000
  const row = (ok, title, when, desc) => `<div class="h-row h-${ok === null ? 'info' : ok ? 'ok' : 'erro'}"><i></i><span><b>${title}</b><small>${when ? relTime(when) : 'ainda não aconteceu'} · ${desc}</small></span></div>`
  return `<div class="health">
    ${row(s.ligado, 'O n8n chamou o painel', s.sonda, 'a cada 2 min ele pergunta se é hora de postar')}
    ${row(s.configuracao ? true : null, 'O n8n leu a configuração', s.configuracao, 'o que você salva aqui vale a partir da próxima leitura')}
    ${row(s.captura ? !s.capturaErro : null, 'Captura enviada ao n8n', s.captura, s.capturaErro ? `falhou: ${esc(s.capturaErro)}` : 'cada link dos grupos acompanhados vai para o fluxo')}
    ${row(s.oferta ? fresh(s.oferta, 24 * 60) : null, 'Oferta que voltou do n8n', s.oferta, 'o link convertido entra na fila de Ofertas')}
  </div>`
}

// Fluxo do n8n: a sincronia, os endereços e o fluxo no GitHub
async function secN8n(inst, pane, cfg) {
  const info = await api('/afiliados/info')
  afState.sync = info.n8n.sync
  const pelo = autos.filter(a => a.motor === 'n8n').map(a => a.numero)
  pane.innerHTML = `${paneHead('Fluxo do n8n', 'Para os números que rodam pelo n8n: o painel manda as capturas, o n8n converte os links e devolve as ofertas, e a cada 2 minutos pergunta se é hora de postar.', saveBadge)}
    <p class="note">${pelo.length ? `Rodam pelo n8n hoje: <b>${pelo.map(esc).join(', ')}</b>. Os outros números usam o fluxo do próprio painel (em <a href="#/fluxo">Fluxo</a>).` : 'Nenhum número roda pelo n8n: todos usam o fluxo do próprio painel. Esta parte fica só como reserva.'}</p>
    <div class="card">
      <div class="card-head"><div class="card-title">${icon('flow')}<b>Sincronia</b></div>${syncChip(info.n8n.sync)}</div>
      <div id="sync-rows">${syncRows(info.n8n.sync)}</div>
      <div class="row-end"><button type="button" class="ghost small" id="sync-refresh">${icon('restart')}Conferir de novo</button></div>
    </div>
    <form class="card" id="au-form">
      <div class="card-title">${icon('link')}<b>Endereços</b></div>
      <div class="kvs">
        <div class="kv"><small>Recebe as capturas</small><code>${esc(info.n8n.captura || 'não definido')}</code></div>
        ${info.n8n.editor ? `<div class="kv"><small>Editor do n8n</small><a href="${esc(info.n8n.editor)}" target="_blank" rel="noopener">${esc(info.n8n.editor)} ${aficon('ext')}</a></div>` : ''}
        <div class="kv"><small>O fluxo como está hoje</small><a href="${FLOW_JSON}" target="_blank" rel="noopener">afiliado-em-uso.json no GitHub ${aficon('ext')}</a></div>
      </div>
      <details class="adv"><summary><b>Usar outro n8n</b></summary>
        <label class="field"><span>URL de captura</span><input name="n8nCapturaUrl" type="url" value="${esc(cfg.n8nCapturaUrl)}" placeholder="https://seu-n8n/webhook/afiliado-captura">${hint('Vazio = o endereço da stack (N8N_URL).')}</label>
      </details>
    </form>`
  autoSave($('#au-form'), names => saveCfg($('#au-form'), names), SAVED_MSG)
  $('#sync-refresh').addEventListener('click', async e => {
    e.currentTarget.disabled = true
    await paintSyncChip()
    if ($('#sync-rows') && afState.sync) $('#sync-rows').innerHTML = syncRows(afState.sync)
    e.currentTarget.disabled = false
  })
}

// Busca própria (opcional): o painel procura ofertas nas lojas para este número, à parte da captura dos grupos
async function secBusca(inst, pane) {
  const a = afState.auto
  if (!a.existe) {
    pane.innerHTML = `${paneHead('Busca própria', '')}${notPosting(inst, 'não tem busca própria')}`
    return
  }
  const b = await api(`/afiliados/busca/${enc(inst.name)}`)
  const c = b.config
  const num = (k, label, help, extra = '') => `<label class="field"><span>${label}</span><input name="${k}" type="number" min="0" inputmode="numeric" value="${esc(c[k])}" ${extra}>${help ? hint(help) : ''}</label>`
  pane.innerHTML = `${paneHead('Busca própria', `Opcional e separada da captura dos grupos. O painel procura ofertas no Mercado Livre, na Shopee e na Amazon, gera o seu link, escreve o texto e coloca na fila do <b>${esc(inst.name)}</b>. Quem posta continua sendo o ritmo do número.`, saveBadge)}
    <form id="bu-form" class="stack">
      <div class="card">
        ${toggleRow('ativo', 'Ligar a busca própria', 'Desligada, nada muda: o número segue só com as ofertas dos grupos.', c.ativo)}
        <p class="note" id="bu-status"></p>
      </div>
      <div class="card">
        <div class="card-title">${icon('search')}<b>O que buscar</b></div>
        <div class="field"><span>Lojas</span>
          <div class="fx-chips">${['mercadolivre', 'shopee', 'amazon'].map(l => `<label class="fx-chip"><input type="checkbox" name="lojas" value="${l}" ${c.lojas.includes(l) ? 'checked' : ''}><span>${STORES[l][0]}</span></label>`).join('')}</div>
          ${hint('Cada loja usa a conta de Contas de afiliado. A Shopee vem pela API oficial; Mercado Livre e Amazon pela página de busca.')}</div>
        <label class="field"><span>Palavras para buscar</span><textarea name="termos" rows="4" placeholder="fone bluetooth&#10;air fryer&#10;whey protein">${esc(c.termos)}</textarea>
          ${hint('Uma busca por linha; cada rodada usa a próxima. Vazio: ofertas do dia no Mercado Livre e mais vendidos na Shopee (a Amazon precisa de palavra).')}</label>
        <label class="field"><span>Ignorar produtos com <span class="opt">(opcional)</span></span><textarea name="bloquear" rows="2" placeholder="usado&#10;recondicionado">${esc(c.bloquear)}</textarea>${hint('Uma palavra por linha.')}</label>
      </div>
      <div class="card">
        <div class="card-title">${aficon('tag')}<b>Filtros</b></div>
        <div class="grid-2">
          ${num('descontoMinimo', 'Desconto mínimo (%)', 'Só entra com pelo menos esse desconto.')}
          ${num('naoRepetirDias', 'Não repetir o produto por (dias)', 'Vale também para o que veio dos grupos.')}
          ${num('precoMinimo', 'Preço mínimo (R$)', '0 = sem mínimo.')}
          ${num('precoMaximo', 'Preço máximo (R$)', '0 = sem máximo.')}
        </div>
      </div>
      <div class="card">
        <div class="card-title">${icon('clock')}<b>Quanto e quando</b></div>
        <div class="grid-2">
          ${num('intervaloMinutos', 'Buscar a cada (minutos)', 'Mínimo 15. Sugestão: 60.')}
          ${num('porRodada', 'Ofertas novas por busca', 'De 1 a 10. Sugestão: 3.')}
          ${num('filaMaxima', 'Parar quando a fila tiver', 'Não busca mais enquanto a fila do número tiver esse tanto esperando.')}
        </div>
        ${toggleRow('soNoHorario', 'Só no horário do número', 'Usa o começo e o fim de Ritmo e horário.', c.soNoHorario)}
      </div>
      <div class="card">
        <div class="card-title">${icon('spark')}<b>Texto da oferta</b></div>
        ${toggleRow('usarIa', 'Escrever com IA', b.ia.chave ? `Usa o modelo <b>${esc(b.ia.modelo)}</b> pelo OpenRouter.` : 'Falta a chave do OpenRouter em <a href="#/automacao/ia">Textos por IA</a>. Sem ela, o texto sai de um modelo fixo.', c.usarIa)}
        <label class="field"><span>Jeito de escrever <span class="opt">(opcional)</span></span><textarea name="instrucoesIa" rows="3" placeholder="Tom animado, chame o leitor de você e termine com uma frase de urgência.">${esc(c.instrucoesIa)}</textarea>
          ${hint('Vai junto para a IA. Ela nunca inventa preço nem coloca link: o seu link entra sempre no fim.')}</label>
      </div>
      <div class="card">
        <div class="card-head"><div class="card-title">${icon('play')}<b>Experimentar</b></div>
          <div class="row-end"><button type="button" class="ghost small" id="bu-test">${icon('eye')}Testar sem gravar</button><button type="button" class="small" id="bu-run">${icon('play')}Buscar agora</button></div></div>
        ${hint('Testar mostra o que a busca acha e monta a primeira oferta, sem pôr na fila. Buscar agora faz uma rodada de verdade.')}
        <div id="bu-out">${b.ultima ? buscaResult(b.ultima) : ''}</div>
      </div>
    </form>`
  const status = v => {
    const el = $('#bu-status')
    if (!el) return
    const ult = v.ultimaEm ? `Última busca ${relTime(v.ultimaEm)}${v.ultima ? `: ${v.ultima.novas.length} oferta(s) nova(s)` : ''}.` : 'Ainda não buscou.'
    el.innerHTML = v.config.ativo ? `${ult} ${v.proximaEm ? `Próxima ${relTime(v.proximaEm, { future: true })}, se estiver no horário e a fila tiver espaço.` : ''}` : ult
  }
  status(b)
  const form = $('#bu-form')
  const body = names => {
    const out = formValues(form, names)
    if (names.includes('lojas')) out.lojas = $$('input[name=lojas]', form).filter(x => x.checked).map(x => x.value)
    return out
  }
  autoSave(form, async names => status(await api(`/afiliados/busca/${enc(inst.name)}`, { method: 'PUT', body: body(names) })), SAVED_MSG)
  const go = async (btn, path, label) => {
    flushSaves()
    btn.disabled = true
    $('#bu-out').innerHTML = `<p class="muted">${label}</p>`
    try {
      const r = await api(`/afiliados/busca/${enc(inst.name)}/${path}`, { method: 'POST', body: {} })
      $('#bu-out').innerHTML = buscaResult(r)
      if (path === 'rodar') status(await api(`/afiliados/busca/${enc(inst.name)}`))
    } catch (err) {
      $('#bu-out').innerHTML = `<div class="result bad">✕ ${esc(err.message)}</div>`
    }
    btn.disabled = false
  }
  $('#bu-test').addEventListener('click', e => go(e.currentTarget, 'testar', 'Procurando nas lojas…'))
  $('#bu-run').addEventListener('click', e => go(e.currentTarget, 'rodar', 'Procurando, gerando os links e escrevendo os textos…'))
}

/** Resultado de uma busca (teste ou de verdade). */
function buscaResult(r) {
  const brl = v => (v ? Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }) : '')
  const head = `<p class="note">${r.teste ? 'Teste' : `Busca ${relTime(r.em)}`}${r.termo ? ` por <b>${esc(r.termo)}</b>` : ' sem palavra (ofertas do dia)'}: ${fmtNum(r.achados)} produtos achados, ${fmtNum(r.aprovados)} passaram nos filtros${r.teste ? '' : `, <b>${fmtNum(r.novas.length)}</b> entraram na fila`}.</p>`
  const novas = (r.novas || []).map(n => `<div class="card bu-offer">
      <div class="card-head"><div class="card-title">${storeBadge(n.loja)}<b>${esc(n.titulo)}</b></div>${n.id ? `<span class="badge b-info">Na fila · #${n.id}</span>` : ''}</div>
      ${n.imagem ? `<img class="bu-img" src="${esc(n.imagem)}" alt="" loading="lazy">` : ''}
      ${n.legenda ? `<div class="wa-preview">${waFormat(n.legenda)}</div>` : ''}
      <small class="muted">${n.desconto ? `${n.desconto}% OFF · ` : ''}texto: ${esc(n.texto || '')}</small>
    </div>`).join('')
  const lista = r.lista?.length ? `<details class="adv"><summary><b>O que passou nos filtros (${r.lista.length})</b></summary><div class="list">${r.lista.map(p => `<div class="list-row"><span class="grow"><b>${esc(p.titulo)}</b><small class="muted">${STORES[p.loja][0]} · ${brl(p.preco)}${p.precoAntigo ? ` (antes ${brl(p.precoAntigo)})` : ''}${p.desconto ? ` · ${p.desconto}% OFF` : ''}</small></span><a class="small-link" href="${esc(p.link)}" target="_blank" rel="noopener noreferrer">${aficon('ext')}</a></div>`).join('')}</div></details>` : ''
  const probs = [...(r.erros || []), ...(r.avisos || [])]
  const erros = probs.length ? `<div class="result bad">${probs.map(e => `<div>${esc(e)}</div>`).join('')}</div>` : ''
  return `${head}${erros}${novas}${lista}`
}

// Textos por IA: a chave do OpenRouter (vale para todos os números)
async function secIa(inst, pane) {
  const ia = await api('/afiliados/ia')
  pane.innerHTML = `${paneHead('Textos por IA', 'A busca própria usa IA para escrever a legenda de cada oferta. A IA vem do OpenRouter: uma conta só, com acesso a vários modelos (GPT, Gemini, Claude, Llama…), paga por uso.', saveBadge)}
    <form id="au-form" class="stack">
      <div class="card">
        <div class="card-head"><div class="card-title">${icon('key')}<b>OpenRouter</b></div>${ia.chave ? '<span class="badge b-ok">Chave salva</span>' : '<span class="badge b-warn">Sem chave</span>'}</div>
        <label class="field"><span>Chave da API</span><input name="openrouterKey" type="password" data-lazy autocomplete="new-password" placeholder="${ia.chave ? '•••••••• salva (vazio = manter)' : 'sk-or-v1-…'}">
          ${hint('Fica guardada no servidor e nunca volta para a tela.')}</label>
        <label class="field"><span>Modelo</span><input name="openrouterModelo" list="ia-modelos" value="${esc(ia.modelo)}" autocomplete="off" autocapitalize="off">
          <datalist id="ia-modelos">${ia.sugeridos.map(m => `<option value="${esc(m)}">`).join('')}</datalist>
          ${hint('O nome do modelo como aparece em openrouter.ai/models. O padrão (openai/gpt-4o-mini) é barato e escreve bem em português.')}</label>
        <label class="field"><span>Jeito de escrever para o teste <span class="opt">(opcional)</span></span><input name="_instrucoes" data-nosave placeholder="Tom animado, com urgência"></label>
        <div class="row-end"><button type="button" class="ghost small" id="ia-test">${icon('spark')}Testar a chave</button></div>
        <div id="ia-out"></div>
      </div>
      <div class="card">
        <div class="card-title">${icon('help')}<b>Como funciona</b></div>
        <ol class="steps">
          <li>Crie uma conta em <a href="https://openrouter.ai" target="_blank" rel="noopener">openrouter.ai</a> e coloque crédito em <b>Credits</b> (US$ 5 já rendem milhares de legendas).</li>
          <li>Em <a href="https://openrouter.ai/keys" target="_blank" rel="noopener">openrouter.ai/keys</a>, crie uma chave (dá para pôr um limite de gasto nela) e cole aqui.</li>
          <li>Em <b>Busca própria</b> de cada número, deixe <b>Escrever com IA</b> ligado e, se quiser, diga o jeito de escrever.</li>
        </ol>
        ${hint('Para cada oferta achada, o painel manda à IA só os fatos do produto (nome, loja, preço, preço antigo, desconto, nota). Ela devolve o texto no formato do WhatsApp; o painel tira qualquer link que ela escreva e põe o seu link de afiliado no fim. Cada legenda custa menos de R$ 0,01 com o modelo padrão. Se a IA falhar ou ficar sem crédito, a oferta sai com um texto fixo (título, de/por e desconto) e não se perde.')}
      </div>
    </form>`
  const form = $('#au-form')
  autoSave(form, async names => {
    const body = formValues(form, names)
    if ('openrouterKey' in body && !body.openrouterKey) delete body.openrouterKey
    if (!Object.keys(body).length) return
    afState.cfg = await api('/afiliados/config', { method: 'PUT', body })
    if (body.openrouterKey) {
      form.openrouterKey.value = ''
      form.openrouterKey.placeholder = '•••••••• salva (vazio = manter)'
    }
  }, SAVED_MSG)
  $('#ia-test').addEventListener('click', async e => {
    flushSaves()
    const btn = e.currentTarget
    btn.disabled = true
    $('#ia-out').innerHTML = '<p class="muted">Escrevendo uma legenda de exemplo…</p>'
    try {
      const r = await api('/afiliados/ia/testar', { method: 'POST', body: { instrucoes: form._instrucoes.value } })
      const gasto = r.conta.gastoUsd !== null ? ` · gasto até hoje: US$ ${Number(r.conta.gastoUsd).toFixed(2)}${r.conta.limiteUsd ? ` de ${r.conta.limiteUsd}` : ''}` : ''
      $('#ia-out').innerHTML = `<div class="result ok">✓ Chave funcionando (${esc(r.modelo)})${esc(gasto)}</div><div class="wa-preview">${waFormat(r.exemplo)}</div>`
    } catch (err) {
      $('#ia-out').innerHTML = `<div class="result bad">✕ ${esc(err.message)}</div>`
    }
    btn.disabled = false
  })
}

const AUTO_RENDER = {
  busca: secBusca,
  ia: secIa,
  envio: secEnvio,
  geral: secGeral,
  grupos: (inst, pane) => tabGroups(inst, pane),
  status: secStatus,
  comportamento: (inst, pane) => tabComportamento(inst, pane),
  ritmo: secRitmo,
  contas: secContas,
  n8n: secN8n,
  webhook: (inst, pane) => tabEvents('webhook', inst, pane),
  websocket: (inst, pane) => tabEvents('websocket', inst, pane)
}

// --- Métricas de um número (aba da página do número) ---

async function tabMetricas(inst, pane) {
  const dias = afState.metricDays || 30
  pane.innerHTML = `${paneHead('Métricas', 'O que este número fez por dia: mensagens, ofertas e movimento nos grupos.',
    `<div class="seg" id="mt-days">${[[7, '7 dias'], [30, '30 dias'], [90, '90 dias']].map(([v, l]) => `<button type="button" data-val="${v}" class="${dias === v ? 'on' : ''}">${l}</button>`).join('')}</div>`)}
    <div id="mt-body"><p class="muted">Carregando…</p></div>`
  $('#mt-days').addEventListener('click', e => {
    const b = e.target.closest('button[data-val]')
    if (!b) return
    afState.metricDays = Number(b.dataset.val)
    tabMetricas(inst, pane)
  })
  let d
  try {
    d = await api(`/afiliados/numeros/${enc(inst.name)}?dias=${dias}`)
  } catch (err) {
    $('#mt-body').innerHTML = `<div class="card"><p class="muted">${esc(err.message)}</p></div>`
    return
  }
  const metric = afState.metric || 'recebidas'
  const LABELS = { recebidas: 'Recebidas', enviadas: 'Enviadas', enviadas_celular: 'Pelo celular', capturas: 'Capturas', postadas: 'Postadas', entradas: 'Entradas', saidas: 'Saídas', quedas: 'Quedas' }
  const tile = k => `<button type="button" class="kpi tile ${k === metric ? 'on' : ''}" data-metric="${k}"><small>${LABELS[k]}</small><b>${fmtNum(d.total[k])}</b>${sparkline(d.serie[k], k === metric ? 'c-a' : 'c-m')}</button>`
  $('#mt-body').innerHTML = `
    <div class="roles-line">${d.papeis.length ? d.papeis.map(p => `<span class="role r-${p}">${ROLES[p]}</span>`).join('') : '<span class="muted">Sem papel na automação</span>'}
      ${d.gruposAcompanhados ? `<span class="muted">${d.gruposAcompanhados} grupo${d.gruposAcompanhados > 1 ? 's' : ''} acompanhado${d.gruposAcompanhados > 1 ? 's' : ''}</span>` : ''}</div>
    <div class="kpis tiles" id="mt-tiles">${Object.keys(LABELS).map(tile).join('')}</div>
    <div class="card">
      <div class="card-title">${aficon('chart')}<b>${LABELS[metric]} por dia</b></div>
      ${barChart(d.dias, [{ name: LABELS[metric], values: d.serie[metric], cls: metric === 'saidas' || metric === 'quedas' ? 'c-bad' : 'c-a' }])}
    </div>
    <div class="cols-2 top">
      <div class="card">
        <div class="card-title">${icon('users')}<b>Movimento nos grupos</b></div>
        ${hint('Quem entrou e saiu dos grupos em que este número está.')}
        ${d.grupos.length ? `<table class="tbl"><thead><tr><th>Grupo</th><th>Entradas</th><th>Saídas</th></tr></thead><tbody>
          ${d.grupos.map(g => `<tr><td>${esc(g.nome || g.grupo)}${g.destino ? ' <span class="role r-postador">Destino</span>' : ''}</td><td class="ok-t">+${fmtNum(g.entradas)}</td><td class="bad-t">−${fmtNum(g.saidas)}</td></tr>`).join('')}
        </tbody></table>` : '<p class="muted">Nenhuma entrada ou saída registrada no período.</p>'}
      </div>
      <div class="card">
        <div class="card-title">${aficon('inbox')}<b>Ofertas recentes</b></div>
        <div class="offers compact">${d.ofertas.length ? d.ofertas.map(offerRow).join('') : '<p class="muted pad">Nenhuma oferta passou por este número.</p>'}</div>
      </div>
    </div>`
  $('#mt-tiles').addEventListener('click', e => {
    const b = e.target.closest('[data-metric]')
    if (!b) return
    afState.metric = b.dataset.metric
    tabMetricas(inst, pane)
  })
  $('#mt-body .offers')?.addEventListener('click', onOfferClick)
}

// --- Fila de cada número: a ordem em que as ofertas vão sair, escolher a próxima, excluir e limpeza ---

const LIMPEZA = [[1, 'Todo dia, à meia-noite'], [2, 'A cada 2 dias'], [3, 'A cada 3 dias'], [7, 'A cada 7 dias'], [15, 'A cada 15 dias'], [30, 'A cada 30 dias']]

async function loadQueues() {
  const st = afState.offers
  const box = $('#of-list')
  $('#of-more').hidden = true
  if (!autos.length) await refreshAutos()
  const nomes = numFilter() ? [numFilter()] : autos.map(a => a.numero)
  if (!nomes.length) {
    box.innerHTML = `<div class="empty">${momo('pensando', 56)}<p><b>Nenhum número posta ainda.</b></p><p class="muted">Cada número que posta tem a sua fila. Crie a automação dele em Automação.</p></div>`
    return
  }
  const filas = await Promise.all(nomes.map(n => api(`/afiliados/fila/${enc(n)}`).catch(err => ({ numero: n, erro: err.message, ofertas: [] }))))
  if (!$('#of-list') || st.status !== 'pronta') return
  const filtra = o => (!st.loja || o.loja === st.loja) && (!st.q || cleanText(o).toLowerCase().includes(st.q.toLowerCase()))
  box.classList.add('queues')
  box.innerHTML = filas.map(f => queueCard(f, f.ofertas.filter(filtra))).join('')
}

function queueCard(f, list) {
  const naFila = f.ofertas.filter(o => !o.velha).length
  const opt = (v, l, cur) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${l}</option>`
  const ehAuto = autos.some(a => a.numero === f.numero)
  return `<div class="qcard" data-num="${esc(f.numero)}">
    <div class="q-head">
      <div class="q-title"><b>Fila do ${esc(f.numero)}</b><small>${f.erro ? esc(f.erro) : `${fmtNum(naFila)} na fila${f.ofertas.length > naFila ? ` · ${fmtNum(f.ofertas.length - naFila)} velhas` : ''}`}</small></div>
      ${ehAuto ? `<div class="q-tools">
        <label class="q-sel"><span>Ordem</span><select data-q="ordemFila">${opt('captura', 'Na ordem em que chegaram', f.ordemFila)}${opt('recentes', 'Mais recentes primeiro', f.ordemFila)}</select></label>
        <label class="q-sel"><span>Zerar as ofertas</span><select data-q="limpezaDias">${LIMPEZA.map(([v, l]) => opt(v, l, f.limpezaDias)).join('')}</select></label>
        ${f.ofertas.length ? `<button type="button" class="ghost small danger" data-qact="esvaziar">${icon('trash')}Esvaziar fila</button>` : ''}
      </div>` : ''}
    </div>
    ${list.length ? list.map((o, i) => queueRow(o, i + 1, f)).join('') : `<p class="muted pad">${f.ofertas.length ? 'Nenhuma oferta da fila com esse filtro.' : 'Fila vazia: as ofertas entram aqui na ordem em que chegam dos grupos.'}</p>`}
  </div>`
}

function queueRow(o, pos, f) {
  const thumb = o.imagemUrl ? `<img src="${esc(o.imagemUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''
  const tag = o.proxima ? '<span class="badge b-ok">Próxima</span>' : o.velha ? `<span class="badge b-muted">Passou de ${f.idadeMaximaHoras}h</span>` : ''
  return `<div class="qrow${o.velha ? ' q-old' : ''}" data-id="${o.id}">
    <span class="q-pos">${o.velha ? '–' : pos}</span>
    <button type="button" class="q-open" data-open="${o.id}">
      <span class="thumb s-${(STORES[o.loja] || [])[1] || ''}">${aficon('tag')}${thumb}</span>
      <span class="o-main"><span class="offer-text">${esc(cleanText(o) || 'Sem legenda')}</span>
        <small class="o-sub">${tag}${storeBadge(o.loja)}<span>${o.origem === 'busca' ? 'busca própria' : o.grupoOrigemNome ? `de ${esc(o.grupoOrigemNome)}` : ''}</span><span>chegou ${clock(o.criadaEm)} · ${esc(relTime(o.criadaEm))}</span></small></span>
    </button>
    <span class="q-acts">
      ${o.proxima
        ? `<button type="button" class="ghost small" data-qact="desfazer" title="Volta para a ordem normal">${aficon('undo')}<span>Desfazer</span></button>`
        : `<button type="button" class="ghost small" data-qact="proxima" title="Esta sai antes de todas">${aficon('next')}<span>Próxima</span></button>`}
      <button type="button" class="ghost small danger icon-only" data-qact="excluir" title="Excluir" aria-label="Excluir">${icon('trash')}</button>
    </span>
  </div>`
}

async function onQueueClick(e) {
  const open = e.target.closest('[data-open]')
  if (open) {
    try {
      openOffer(await api(`/afiliados/ofertas/${open.dataset.open}`))
    } catch (err) {
      toast(err.message)
    }
    return
  }
  const b = e.target.closest('[data-qact]')
  if (!b) return
  const num = b.closest('[data-num]').dataset.num
  const id = b.closest('[data-id]')?.dataset.id
  const act = b.dataset.qact
  if (act === 'esvaziar' && !confirm(`Esvaziar a fila do ${num}? Todas as ofertas que ainda iam sair são apagadas.`)) return
  b.disabled = true
  try {
    if (act === 'excluir') {
      await api(`/afiliados/ofertas/${id}`, { method: 'DELETE' })
      toast('Oferta excluída')
    } else if (act === 'proxima' || act === 'desfazer') {
      await api(`/afiliados/ofertas/${id}/proxima`, { method: 'POST', body: { desfazer: act === 'desfazer' } })
      toast(act === 'proxima' ? 'É a próxima a sair' : 'Voltou para a ordem normal')
    } else if (act === 'esvaziar') {
      const r = await api(`/afiliados/fila/${enc(num)}`, { method: 'DELETE' })
      toast(`${fmtNum(r.apagadas)} ofertas apagadas`)
    }
    await loadQueues()
  } catch (err) {
    toast(err.message)
    b.disabled = false
  }
}

async function onQueueChange(e) {
  const sel = e.target.closest('select[data-q]')
  if (!sel) return
  const num = sel.closest('[data-num]').dataset.num
  const key = sel.dataset.q
  const val = key === 'limpezaDias' ? Number(sel.value) : sel.value
  try {
    await api(`/afiliados/automacoes/${enc(num)}`, { method: 'PUT', body: { config: { [key]: val } } })
    toast(key === 'limpezaDias' ? (val === 1 ? 'A fila zera todo dia, à meia-noite' : `As ofertas ficam ${val} dias`) : 'Ordem da fila salva')
    await loadQueues()
  } catch (err) {
    toast(err.message)
  }
}
