// Fluxo próprio de cada número (roda dentro do painel): nós ligados por setas, um gatilho começa,
// cada nó faz uma coisa e passa a oferta adiante. O painel desenha e edita; aqui ficam o catálogo,
// o fluxo pronto (preset), a validação e o motor que roda.
import { logger } from '../logger.js'
import { convertMessage, chaveDoTexto, findLinks, lojasConfiguradas, tiraConvite } from './links.js'
import { decide, decideStatus, localClock, hm } from './ritmo.js'
import { STATUS_CORES, tituloDaLegenda } from './status-link.js'

export const CATEGORIAS = [
  { id: 'gatilho', nome: 'Gatilhos', desc: 'O que faz o fluxo começar' },
  { id: 'oferta', nome: 'Ofertas', desc: 'Links, legenda e fila' },
  { id: 'logica', nome: 'Lógica', desc: 'Filtrar, decidir e esperar' },
  { id: 'whatsapp', nome: 'WhatsApp', desc: 'Postar e avisar' },
  { id: 'outros', nome: 'Outros', desc: 'Relatório e integrações' }
]

const LOJA_OPTS = [{ v: 'mercadolivre', l: 'Mercado Livre' }, { v: 'shopee', l: 'Shopee' }, { v: 'amazon', l: 'Amazon' }]
const TODAS_LOJAS = LOJA_OPTS.map(o => o.v)
const NOME_LOJA = Object.fromEntries(LOJA_OPTS.map(o => [o.v, o.l]))
const PERSONALIZADO = { ritmo: 'personalizado' }

/**
 * Catálogo de nós. params: kind = text | textarea | number | bool | select | multi | time | conexoes | grupo | info.
 * bind: o valor mora na configuração do número (a mesma que a aba Automação edita), não no nó.
 */
