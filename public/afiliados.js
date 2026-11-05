// Telas da plataforma de afiliados: Visão geral, Ofertas, Automação e Métricas de cada número.
// Usa os ajudantes do app.js (api, esc, icon, momo...), carregado logo depois deste arquivo.
/* global $, $$, api, esc, hint, icon, momo, momoBox, toast, fmtNum, openModal, closeModal, copy, href, enc, instances, avatar,
   STATUS, onSubmit, paneHead, toggleRow, apiKey, refreshInstances, route */
/* exported renderOverview, updateOverview, renderOffers, renderAutomation, tabMetricas, AF_ICONS */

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
  ext: 'M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6'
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
const afState = { dias: 7, data: null, loadedAt: 0, offers: { status: '', loja: '', q: '', list: [], end: false } }

const aficon = name => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${AF_ICONS[name]}"/></svg>`
const offerBadge = s => {
  const [label, cls] = OFFER_STATUS[s] || [s, 'muted']
  return `<span class="badge b-${cls}">${esc(label)}</span>`
}
const storeBadge = s => {
  const [label, cls] = STORES[s] || [s, '']
  return `<span class="store s-${cls}">${esc(label)}</span>`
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
  $('#view').innerHTML = `
    <section class="view af">
      <div class="view-head">
        <div><h1>Visão geral</h1><p class="muted" id="ov-date"></p></div>
        <div class="head-actions">
          <div class="seg" id="ov-days">${[[1, 'Hoje'], [7, '7 dias'], [30, '30 dias']].map(([v, l]) => `<button type="button" data-val="${v}" class="${afState.dias === v ? 'on' : ''}">${l}</button>`).join('')}</div>
          <button class="ghost" id="ov-pause"></button>
        </div>
      </div>
      <div id="ov-body"><p class="muted">Carregando…</p></div>
    </section>`
  $('#ov-date').textContent = new Date().toLocaleDateString('pt-BR', { weekday: 'long', day: 'numeric', month: 'long' })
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
      await api('/afiliados/pausa', { method: 'POST', body: { pausado: !paused } })
      toast(paused ? 'Envio retomado' : 'Envio pausado. A captura continua.')
      await loadOverview()
    } catch (err) {
      toast(err.message)
    }
  })
  await loadOverview()
}

async function loadOverview() {
  const [data, ultimas] = await Promise.all([api(`/afiliados/visao?dias=${afState.dias}`), api('/afiliados/ofertas?limit=6')])
  afState.data = data
  afState.loadedAt = Date.now()
  paintOverview(data, ultimas)
}

/** Atualização periódica (chamada pelo tick do app.js): no máximo a cada 15 s. */
function updateOverview() {
  if (Date.now() - afState.loadedAt < 15_000 || !$('#ov-body')) return
  loadOverview().catch(() => {})
}