export const NODE_TYPES = {
  'gatilho.mensagem': {
    cat: 'gatilho', icon: 'msg', nome: 'Mensagem nos grupos', trigger: true,
    desc: 'Começa quando chega uma mensagem num grupo acompanhado.',
    params: [
      { key: 'leitores', kind: 'conexoes', label: 'Ler os grupos de', bind: true, hint: 'Vazio = este número. Os grupos são os marcados como Acompanhar.' },
      { key: 'soComLink', kind: 'bool', label: 'Só mensagens com link', default: true }
    ]
  },
  'gatilho.ritmo': {
    cat: 'gatilho', icon: 'clock', nome: 'No ritmo do número', trigger: true,
    desc: 'Começa quando é hora de postar a próxima oferta.',
    params: [
      { key: 'ritmo', kind: 'select', label: 'Ritmo', bind: true, options: [{ v: 'cauteloso', l: 'Cauteloso (40 por dia)' }, { v: 'normal', l: 'Normal (60 por dia)' }, { v: 'acelerado', l: 'Acelerado (100 por dia)' }, { v: 'personalizado', l: 'Personalizado' }] },
      { key: 'horaInicio', kind: 'time', label: 'Começa às', bind: true },
      { key: 'horaFim', kind: 'time', label: 'Para às', bind: true },
      { key: 'postsPorDia', kind: 'number', label: 'Posts por dia', bind: true, when: PERSONALIZADO },
      { key: 'intervaloMin', kind: 'number', label: 'Intervalo mínimo (min)', bind: true, when: PERSONALIZADO },
      { key: 'intervaloMax', kind: 'number', label: 'Intervalo máximo (min)', bind: true, when: PERSONALIZADO },
      { key: 'picoMin', kind: 'number', label: 'No pico, mínimo (min)', bind: true, when: PERSONALIZADO },
      { key: 'picoMax', kind: 'number', label: 'No pico, máximo (min)', bind: true, when: PERSONALIZADO }
    ]
  },
  'gatilho.status': {
    cat: 'gatilho', icon: 'status', nome: 'Agenda do status', trigger: true,
    desc: 'Começa algumas vezes por dia, espalhadas no horário do número.',
    params: [
      { key: 'statusAtivo', kind: 'bool', label: 'Ligado', bind: true },
      { key: 'statusPorDia', kind: 'number', label: 'Vezes por dia', bind: true, hint: 'No máximo 30.' }
    ]
  },
  'gatilho.agenda': {
    cat: 'gatilho', icon: 'calendar', nome: 'Todo dia às', trigger: true,
    desc: 'Começa uma vez por dia, no horário escolhido.',
    params: [{ key: 'hora', kind: 'time', label: 'Horário', default: '23:30' }]
  },
  'gatilho.intervalo': {
    cat: 'gatilho', icon: 'repeat', nome: 'A cada X minutos', trigger: true,
    desc: 'Começa de tempos em tempos.',
    params: [
      { key: 'minutos', kind: 'number', label: 'Minutos', default: 60, min: 5 },
      { key: 'soNoHorario', kind: 'bool', label: 'Só no horário do número', default: true }
    ]
  },
  'oferta.converter': {
    cat: 'oferta', icon: 'link', nome: 'Trocar links pelos seus',
    desc: 'Troca os links do Mercado Livre, Shopee e Amazon pelos seus links de afiliado.',
    params: [
      { key: 'lojas', kind: 'multi', label: 'Lojas', options: LOJA_OPTS, default: TODAS_LOJAS },
      { key: 'barrar', kind: 'bool', label: 'Barrar se algum link não virar seu', default: true, hint: 'Link que sobra com o código de quem postou dá a comissão para ele.' },
      { key: 'buscarFoto', kind: 'bool', label: 'Buscar a foto do produto na loja', default: true, hint: 'Com "Foto do post: da loja", busca sempre (a foto que veio na mensagem pode ter marca d\'água de outro grupo); senão, só quando a mensagem não tem foto.' }
    ]
  },
  'oferta.legenda': {
    cat: 'oferta', icon: 'text', nome: 'Ajustar a legenda',
    desc: 'Tira convites de grupo, apaga linhas, troca palavras e acrescenta texto.',
    params: [
      { key: 'tirarConvites', kind: 'bool', label: 'Tirar convites de outros grupos', default: true },
      { key: 'removerLinhas', kind: 'textarea', label: 'Apagar linhas que contêm', default: '', hint: 'Uma por linha.' },
      { key: 'trocar', kind: 'textarea', label: 'Trocar palavras', default: '', hint: 'Uma por linha, no formato: de => para' },
      { key: 'inicio', kind: 'textarea', label: 'Texto no começo', default: '' },
      { key: 'fim', kind: 'textarea', label: 'Texto no fim', default: '' }
    ]
  },
  'oferta.repetida': {
    cat: 'oferta', icon: 'copy', nome: 'Não repetir oferta',
    desc: 'A mesma oferta (mesmo produto ou mesmo texto) entra uma vez só no período.',
    params: [{ key: 'dias', kind: 'number', label: 'Período (dias)', default: 1, min: 1 }]
  },
  'oferta.fila': {
    cat: 'oferta', icon: 'inbox', nome: 'Guardar na fila',
    desc: 'Guarda a oferta pronta para postar no ritmo do número.',
    params: [{ key: 'info', kind: 'info', label: 'Ofertas com erro também entram, marcadas, para o relatório avisar.' }]
  },
  'oferta.proxima': {
    cat: 'oferta', icon: 'next', nome: 'Pegar a próxima da fila',
    desc: 'Separa a próxima oferta pronta deste número.',
    params: [
      { key: 'idadeMaximaHoras', kind: 'number', label: 'Só ofertas de até (horas)', bind: true, hint: 'Oferta velha costuma ter acabado.' },
      { key: 'ordemFila', kind: 'select', label: 'Ordem da fila', bind: true, options: [{ v: 'captura', l: 'Na ordem em que chegaram dos grupos' }, { v: 'recentes', l: 'Mais recentes primeiro' }], hint: 'A que você escolher em Ofertas › Na fila sai antes de todas.' }
    ]
  },
  'logica.filtro': {
    cat: 'logica', icon: 'filter', nome: 'Filtrar',
    desc: 'Só deixa passar o que atende às regras.',
    params: [
      { key: 'lojas', kind: 'multi', label: 'Lojas', options: LOJA_OPTS, default: TODAS_LOJAS },
      { key: 'exigir', kind: 'textarea', label: 'Precisa ter uma destas palavras', default: '', hint: 'Uma por linha. Vazio = qualquer.' },
      { key: 'bloquear', kind: 'textarea', label: 'Não pode ter estas palavras', default: '', hint: 'Uma por linha.' },
      { key: 'soComFoto', kind: 'bool', label: 'Só com foto ou vídeo', default: false }
    ]
  },
  'logica.se': {
    cat: 'logica', icon: 'branch', nome: 'Se',
    desc: 'Divide o caminho em dois: sim e não.',
    saidas: ['sim', 'não'],
    params: [
      { key: 'campo', kind: 'select', label: 'Olhar', default: 'legenda', options: [{ v: 'legenda', l: 'Legenda' }, { v: 'loja', l: 'Loja' }, { v: 'grupo', l: 'Nome do grupo' }, { v: 'temFoto', l: 'Tem foto ou vídeo' }] },
      { key: 'op', kind: 'select', label: 'Condição', default: 'contem', options: [{ v: 'contem', l: 'contém' }, { v: 'naoContem', l: 'não contém' }, { v: 'igual', l: 'é igual a' }, { v: 'diferente', l: 'é diferente de' }] },
      { key: 'valor', kind: 'text', label: 'Valor', default: '', hint: 'Para "Tem foto", use sim ou não.' }
    ]
  },
  'logica.esperar': {
    cat: 'logica', icon: 'hourglass', nome: 'Esperar',
    desc: 'Espera um tempo sorteado antes de seguir (parece gente).',
    params: [
      { key: 'min', kind: 'number', label: 'De (segundos)', default: 60, min: 0 },
      { key: 'max', kind: 'number', label: 'Até (segundos)', default: 120, min: 0, hint: 'No máximo 300.' }
    ]
  },
  'whatsapp.postar': {
    cat: 'whatsapp', icon: 'send', nome: 'Postar no grupo',
    desc: 'Posta a oferta no grupo de destino.',
    params: [
      { key: 'grupoDestino', kind: 'grupo', label: 'Grupo de destino', bind: true },
      { key: 'postFormato', kind: 'select', label: 'Como posta', bind: true, options: [{ v: 'cartao', l: 'Cartão do link, igual aos grupos grandes' }, { v: 'botoes', l: 'Foto com botões Abrir e Copiar (só no WhatsApp Web; fora do padrão, mais risco de bloqueio)' }, { v: 'original', l: 'Foto com a legenda como veio' }] },
      { key: 'fotoOrigem', kind: 'select', label: 'Foto do post', bind: true, options: [{ v: 'original', l: 'A que veio no grupo (igual a reencaminhar)' }, { v: 'loja', l: 'Da loja (Mercado Livre, Shopee, Amazon)' }] },
      { key: 'marcaTexto', kind: 'text', label: 'Sua marca na foto', bind: true, hint: 'Escrita por cima do @ do grupo de onde a oferta veio (ex.: @achadostekvo). Vazio = a foto vai como veio.', when: { fotoOrigem: 'original' } },
      { key: 'canalAtivo', kind: 'bool', label: 'Repetir no canal do WhatsApp', bind: true, hint: 'Só vale se o número tiver um canal ligado em Automação › Envio.' }
    ]
  },
  'whatsapp.status': {
    cat: 'whatsapp', icon: 'status', nome: 'Repetir no status',
    desc: 'Posta a oferta no status do grupo ou do número (a que chegou aqui ou a última enviada).',
    params: [
      { key: 'statusOnde', kind: 'select', label: 'Onde sai', bind: true, options: [{ v: 'grupo', l: 'No status do grupo de destino' }, { v: 'numero', l: 'No status do número' }] },
      { key: 'statusFormato', kind: 'select', label: 'Como sai', bind: true, options: [{ v: 'link', l: 'Texto com o cartão do link (dá para tocar)' }, { v: 'foto', l: 'Foto com a legenda' }] },
      { key: 'statusCor', kind: 'select', label: 'Cor do fundo', bind: true, options: STATUS_CORES, when: { statusFormato: 'link' } }
    ]
  },
  'whatsapp.mensagem': {
    cat: 'whatsapp', icon: 'chat', nome: 'Mandar mensagem',
    desc: 'Manda um texto para um número ou grupo.',
    params: [
      { key: 'para', kind: 'text', label: 'Para', default: '', hint: 'Número com DDD ou id do grupo. Vazio = número de alerta.' },
      { key: 'texto', kind: 'textarea', label: 'Texto', default: '{{relatorio}}', hint: 'Use {{legenda}}, {{link}}, {{loja}}, {{grupo}} ou {{relatorio}}.' }
    ]
  },
  'outros.relatorio': {
    cat: 'outros', icon: 'pulse', nome: 'Checar problemas',
    desc: 'Monta o resumo do dia e o que precisa de atenção.',
    params: [{ key: 'soSeProblema', kind: 'bool', label: 'Só seguir se tiver problema', default: true }]
  },
  'outros.http': {
    cat: 'outros', icon: 'globe', nome: 'Chamar um endereço',
    desc: 'Manda a oferta para outro sistema (webhook).',
    params: [{ key: 'url', kind: 'text', label: 'URL', default: '', hint: 'Recebe um POST com a oferta em JSON.' }]
  }
}