function overviewMomo(d) {
  const bad = d.saude.filter(s => s.nivel === 'erro')
  if (d.envioPausado) return ['dormindo', 'O envio está <b>pausado</b>. As ofertas continuam sendo capturadas e esperam na fila.']
  if (bad.length) return ['alerta', `${esc(bad[0].titulo)}: ${esc(bad[0].detalhe)}${bad.length > 1 ? ` E mais ${bad.length - 1} ponto${bad.length > 2 ? 's' : ''} em <b>Saúde</b>.` : ''} <a href="#/automacao">Abrir Automação</a>`]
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
    <div class="af-grid">
      <div class="card span-2">
        <div class="card-head"><div class="card-title">${aficon('chart')}<b>Ofertas por dia</b></div><div class="ritmo-line">${ritmoLine(r, d.envioPausado)}</div></div>
        ${barChart(d.serie.map(s => s.dia), [
          { name: 'Capturadas', values: d.serie.map(s => s.capturadas), cls: 'c-b' },
          { name: 'Postadas', values: d.serie.map(s => s.enviadas), cls: 'c-a' }
        ])}
        <p class="hint">${totalCap ? `${pct(totalEnv, totalCap)}% das capturadas foram postadas em ${periodo}. ` : ''}Ritmo <b>${esc(RITMO_TXT[r.modo]?.[0] || r.modo)}</b>, das ${esc(r.horaInicio)} às ${esc(r.horaFim)}.</p>
      </div>
      <div class="card">
        <div class="card-title">${aficon('pulse')}<b>Saúde</b></div>
        <div class="health">${d.saude.map(healthRow).join('')}</div>
      </div>
    </div>
    <div class="section-title"><h2>Números</h2><a href="#/numeros" class="muted small-link">Gerenciar ${icon('chevron')}</a></div>
    <div class="num-grid">${d.numeros.length ? d.numeros.map(numberCard).join('') : `<div class="empty">${momo('pensando', 56)}<p><b>Nenhum número ainda.</b></p><a class="btn" href="#/numeros">Conectar um número</a></div>`}</div>
    <div class="af-grid">
      ${groupCard(d.grupo)}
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
    <div class="card">
      <div class="card-head"><div class="card-title">${aficon('inbox')}<b>Últimas ofertas</b></div><a href="#/ofertas" class="muted small-link">Ver todas ${icon('chevron')}</a></div>
      <div class="offers compact">${ultimas.length ? ultimas.map(offerRow).join('') : '<p class="muted pad">Assim que um grupo acompanhado mandar uma oferta, ela aparece aqui.</p>'}</div>
    </div>`
  $('#ov-body .offers').addEventListener('click', onOfferClick)
}

function healthRow(h) {
  let det = h.detalhe
  if (h.chave === 'captura' && h.ok) det = `capturada ${relTime(det)}`
  const fix = !h.ok && ['postador', 'destino', 'cookie-ml', 'cookie-amazon', 'shopee', 'tags', 'n8n'].includes(h.chave) ? ' <a href="#/automacao">ajustar</a>' : ''
  const fixNum = !h.ok && h.chave === 'leitores' ? ' <a href="#/numeros">abrir números</a>' : ''
  return `<div class="h-row h-${h.nivel}"><i></i><span><b>${esc(h.titulo)}</b><small>${esc(det)}${fix}${fixNum}</small></span></div>`
}

function numberCard(n) {
  const roles = n.papeis.map(p => `<span class="role r-${p}">${ROLES[p] || p}</span>`).join('')
  const m = (k, label) => `<div><b>${fmtNum(n.hoje[k])}</b><small>${label}</small></div>`
  const main = n.papeis.includes('postador') ? 'postadas' : n.papeis.includes('leitor') ? 'capturas' : 'recebidas'
  return `<a class="ncard" href="${href(n.name, 'metricas')}">
    <div class="ncard-top">${avatar(n, 'sm')}<span class="who"><b>${esc(n.name)}</b><small>${n.phone ? `+${esc(n.phone)}` : esc(STATUS[n.status]?.label || n.status)}</small></span><span class="roles">${roles}</span></div>
    <div class="ncard-metrics">${m('recebidas', 'recebidas')}${m('enviadas', 'enviadas')}${m('capturas', 'capturas')}${m('postadas', 'postadas')}${m('entradas', 'entradas')}</div>
    <div class="ncard-foot"><small class="muted">${esc(({ postadas: 'Postadas', capturas: 'Capturas', recebidas: 'Recebidas' })[main])} · ${n.dias.length} dias</small>${sparkline(n.serie[main])}</div>
  </a>`
}

function groupCard(g) {
  if (!g) {
    return `<div class="card"><div class="card-title">${icon('users')}<b>Seu grupo</b></div>
      <p class="muted">Escolha o grupo de destino em <a href="#/automacao">Automação</a> para acompanhar entradas e saídas.</p></div>`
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

function offerRow(o) {
  const thumb = o.imagemUrl ? `<img src="${esc(o.imagemUrl)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''
  const text = String(o.legenda || o.erro || '').replace(/https?:\/\/\S+/g, '').replace(/(^|\s)[*_~]+|[*_~]+(?=\s|$)/g, '$1').replace(/\s+/g, ' ').trim()
  const when = o.enviadaEm ? `postada ${relTime(o.enviadaEm)}` : relTime(o.criadaEm)
  return `<button type="button" class="offer" data-id="${o.id}">
    <span class="thumb s-${(STORES[o.loja] || [])[1] || ''}">${aficon('tag')}${thumb}</span>
    <span class="offer-main"><span class="offer-text">${esc(text || 'Sem legenda')}</span>
      <small>${storeBadge(o.loja)}${o.grupoOrigemNome ? `<span>de ${esc(o.grupoOrigemNome)}</span>` : ''}<span>${esc(when)}</span></small></span>
    ${offerBadge(o.status)}
  </button>`
}