export const saidasDe = type => NODE_TYPES[type]?.saidas || ['saída']

/** Fluxo pronto: captura, links, fila e postagem, em quatro trilhas. */
export function presetFlow() {
  const n = (id, type, x, y, params = {}) => ({ id, type, x, y, params })
  return {
    nodes: [
      n('captura', 'gatilho.mensagem', 0, 0),
      n('converte', 'oferta.converter', 280, 0),
      n('legenda', 'oferta.legenda', 560, 0),
      n('repetida', 'oferta.repetida', 840, 0),
      n('fila', 'oferta.fila', 1120, 0),
      n('ritmo', 'gatilho.ritmo', 0, 200),
      n('proxima', 'oferta.proxima', 280, 200),
      n('espera', 'logica.esperar', 560, 200),
      n('posta', 'whatsapp.postar', 840, 200),
      n('agenda-status', 'gatilho.status', 0, 400),
      n('status', 'whatsapp.status', 280, 400),
      n('noite', 'gatilho.agenda', 0, 600, { hora: '23:30' }),
      n('checa', 'outros.relatorio', 280, 600),
      n('avisa', 'whatsapp.mensagem', 560, 600)
    ].map(node => ({ ...node, params: { ...defaults(node.type), ...node.params } })),
    links: [
      ['captura', 'converte'], ['converte', 'legenda'], ['legenda', 'repetida'], ['repetida', 'fila'],
      ['ritmo', 'proxima'], ['proxima', 'espera'], ['espera', 'posta'],
      ['agenda-status', 'status'],
      ['noite', 'checa'], ['checa', 'avisa']
    ].map(([from, to]) => ({ from, out: 0, to }))
  }
}

function defaults(type) {
  const out = {}
  for (const p of NODE_TYPES[type]?.params || []) if (!p.bind && p.kind !== 'info' && p.default !== undefined) out[p.key] = p.default
  return out
}

const boundKeys = type => (NODE_TYPES[type]?.params || []).filter(p => p.bind).map(p => p.key)

/** Corrige e limpa o fluxo que veio do painel. Devolve { flow, bound } (bound = valores que moram na config do número). */
export function normalizeFlow(input = {}) {
  const nodes = []
  const ids = new Set()
  const bound = {}
  for (const raw of (Array.isArray(input.nodes) ? input.nodes : []).slice(0, 80)) {
    const type = String(raw?.type || '')
    const def = NODE_TYPES[type]
    if (!def) continue
    let id = String(raw.id || '').replace(/[^\w-]/g, '').slice(0, 40) || `n${nodes.length + 1}`
    while (ids.has(id)) id += 'x'
    ids.add(id)
    const params = defaults(type)
    for (const p of def.params) {
      const v = raw.params?.[p.key]
      if (v === undefined || p.kind === 'info') continue
      const val = coerce(p, v)
      if (val === undefined) continue
      if (p.bind) bound[p.key] = val
      else params[p.key] = val
    }
    nodes.push({
      id,
      type,
      name: raw.name ? String(raw.name).slice(0, 60) : undefined,
      x: clampNum(raw.x, -5000, 5000, 0),
      y: clampNum(raw.y, -5000, 5000, 0),
      off: raw.off === true || undefined,
      params
    })
  }
  const links = []
  const seen = new Set()
  for (const l of (Array.isArray(input.links) ? input.links : []).slice(0, 200)) {
    const from = String(l?.from || '')
    const to = String(l?.to || '')
    const out = Math.max(0, Math.floor(Number(l?.out) || 0))
    const a = nodes.find(n => n.id === from)
    const b = nodes.find(n => n.id === to)
    // gatilho não recebe seta; nó não liga em si mesmo
    if (!a || !b || from === to || NODE_TYPES[b.type].trigger || out >= saidasDe(a.type).length) continue
    const k = `${from}:${out}:${to}`
    if (seen.has(k)) continue
    seen.add(k)
    links.push({ from, out, to })
  }
  return { flow: { nodes, links }, bound }
}

function clampNum(v, min, max, dflt) {
  const n = Number(v)
  return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : dflt
}

function coerce(p, v) {
  switch (p.kind) {
    case 'bool':
      return v === true || v === 'true' || v === 'on' || v === 1
    case 'number': {
      const n = Number(v)
      if (!Number.isFinite(n)) return undefined
      return Math.max(p.min ?? 0, Math.min(Math.round(n), 100_000))
    }
    case 'multi':
    case 'conexoes':
      return (Array.isArray(v) ? v : String(v).split(',')).map(s => String(s).trim()).filter(Boolean).slice(0, 50)
    case 'time':
      return /^([01]\d|2[0-3]):[0-5]\d$/.test(String(v)) ? String(v) : undefined
    case 'select':
      return p.options.some(o => o.v === v) ? v : undefined
    default:
      return String(v ?? '').slice(0, p.kind === 'textarea' ? 4000 : 500)
  }
}

/** Fluxo como o painel vê: os parâmetros "bind" preenchidos com a configuração do número. */
export function flowView(flow, cfg) {
  return {
    nodes: flow.nodes.map(n => {
      const params = { ...n.params }
      for (const k of boundKeys(n.type)) params[k] = cfg[k]
      return { ...n, params }
    }),
    links: flow.links
  }
}

// ---------- motor ----------

const sleep = ms => new Promise(r => setTimeout(r, ms))
const lines = txt => String(txt || '').split('\n').map(s => s.trim().toLowerCase()).filter(Boolean)
const render = (tpl, item) =>
  String(tpl || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k) => {
    const v = { legenda: item.legenda, link: item.linkAfiliado || item.oferta?.linkAfiliado, loja: item.loja || item.oferta?.loja, grupo: item.mensagem?.grupoNome, relatorio: item.relatorio?.texto }[k]
    return v == null ? '' : String(v)
  })