async function onOfferClick(e) {
  const b = e.target.closest('.offer[data-id]')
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
      <div class="offer-meta">${storeBadge(o.loja)}${offerBadge(o.status)}<span class="muted">${new Date(o.criadaEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span></div>
      <div class="wa"><div class="bubble">
        <div class="bubble-img" id="of-img">${o.imagemUrl ? `<img src="${esc(o.imagemUrl)}" alt="" referrerpolicy="no-referrer">` : ''}</div>
        <p>${waFormat(o.legenda || '')}</p>
        <small>${o.enviadaEm ? clock(o.enviadaEm) : ''}</small>
      </div></div>
      ${o.erro ? `<div class="warn-box">${icon('alert')}<span>${esc(o.erro)}</span></div>` : ''}
      <div class="kvs">
        ${link('Seu link', o.linkAfiliado)}
        ${link('Link original', o.linkOriginal)}
        ${o.grupoOrigem ? `<div class="kv"><small>Capturada em</small><span>${esc(o.grupoOrigemNome || o.grupoOrigem)}${o.instanciaOrigem ? ` · ${esc(o.instanciaOrigem)}` : ''}</span></div>` : ''}
        ${o.enviadaEm ? `<div class="kv"><small>Postada</small><span>${new Date(o.enviadaEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })} por ${esc(o.instanciaEnvio || '')}</span></div>` : ''}
        ${o.statusEm ? `<div class="kv"><small>Status</small><span>${o.statusErro ? `não saiu: ${esc(o.statusErro)}` : `no status desde ${new Date(o.statusEm).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`}</span></div>` : ''}
      </div>
      <div class="row-end">
        <button class="ghost small" data-act="copy">${icon('copy')}Copiar legenda</button>
        ${o.status !== 'descartada' && o.status !== 'postando' ? `<button class="ghost small danger" data-act="descartar">${aficon('x')}Descartar</button>` : ''}
        ${['erro_envio', 'descartada', 'sem_imagem', 'erro_afiliado'].includes(o.status) ? `<button class="ghost small" data-act="reenfileirar">${aficon('undo')}Voltar para a fila</button>` : ''}
        ${o.status === 'enviada' && (o.imagemMensagemId || o.imagemUrl) ? `<button class="ghost small" data-act="status">${aficon('story')}Postar no status</button>` : ''}
        ${canPost ? `<button class="small" data-act="postar">${icon('send')}Postar agora</button>` : ''}
      </div>
    </div>`)
  mediaBlobUrl(o).then(url => {
    if (url && $('#of-img')) $('#of-img').innerHTML = `<img src="${url}" alt="">`
  })
  $('#modal-body .row-end').addEventListener('click', async e => {
    const b = e.target.closest('button[data-act]')
    if (!b) return
    const act = b.dataset.act
    if (act === 'copy') return copy(o.legenda || '', 'Legenda copiada')
    if (act === 'postar' && !confirm('Postar esta oferta agora no grupo de destino, fora do ritmo?')) return
    if (act === 'status' && !confirm('Postar esta oferta agora no status do número que posta?')) return
    b.disabled = true
    try {
      if (act === 'status') {
        b.textContent = 'Postando…'
        const r = await api(`/afiliados/ofertas/${o.id}/status`, { method: 'POST' }).catch(err => ({ ok: false, erro: err.message }))
        toast(r.ok ? `No status para ${r.recipients} contatos` : `Não deu: ${r.erro}`)
        openOffer(await api(`/afiliados/ofertas/${o.id}`))
      } else if (act === 'postar') {
        b.textContent = 'Postando…'
        const r = await api(`/afiliados/ofertas/${o.id}/postar`, { method: 'POST', body: { manual: true } })
        toast(r.ok ? `Postada (${r.via})` : `Não deu: ${r.erro}`)
        openOffer(r.oferta)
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
  ['pronta', 'Na fila'],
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
      <div class="view-head"><div><h1>Ofertas</h1><p class="muted">Tudo o que foi capturado nos grupos acompanhados, com o seu link.</p></div></div>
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
  $('#of-list').addEventListener('click', onOfferClick)
  $('#of-more').addEventListener('click', () => loadOffers(false))
  await loadOffers(true)
}

async function loadOffers(reset) {
  const st = afState.offers
  const params = new URLSearchParams({ limit: 40 })
  if (st.status) params.set('status', st.status)
  if (st.loja) params.set('loja', st.loja)
  if (st.q) params.set('q', st.q)
  if (!reset && st.list.length) params.set('antes', st.list[st.list.length - 1].id)
  const page = await api(`/afiliados/ofertas?${params}`)
  st.list = reset ? page : st.list.concat(page)
  st.end = page.length < 40
  const box = $('#of-list')
  if (!box) return
  box.innerHTML = st.list.length
    ? st.list.map(offerRow).join('')
    : `<div class="empty">${momo('pensando', 56)}<p><b>Nenhuma oferta com esse filtro.</b></p><p class="muted">As ofertas chegam quando um grupo acompanhado manda um link do Mercado Livre, da Shopee ou da Amazon.</p></div>`
  $('#of-more').hidden = st.end
}

function refreshOffersList() {
  if (route.view === 'offers') loadOffers(true).catch(() => {})
  if (route.view === 'overview') { afState.loadedAt = 0; updateOverview() }
}

// --- Automação ---

async function renderAutomation() {
  $('#view').innerHTML = `<section class="view af narrow"><p class="muted">Carregando…</p></section>`
  const [cfg, info] = await Promise.all([api('/afiliados/config'), api('/afiliados/info')])
  await refreshInstances()
  const opts = instances.map(i => `<option value="${esc(i.name)}" ${cfg.instanciaEnvio === i.name ? 'selected' : ''}>${esc(i.name)}${i.phone ? ` · +${esc(i.phone)}` : ''}${i.status !== 'open' ? ' (desconectado)' : ''}</option>`).join('')
  const watched = instances.filter(i => i.watchedGroups > 0)
  const ck = cfg.cookies
  const cookieRow = (loja, label) => {
    const c = ck[loja]
    const st = !c.definido ? '<span class="badge b-muted">Não definido</span>'
      : c.vencido ? '<span class="badge b-bad">Vencido</span>'
        : c.diasRestantes !== null && c.diasRestantes !== undefined ? `<span class="badge ${c.diasRestantes <= 5 ? 'b-warn' : 'b-ok'}">Vence em ${c.diasRestantes} dias</span>`
          : '<span class="badge b-ok">Salvo</span>'
    return `<div class="list-row"><span class="grow"><b>${label}</b><small class="muted">${c.definido ? `Salvo ${relTime(c.salvoEm)}` : 'Usado para gerar o seu link'}</small></span>${st}
      <button type="button" class="ghost small" data-cookie="${loja}">${c.definido ? 'Trocar' : 'Colar cookie'}</button></div>`
  }
  const num = (k, label, help) => `<label class="field"><span>${label}</span><input name="${k}" type="number" min="1" inputmode="numeric" value="${esc(cfg[k])}">${help ? hint(help) : ''}</label>`

  $('#view').innerHTML = `
    <section class="view af narrow">
      <div class="view-head"><div><h1>Automação</h1><p class="muted">Como as ofertas são capturadas, convertidas e postadas.</p></div></div>
      <form id="auto-form" class="stack">
        <div class="card">
          <div class="card-title">${icon('send')}<b>Envio</b></div>
          ${toggleRow('ativo', 'Capturar ofertas', 'Repassa ao n8n as mensagens com link dos grupos acompanhados. Desligado, nada novo entra na fila.', cfg.ativo)}
          ${toggleRow('envioPausado', 'Pausar envio', 'A captura continua; nada é postado até você retomar.', cfg.envioPausado)}
          <div class="grid-2">
            <label class="field"><span>Número que posta</span><select name="instanciaEnvio" id="au-inst"><option value="">Escolha…</option>${opts}</select>
              ${hint('Precisa estar no grupo de destino (e ser admin, se só admins postam).')}</label>
            <label class="field"><span>Grupo de destino</span><select name="grupoDestino" id="au-group"><option value="${esc(cfg.grupoDestino)}">${esc(cfg.grupoDestino || 'Escolha o número primeiro')}</option></select>
              ${hint('Onde as ofertas são postadas. Nunca é capturado de volta.')}</label>
          </div>
          <label class="field"><span>Número para alertas <span class="opt">(opcional)</span></span><input name="numeroAlerta" value="${esc(cfg.numeroAlerta)}" placeholder="5519999999999" inputmode="tel">
            ${hint('Às 23:30 o fluxo confere tudo e só manda mensagem para este número se algo estiver errado.')}</label>
        </div>

        <div class="card">
          <div class="card-title">${aficon('story')}<b>Status do WhatsApp</b></div>
          ${toggleRow('statusAtivo', 'Postar ofertas no status', 'Repete no status do número que posta algumas ofertas que já saíram no grupo, espalhadas no horário de funcionamento. Vão para todos os contatos do número.', cfg.statusAtivo)}
          <div class="grid-2">
            <label class="field"><span>Status por dia</span><input name="statusPorDia" type="number" min="1" max="30" inputmode="numeric" value="${esc(cfg.statusPorDia)}">
              ${hint('Sugestão: 10. Só entram ofertas com foto, uma vez cada.')}</label>
            <div class="field"><span>Hoje</span><p class="muted" id="au-status">…</p></div>
          </div>
        </div>

        <div class="card">
          <div class="card-title">${icon('clock')}<b>Ritmo de postagem</b></div>
          ${hint('Ritmo de pessoa: intervalos sorteados, mais curtos no almoço e à noite, com pulos aleatórios. Comece no cauteloso.')}
          <div class="pace-pick" id="au-ritmo">${Object.entries(RITMO_TXT).map(([k, [l, d]]) => `<label class="pace ${cfg.ritmo === k ? 'on' : ''}"><input type="radio" name="ritmo" value="${k}" ${cfg.ritmo === k ? 'checked' : ''}><b>${l}</b><small>${d}</small></label>`).join('')}</div>
          <div class="grid-2" id="au-custom" ${cfg.ritmo === 'personalizado' ? '' : 'hidden'}>
            ${num('postsPorDia', 'Máximo de posts por dia')}
            ${num('intervaloMin', 'Intervalo mínimo (min)')}
            ${num('intervaloMax', 'Intervalo máximo (min)')}
            ${num('picoMin', 'Mínimo nos picos (min)', 'Picos: 11:30 às 14:00 e 20:00 às 21:30.')}
            ${num('picoMax', 'Máximo nos picos (min)')}
          </div>
          <div class="grid-2">
            <label class="field"><span>Começa às</span><input name="horaInicio" type="time" value="${esc(cfg.horaInicio)}"></label>
            <label class="field"><span>Termina às</span><input name="horaFim" type="time" value="${esc(cfg.horaFim)}"></label>
            ${num('idadeMaximaHoras', 'Idade máxima da oferta (horas)', 'Ofertas mais velhas não são postadas (costumam ter acabado).')}
          </div>
        </div>

        <div class="card">
          <div class="card-title">${aficon('tag')}<b>Contas de afiliado</b></div>
          <div class="grid-2">
            <label class="field"><span>Tag do Mercado Livre</span><input name="tagMercadoLivre" value="${esc(cfg.tagMercadoLivre)}" placeholder="suaetiqueta" autocomplete="off"></label>
            <label class="field"><span>Tag da Amazon</span><input name="tagAmazon" value="${esc(cfg.tagAmazon)}" placeholder="seunome-20" autocomplete="off"></label>
            <label class="field"><span>Shopee · App ID</span><input name="shopeeAppId" value="${esc(cfg.shopeeAppId)}" autocomplete="off" inputmode="numeric"></label>
            <label class="field"><span>Shopee · Segredo</span><input name="shopeeAppSecret" type="password" autocomplete="new-password" placeholder="${cfg.shopeeAppSecretDefinido ? '•••••••• salvo (vazio = manter)' : 'segredo da API de afiliados'}"></label>
          </div>
          <details class="adv"><summary><b>Avançado</b></summary>
            <label class="field"><span>Marketplace da Amazon</span><input name="marketplaceIdAmazon" value="${esc(cfg.marketplaceIdAmazon)}">${hint('526970 é o Brasil. Só mude se usar outra Amazon.')}</label>
          </details>
        </div>

        <div class="card">
          <div class="card-title">${aficon('cookie')}<b>Cookies das contas</b></div>
          ${hint('No computador, entre logado no painel de afiliados da loja, abra o DevTools › Rede, clique em qualquer requisição e copie o cabeçalho <code>Cookie</code> inteiro. O do Mercado Livre vence a cada ~30 dias; o painel avisa antes.')}
          <div class="list" id="au-cookies">${cookieRow('mercadolivre', 'Mercado Livre')}${cookieRow('amazon', 'Amazon')}</div>
        </div>

        <div class="card">
          <div class="card-title">${icon('flow')}<b>n8n</b></div>
          ${hint('A plataforma repassa sozinha as ofertas para o fluxo do n8n. Não precisa configurar webhook em nenhum número.')}
          <div class="kvs">
            <div class="kv"><small>Recebe as capturas</small><code>${esc(info.n8n.captura || 'não definido')}</code></div>
            ${info.n8n.editor ? `<div class="kv"><small>Editor</small><a href="${esc(info.n8n.editor)}" target="_blank" rel="noopener">${esc(info.n8n.editor)} ${aficon('ext')}</a></div>` : ''}
          </div>
          <details class="adv"><summary><b>Usar outro n8n</b></summary>
            <label class="field"><span>URL de captura</span><input name="n8nCapturaUrl" value="${esc(cfg.n8nCapturaUrl)}" placeholder="https://seu-n8n/webhook/afiliado-captura">${hint('Vazio = o n8n desta stack.')}</label>
          </details>
        </div>

        <div class="card">
          <div class="card-title">${icon('users')}<b>Grupos acompanhados</b></div>
          ${watched.length
            ? `<div class="list">${watched.map(i => `<a class="list-row" href="${href(i.name, 'grupos')}">${avatar(i, 'sm')}<span class="grow"><b>${esc(i.name)}</b><small class="muted">${i.watchedGroups} grupo${i.watchedGroups > 1 ? 's' : ''} acompanhado${i.watchedGroups > 1 ? 's' : ''}</small></span>${icon('chevron')}</a>`).join('')}</div>`
            : '<p class="muted">Nenhum ainda. Abra um número › <b>Grupos</b> e ligue <b>Acompanhar</b> nos grupos de onde quer copiar ofertas.</p>'}
        </div>

        <div class="row-end sticky-actions"><button type="submit">${icon('check')}Salvar</button></div>
      </form>
    </section>`

  const form = $('#auto-form')
  $('#au-ritmo').addEventListener('change', e => {
    $$('#au-ritmo .pace').forEach(p => p.classList.toggle('on', p.querySelector('input').checked))
    $('#au-custom').hidden = e.target.value !== 'personalizado'
  })
  const loadGroups = async name => {
    const sel = $('#au-group')
    if (!name) return
    const cur = sel.value || cfg.grupoDestino
    sel.innerHTML = '<option value="">Carregando grupos…</option>'
    try {
      const groups = await api(`/instances/${enc(name)}/groups`)
      const list = groups.filter(g => g.canSend !== false && !g.watched)
      sel.innerHTML = `<option value="">Escolha…</option>${list.map(g => `<option value="${esc(g.id)}" ${g.id === cur ? 'selected' : ''}>${esc(g.subject || g.id)}${g.isAdmin ? ' · admin' : ''} · ${fmtNum(g.size)} membros</option>`).join('')}
        ${cur && !list.some(g => g.id === cur) ? `<option value="${esc(cur)}" selected>${esc(cur)}</option>` : ''}`
    } catch {
      sel.innerHTML = `<option value="${esc(cur)}">${esc(cur || 'Conecte o número para listar os grupos')}</option>`
      if (cur) sel.value = cur
    }
  }
  api('/afiliados/status').then(st => {
    const el = $('#au-status')
    if (!el) return
    const quando = st.proximoEm && new Date(st.proximoEm).toDateString() !== new Date().toDateString() ? 'amanhã ' : ''
    const prox = st.proximoEm && st.motivo !== 'desligado' ? ` · próximo ${new Date(st.proximoEm) <= new Date() ? 'em instantes' : `${quando}às ${clock(st.proximoEm)}`}` : ''
    el.textContent = st.ativo ? `${st.feitosHoje} de ${st.porDia} postados${prox}` : 'Desligado'
  }).catch(() => {})
  $('#au-inst').addEventListener('change', e => loadGroups(e.target.value))
  if (cfg.instanciaEnvio) loadGroups(cfg.instanciaEnvio)
  $('#au-cookies').addEventListener('click', e => {
    const b = e.target.closest('button[data-cookie]')
    if (b) openCookie(b.dataset.cookie)
  })
  onSubmit(form, async () => {
    const f = new FormData(form)
    const body = Object.fromEntries([...f.entries()].filter(([k]) => !['ativo', 'envioPausado', 'statusAtivo'].includes(k)))
    body.ativo = form.ativo.checked
    body.envioPausado = form.envioPausado.checked
    body.statusAtivo = form.statusAtivo.checked
    await api('/afiliados/config', { method: 'PUT', body })
    toast('Automação salva')
  })
}

function openCookie(loja) {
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
      if (route.view === 'automation') renderAutomation()
    } catch (err) {
      $('#ck-result').innerHTML = `<div class="result bad">✕ ${esc(err.message)}</div>`
    }
  })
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
  $('#mt-body .offers').addEventListener('click', onOfferClick)
}