/** Uma rodada do fluxo: anda de nó em nó a partir do gatilho, anotando cada passo. */
export class Run {
  constructor(engine, a, trigger, { teste = false } = {}) {
    this.engine = engine
    this.af = engine.af
    this.a = a
    this.trigger = trigger
    this.teste = teste
    this.steps = []
    this.status = 'ok'
    this.started = Date.now()
  }

  async go(item) {
    await this.walk(this.trigger, item, 0)
    return this
  }

  async walk(node, item, depth) {
    if (depth > 40 || this.steps.length > 120) throw new Error('o fluxo deu voltas demais (seta fazendo círculo?)')
    const t0 = Date.now()
    let r
    try {
      r = node.off ? { nota: 'desligado: passou direto' } : await this.exec(node, item)
    } catch (err) {
      this.steps.push({ id: node.id, type: node.type, ms: Date.now() - t0, ok: false, nota: err.message })
      this.status = 'erro'
      this.error = err.message
      return
    }
    r = r || {}
    this.steps.push({ id: node.id, type: node.type, ms: Date.now() - t0, ok: !r.stop, nota: r.nota || '', saida: r.stop ? null : (r.out ?? 0) })
    if (r.stop) {
      if (this.status === 'ok') this.status = 'parou'
      return
    }
    const next = this.a.flow.links.filter(l => l.from === node.id && l.out === (r.out ?? 0)).map(l => this.a.flow.nodes.find(n => n.id === l.to)).filter(Boolean)
    for (const n of next) await this.walk(n, next.length > 1 ? structuredClone(r.item ?? item) : (r.item ?? item), depth + 1)
  }

  param(node, key) {
    const def = NODE_TYPES[node.type].params.find(p => p.key === key)
    return def?.bind ? this.a.cfg[key] : node.params[key]
  }

  async exec(node, item) {
    const af = this.af
    const a = this.a
    const p = k => this.param(node, k)
    switch (node.type) {
      case 'gatilho.mensagem':
      case 'gatilho.ritmo':
      case 'gatilho.status':
      case 'gatilho.agenda':
      case 'gatilho.intervalo':
        return { item, nota: item.mensagem ? `de ${item.mensagem.grupoNome || item.mensagem.chat}` : '' }

      case 'oferta.converter': {
        if (!item.legenda) return { stop: true, nota: 'sem texto' }
        const cfg = await af.linkConfig(af.dono(a.name))
        // só as lojas com a conta de afiliado preenchida: oferta de outra loja (ou mensagem sem oferta) é ignorada
        const configuradas = lojasConfiguradas(cfg)
        const lojas = (p('lojas')?.length ? p('lojas') : TODAS_LOJAS).filter(l => configuradas.includes(l))
        const daMensagem = [...new Set(findLinks(item.legenda).map(l => l.loja).filter(Boolean))]
        if (!daMensagem.length) return { stop: true, nota: 'nenhum link de loja na mensagem' }
        if (!daMensagem.some(l => lojas.includes(l))) {
          return { stop: true, nota: configuradas.length ? `ignorada: ${daMensagem.map(l => NOME_LOJA[l] || l).join(', ')} não está configurada em Contas de afiliado` : 'ignorada: nenhuma loja configurada em Contas de afiliado' }
        }
        const r = await convertMessage(item.legenda, cfg, { lojas, buscarFoto: p('buscarFoto') && (!item.mensagem?.temMidia || (a.cfg.fotoOrigem || 'original') === 'loja') })
        if (!r.loja) return { stop: true, nota: 'nenhum link de loja na mensagem' }
        // legenda sem o nome do produto ("olha isso 😱 link"): o nome da página da loja entra na primeira linha
        if (r.titulo && !tituloDaLegenda(r.legenda)) r.legenda = `*${r.titulo}*\n\n${r.legenda}`
        Object.assign(item, { legenda: r.legenda, loja: r.loja, produtoId: r.produtoId, linkOriginal: r.linkOriginal, linkAfiliado: r.linkAfiliado, imagemUrl: r.imagemUrl, avisos: r.avisos })
        const falhas = r.naoConvertidos.map(f => `${f.link} (${f.erro})`)
        if (!r.trocas.some(t => t.para)) {
          item.erroAfiliado = `Nenhum link pôde ser convertido -> ${falhas.join(' | ')}`
          return { item, nota: item.erroAfiliado }
        }
        if (falhas.length && p('barrar')) {
          item.erroAfiliado = `Oferta barrada: estes links não viraram seus -> ${falhas.join(' | ')}`
          return { item, nota: item.erroAfiliado }
        }
        return { item, nota: `${r.trocas.filter(t => t.para).length} link(s) trocado(s)${r.imagemUrl ? ' · foto do produto' : ''}${r.avisos.length ? ` · ${r.avisos.join(' | ')}` : ''}` }
      }

      case 'oferta.legenda': {
        let txt = item.legenda || ''
        if (p('tirarConvites')) txt = tiraConvite(txt)
        const tirar = lines(p('removerLinhas'))
        if (tirar.length) txt = txt.split('\n').filter(l => !tirar.some(w => l.toLowerCase().includes(w))).join('\n')
        for (const l of String(p('trocar') || '').split('\n')) {
          const [de, para = ''] = l.split('=>')
          if (de?.trim()) txt = txt.split(de.trim()).join(para.trim())
        }
        if (p('inicio')) txt = `${p('inicio')}\n\n${txt}`
        if (p('fim')) txt = `${txt}\n\n${p('fim')}`
        item.legenda = txt.replace(/\n{3,}/g, '\n\n').trim()
        return { item, nota: `${item.legenda.length} caracteres` }
      }

      case 'oferta.repetida': {
        const dias = Math.max(1, Number(p('dias')) || 1)
        // dias contados em São Paulo: a chave muda a cada período
        const bloco = Math.floor(Math.floor((Date.now() - 3 * 3600_000) / 86_400_000) / dias)
        const base = item.produtoId || chaveDoTexto(item.legenda)
        item.chave = `${item.loja || 'x'}:${base}:${dias}d${bloco}`
        if (this.teste) return { item, nota: `chave ${item.chave}` }
        const dup = await af.offerExists(a.name, item.chave)
        return dup ? { stop: true, nota: 'já entrou no período' } : { item, nota: 'oferta nova' }
      }

      case 'oferta.fila': {
        if (!item.loja) {
          const l = findLinks(item.legenda).find(x => x.loja)
          if (!l) return { stop: true, nota: 'sem link de loja' }
          item.loja = l.loja
          item.linkOriginal = l.url
        }
        const m = item.mensagem || {}
        const erro = item.erroAfiliado
        const body = {
          loja: item.loja,
          status: erro ? 'erro_afiliado' : m.temMidia || m.temCartao || item.imagemUrl ? 'pronta' : 'sem_imagem',
          chaveDedupe: `${a.name}|${erro ? `erro:${m.id}:${item.loja}` : item.chave || `msg:${m.id}`}`,
          legenda: item.legenda,
          linkOriginal: item.linkOriginal,
          linkAfiliado: item.linkAfiliado,
          produtoId: item.produtoId,
          imagemUrl: item.imagemUrl,
          imagemMensagemId: m.temMidia ? m.id : '',
          imagemInstancia: m.temMidia ? m.instancia : '',
          instanciaOrigem: m.instancia,
          grupoOrigem: m.chat,
          mensagemId: m.id,
          erro: [erro, ...(item.avisos || [])].filter(Boolean).join(' | ')
        }
        if (this.teste) return { item, nota: `teste: entraria como "${body.status}"` }
        const out = await af.addOffer(body, a.name)
        if (!out.criada) return { stop: true, nota: 'já estava na fila' }
        item.oferta = out.oferta
        return { item, nota: `oferta #${out.oferta.id} (${body.status})` }
      }

      case 'oferta.proxima': {
        const row = this.teste ? await af.peekOffer(a) : await af.claimOffer(a)
        if (!row) return { stop: true, nota: 'fila vazia' }
        item.oferta = row
        item.legenda = row.legenda
        return { item, nota: `${this.teste ? 'teste: seria a ' : ''}oferta #${row.id}` }
      }

      case 'logica.filtro': {
        const txt = (item.legenda || '').toLowerCase()
        const loja = item.loja || findLinks(item.legenda).find(l => l.loja)?.loja
        const lojas = p('lojas') || []
        if (loja && lojas.length && !lojas.includes(loja)) return { stop: true, nota: `loja ${loja} fora do filtro` }
        if (!loja && lojas.length < 3) return { stop: true, nota: 'sem link de loja' }
        const exigir = lines(p('exigir'))
        if (exigir.length && !exigir.some(w => txt.includes(w))) return { stop: true, nota: 'não tem nenhuma palavra exigida' }
        const bloq = lines(p('bloquear')).find(w => txt.includes(w))
        if (bloq) return { stop: true, nota: `tem "${bloq}"` }
        if (p('soComFoto') && !item.mensagem?.temMidia) return { stop: true, nota: 'sem foto ou vídeo' }
        return { item, nota: 'passou' }
      }

      case 'logica.se': {
        const campo = p('campo')
        const valor = String(p('valor') || '').toLowerCase()
        let atual
        if (campo === 'temFoto') atual = item.mensagem?.temMidia || item.mensagem?.temCartao || item.imagemUrl ? 'sim' : 'não'
        else if (campo === 'loja') atual = item.loja || findLinks(item.legenda).find(l => l.loja)?.loja || ''
        else if (campo === 'grupo') atual = item.mensagem?.grupoNome || ''
        else atual = item.legenda || ''
        atual = String(atual).toLowerCase()
        const op = p('op')
        const sim = op === 'contem' ? atual.includes(valor) : op === 'naoContem' ? !atual.includes(valor) : op === 'igual' ? atual === valor : atual !== valor
        return { item, out: sim ? 0 : 1, nota: sim ? 'sim' : 'não' }
      }

      case 'logica.esperar': {
        const min = Math.min(Number(p('min')) || 0, 300)
        const max = Math.max(min, Math.min(Number(p('max')) || 0, 300))
        const s = Math.round(min + Math.random() * (max - min))
        if (!this.teste) await sleep(s * 1000)
        return { item, nota: `${this.teste ? 'teste: esperaria ' : ''}${s}s` }
      }

      case 'whatsapp.postar': {
        if (!item.oferta?.id) return { stop: true, nota: 'nenhuma oferta chegou aqui' }
        if (this.teste) return { item, nota: `teste: postaria a #${item.oferta.id} em ${a.cfg.grupoDestino || '(sem grupo)'}` }
        const out = await af.postOffer(item.oferta.id, { a })
        if (!out.ok) throw new Error(out.erro)
        item.oferta = out.oferta
        return { item, nota: `postada (${out.via})` }
      }

      case 'whatsapp.status': {
        if (this.teste) return { item, nota: 'teste: postaria no status' }
        const out = await af.statusFor(a, item.oferta?.status === 'enviada' ? item.oferta.id : null)
        if (!out) return { stop: true, nota: 'nenhuma oferta enviada para repetir' }
        if (!out.ok) throw new Error(out.erro)
        return { item, nota: `oferta #${out.oferta} no status` }
      }

      case 'whatsapp.mensagem': {
        const para = String(p('para') || '').trim() || af.cfgDe(af.dono(a.name)).numeroAlerta
        const texto = render(p('texto'), item).trim()
        if (!para) return { stop: true, nota: 'sem destino (defina o número de alerta em Ajustes)' }
        if (!texto) return { stop: true, nota: 'texto vazio' }
        if (this.teste) return { item, nota: `teste: mandaria para ${para}` }
        await af.sendText(af.posterOf(a), para, texto)
        return { item, nota: `enviada para ${para}` }
      }

      case 'outros.relatorio': {
        const rel = await af.report(a.name)
        item.relatorio = rel
        if (p('soSeProblema') && rel.ok) return { stop: true, nota: 'tudo certo hoje' }
        return { item, nota: rel.ok ? 'sem problemas' : `${rel.problemas.length} problema(s)` }
      }

      case 'outros.http': {
        const url = String(p('url') || '')
        if (!/^https?:\/\//i.test(url)) return { stop: true, nota: 'URL inválida' }
        if (this.teste) return { item, nota: `teste: chamaria ${url}` }
        const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ numero: a.name, ...item }), signal: AbortSignal.timeout(15_000) })
        if (!res.ok) throw new Error(`o endereço respondeu ${res.status}`)
        return { item, nota: `respondeu ${res.status}` }
      }
    }
    throw new Error(`nó desconhecido: ${node.type}`)
  }

  toJSON() {
    return { status: this.status, erro: this.error || null, ms: Date.now() - this.started, passos: this.steps }
  }
}

const CAPTURAS_JUNTAS = 3
const FILA_CAPTURA_MAX = 300

/** Roda os fluxos dos números que usam o motor do painel: capturas na hora e gatilhos de tempo a cada minuto. */
export class FlowEngine {
  constructor(af) {
    this.af = af
    this.fired = new Map()
    this.lastInterval = new Map()
    this.vistas = new Map()
    this.filas = new Map()
    this.started = Date.now()
  }

  triggers(a, type) {
    return a.flow.nodes.filter(n => n.type === type && !n.off)
  }

  async run(a, trigger, item, { teste = false } = {}) {
    const run = await new Run(this, a, trigger, { teste }).go(item)
    if (!teste) await this.af.saveRun(a.name, trigger, run, item).catch(err => logger.warn({ err: err.message }, 'falha ao gravar a execução do fluxo'))
    return run
  }

  /** Mensagem de grupo acompanhado (já filtrada pelo serviço). */
  onMessage(a, msg) {
    // dois números lendo o mesmo grupo recebem a mesma mensagem: ela roda uma vez só
    const k = `${a.name}|${msg.chat}|${msg.id}`
    if (msg.id && this.vistas.has(k)) return
    if (msg.id) {
      this.vistas.set(k, Date.now())
      if (this.vistas.size > 5000) for (const key of [...this.vistas.keys()].slice(0, 1000)) this.vistas.delete(key)
    }
    for (const t of this.triggers(a, 'gatilho.mensagem')) {
      if (t.params.soComLink !== false && !/https?:\/\//i.test(msg.texto || '')) continue
      this.capture(a, () => this.run(a, t, { mensagem: msg, legenda: msg.texto }))
    }
  }

  /**
   * Capturas do número em fila: no máximo CAPTURAS_JUNTAS de uma vez. Uma rajada de ofertas não abre dezenas de
   * conversões ao mesmo tempo na conta de afiliado (o Mercado Livre e a Amazon barram quem pede rápido demais).
   */
  capture(a, job) {
    const q = this.filas.get(a.name) || { ativos: 0, espera: [] }
    this.filas.set(a.name, q)
    if (q.espera.length >= FILA_CAPTURA_MAX) {
      logger.warn({ numero: a.name }, 'captura: fila cheia, mensagem ignorada')
      return
    }
    q.espera.push(job)
    const next = () => {
      while (q.ativos < CAPTURAS_JUNTAS && q.espera.length) {
        const j = q.espera.shift()
        q.ativos++
        Promise.resolve()
          .then(j)
          .catch(err => logger.warn({ err: err.message, numero: a.name }, 'falha no fluxo de captura'))
          .finally(() => {
            q.ativos--
            next()
          })
      }
    }
    next()
  }

  /** A cada minuto: ritmo, status, agenda e intervalos de cada número. */
  async tick(now = Date.now()) {
    for (const a of this.af.automations()) {
      try {
        await this.tickOne(a, now)
      } catch (err) {
        logger.warn({ err: err.message, numero: a.name }, 'falha no gatilho do fluxo')
      }
    }
  }

  async tickOne(a, now) {
    const af = this.af
    const clock = localClock(now, af.tz)
    if (!a.busy) {
      for (const t of this.triggers(a, 'gatilho.ritmo')) {
        if (af.sendBlocker(a)) break
        // pulou a vez: espera os 2 min de verdade (sem isso, a sonda do minuto seguinte sorteia de novo e o pulo some)
        if (now < (a.puloAte || 0)) break
        // o rodízio acabou de trocar um número bloqueado: o próximo respira antes do primeiro post
        if (af.rodizio?.respiroAte?.(a.name, now)) break
        const { estado, aq } = await af.ritmoComAquecimento(a, now)
        const d = decide({ agora: now, cfg: a.cfg, estado, temFila: (await af.readyCount(a)) > 0, tz: af.tz, teto: aq?.teto })
        a.lastDecision = { postar: d.postar, motivo: d.motivo, em: new Date(now) }
        if (d.motivo === 'pulou a vez') a.puloAte = d.proximoEm
        if (!d.postar) continue
        a.busy = true
        this.run(a, t, {})
          .catch(err => logger.warn({ err: err.message, numero: a.name }, 'falha no fluxo do ritmo'))
          .finally(() => (a.busy = false))
        break
      }
    }
    for (const t of this.triggers(a, 'gatilho.status')) {
      if (a.statusBusy || af.sendBlocker(a)) break
      // número novo: nada de status nos 3 primeiros dias (status para a lista de contatos pesa mais que post no grupo)
      if ((af.aquecimentoDe(a, now)?.dia || 99) <= 3 || af.rodizio?.respiroAte?.(a.name, now)) break
      const d = decideStatus({ agora: now, cfg: a.cfg, estado: await af.statusState(a), tz: af.tz })
      if (!d.postar) continue
      a.statusBusy = true
      await this.run(a, t, {}).finally(() => (a.statusBusy = false))
      break
    }
    for (const t of this.triggers(a, 'gatilho.agenda')) {
      const k = `${a.name}:${t.id}`
      const hora = t.params.hora || '23:30'
      if (clock.minutos < hm(hora) || this.fired.get(k) === clock.dia) continue
      this.fired.set(k, clock.dia)
      // ligou o servidor depois do horário: não dispara atrasado
      if (now - this.started < 90_000 && clock.minutos > hm(hora) + 2) continue
      this.run(a, t, {}).catch(() => {})
    }
    for (const t of this.triggers(a, 'gatilho.intervalo')) {
      const k = `${a.name}:${t.id}`
      const last = this.lastInterval.get(k) ?? this.started
      if (now - last < Math.max(5, Number(t.params.minutos) || 60) * 60_000) continue
      if (t.params.soNoHorario !== false && (clock.minutos < hm(a.cfg.horaInicio || '07:00') || clock.minutos > hm(a.cfg.horaFim || '22:30'))) continue
      this.lastInterval.set(k, now)
      this.run(a, t, {}).catch(() => {})
    }
  }
}
