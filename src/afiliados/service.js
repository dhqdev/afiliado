// Plataforma de afiliados: o Ballys guarda as ofertas, a configuração, os cookies e as métricas.
// Cada número que posta tem a sua automação (grupo de destino, ritmo, horário, status) e escolhe quem roda:
//
//   motor do painel: grupos acompanhados ──► fluxo do número (fluxo.js) ──► fila ──► ritmo ──► posta
//   n8n (como antes): grupos ──► Ballys repassa ao n8n ──► POST /ofertas ; n8n a cada 2 min ──► /tick ──► /postar
import { config } from '../config.js'
import { query } from '../db.js'
import { logger } from '../logger.js'
import { mediaContent } from '../messages.js'
import { deliverWebhook } from '../webhook.js'
import { toJid } from '../utils.js'
import { LOJAS, confereCookie, lojaKey, validadeMercadoLivre } from './cookies.js'
import { BuscaPropria } from './busca.js'
import { Cupons } from './cupons.js'
import { FlowEngine, flowView, normalizeFlow, presetFlow } from './fluxo.js'
import { MODELO_PADRAO } from './ia.js'
import { decide, decideStatus, localClock } from './ritmo.js'
import { STATUS_CORES, STATUS_FORMATOS, baixaImagem, descricaoDaLegenda, layoutOferta, linkDoStatus, proximaCor, textoDoStatus, tituloDaLegenda } from './status-link.js'

const httpError = (status, message) => Object.assign(new Error(message), { status })
const rand = (min, max) => Math.floor(min + Math.random() * (max - min + 1))

export const STATUS = ['pronta', 'postando', 'enviada', 'sem_imagem', 'erro_afiliado', 'erro_envio', 'descartada']

// status das versões antigas do fluxo (data table do n8n) -> status do Ballys
const LEGACY_STATUS = { PRONTO: 'pronta', SEM_IMAGEM: 'sem_imagem', ERRO_AFILIADO: 'erro_afiliado', ERRO_ENVIO: 'erro_envio', ENVIADO: 'enviada' }

// métricas diárias por número (tabela stats_daily)
export const METRICS = {
  recebidas: 'Mensagens recebidas',
  enviadas: 'Enviadas pela plataforma',
  enviadas_celular: 'Enviadas pelo celular',
  capturas: 'Ofertas capturadas',
  postadas: 'Ofertas postadas',
  entradas: 'Entradas em grupos',
  saidas: 'Saídas de grupos',
  quedas: 'Quedas de conexão',
  status: 'Ofertas no status'
}

export const CONFIG_DEFAULT = {
  // captura ligada: o Ballys repassa ao n8n as ofertas dos grupos acompanhados
  ativo: true,
  // envio pausado: captura continua, nada é postado
  envioPausado: false,
  instanciaEnvio: '',
  grupoDestino: '',
  numeroAlerta: '',
  tagMercadoLivre: '',
  tagAmazon: '',
  marketplaceIdAmazon: '526970',
  shopeeAppId: '',
  shopeeAppSecret: '',
  ritmo: 'cauteloso',
  postsPorDia: 40,
  intervaloMin: 25,
  intervaloMax: 45,
  picoMin: 9,
  picoMax: 15,
  horaInicio: '07:00',
  horaFim: '22:30',
  // só posta ofertas capturadas há menos de N horas (oferta velha costuma ter acabado)
  idadeMaximaHoras: 12,
  // endereço do n8n que recebe as capturas; vazio = N8N_WEBHOOK_URL/afiliado-captura
  n8nCapturaUrl: '',
  // status do WhatsApp: repete no status do número que posta algumas ofertas já enviadas ao grupo
  statusAtivo: false,
  statusPorDia: 10,
  // textos por IA (busca própria): chave e modelo do OpenRouter
  openrouterKey: '',
  openrouterModelo: MODELO_PADRAO
}

// o que vale para todos os números (contas de afiliado, alerta, n8n, IA)
export const GLOBAL_KEYS = ['ativo', 'numeroAlerta', 'tagMercadoLivre', 'tagAmazon', 'marketplaceIdAmazon', 'shopeeAppId', 'shopeeAppSecret', 'n8nCapturaUrl', 'openrouterKey', 'openrouterModelo']

// o que cada número tem de seu: ativo = captura deste número; leitores = números cujos grupos alimentam este (vazio = ele mesmo)
export const AUTO_DEFAULT = {
  ativo: true,
  envioPausado: false,
  grupoDestino: '',
  leitores: [],
  ritmo: 'cauteloso',
  postsPorDia: 40,
  intervaloMin: 25,
  intervaloMax: 45,
  picoMin: 9,
  picoMax: 15,
  horaInicio: '07:00',
  horaFim: '22:30',
  idadeMaximaHoras: 12,
  statusAtivo: false,
  statusPorDia: 10,
  // link = texto com fundo colorido e o cartão clicável do link; foto = a foto com a legenda
  statusFormato: 'link',
  statusCor: 'auto',
  // grupo = status do grupo de destino ("Adicionado por" no grupo); numero = status pessoal do número
  statusOnde: 'grupo',
  // cartao = texto no layout dos grupos grandes + cartão do link com a foto; original = foto com a legenda como veio
  postFormato: 'cartao',
  // ordem da fila: captura = na ordem em que chegaram dos grupos (a mais antiga sai primeiro); recentes = a mais nova primeiro
  ordemFila: 'captura',
  // de quantos em quantos dias as ofertas do número são apagadas; 1 = todo dia à meia-noite (padrão: AFILIADOS_RETENTION_DAYS)
  limpezaDias: config.afiliados.retentionDays > 0 ? config.afiliados.retentionDays : 7
}

// opções de limpeza que o painel mostra (dias)
export const LIMPEZA_OPCOES = [1, 2, 3, 7, 15, 30]

export const ENGINES = ['interno', 'n8n']

const SECRET_KEYS = ['shopeeAppSecret', 'openrouterKey']
const NUM_KEYS = ['postsPorDia', 'intervaloMin', 'intervaloMax', 'picoMin', 'picoMax', 'idadeMaximaHoras', 'statusPorDia', 'limpezaDias']
const BOOL_KEYS = ['ativo', 'envioPausado', 'statusAtivo']

/** Junta o que veio do painel com a configuração atual: só chaves conhecidas, tipos corrigidos. */
export function normalizeConfig(input = {}, current = CONFIG_DEFAULT, defaults = CONFIG_DEFAULT) {
  const out = { ...defaults, ...current }
  for (const key of Object.keys(defaults)) {
    if (!(key in input) || input[key] === undefined) continue
    const v = input[key]
    if (BOOL_KEYS.includes(key)) out[key] = v === true || v === 'true' || v === 1 || v === 'on'
    else if (NUM_KEYS.includes(key)) {
      const n = Number(v)
      if (Number.isFinite(n) && n > 0) out[key] = Math.min(Math.round(n), 10_000)
    } else if (key === 'leitores') {
      out[key] = (Array.isArray(v) ? v : String(v || '').split(',')).map(x => String(x).trim()).filter(Boolean).slice(0, 50)
    } else if (SECRET_KEYS.includes(key)) {
      // em branco = mantém o segredo atual
      if (v !== '' && v !== null) out[key] = String(v).trim()
    } else out[key] = String(v ?? '').trim()
  }
  if (out.grupoDestino && !out.grupoDestino.includes('@')) out.grupoDestino = `${out.grupoDestino.replace(/[^\d-]/g, '')}@g.us`
  if ('numeroAlerta' in out) out.numeroAlerta = out.numeroAlerta.replace(/\D/g, '')
  if (out.n8nCapturaUrl && !/^https?:\/\//i.test(out.n8nCapturaUrl)) throw httpError(400, 'a URL de captura do n8n deve começar com http:// ou https://')
  if ('ritmo' in out && !['cauteloso', 'normal', 'personalizado'].includes(out.ritmo)) out.ritmo = 'cauteloso'
  if ('statusPorDia' in out) out.statusPorDia = Math.min(out.statusPorDia, 30)
  if ('openrouterModelo' in out && !out.openrouterModelo) out.openrouterModelo = MODELO_PADRAO
  if ('statusFormato' in out && !STATUS_FORMATOS.includes(out.statusFormato)) out.statusFormato = 'link'
  if ('statusOnde' in out && !['grupo', 'numero'].includes(out.statusOnde)) out.statusOnde = 'grupo'
  if ('postFormato' in out && !['cartao', 'original'].includes(out.postFormato)) out.postFormato = 'cartao'
  if ('ordemFila' in out && !['captura', 'recentes'].includes(out.ordemFila)) out.ordemFila = 'captura'
  if ('limpezaDias' in out) out.limpezaDias = Math.min(out.limpezaDias, 90)
  if ('statusCor' in out && out.statusCor !== 'auto' && !/^#[0-9a-f]{6}$/i.test(out.statusCor)) out.statusCor = STATUS_CORES[0].v
  return out
}

/** A configuração como o painel vê: segredos mascarados. */
export function publicConfig(cfg) {
  const out = { ...cfg }
  for (const k of SECRET_KEYS) {
    out[`${k}Definido`] = !!cfg[k]
    out[k] = ''
  }
  return out
}

/** Oferta como sai da API (nomes em português, iguais aos do fluxo do n8n). */
export function offerView(r) {
  return {
    id: Number(r.id),
    criadaEm: r.created_at,
    loja: r.store,
    status: r.status,
    produtoId: r.product_id,
    legenda: r.caption,
    linkOriginal: r.link_original,
    linkAfiliado: r.link_affiliate,
    imagemMensagemId: r.media_message_id,
    imagemInstancia: r.media_instance,
    imagemUrl: r.image_url,
    instanciaOrigem: r.source_instance,
    grupoOrigem: r.source_group,
    grupoOrigemNome: r.source_group_name || null,
    erro: r.error,
    reservadaEm: r.claimed_at,
    enviadaEm: r.sent_at,
    instanciaEnvio: r.sent_instance,
    grupoDestino: r.target_group,
    statusEm: r.status_posted_at || null,
    statusErro: r.status_error || null,
    numero: r.automation || null,
    // escolhida no painel para sair antes das outras ("Postar em seguida")
    proxima: !!r.queue_next,
    // grupo (capturada nos grupos) ou busca (achada pela busca própria)
    origem: r.origin || 'grupo'
  }
}

/** Erro legível: o n8n às vezes manda o objeto de erro inteiro (com stack); fica só a mensagem. */
function erroCurto(v) {
  if (v === undefined || v === null || v === '') return null
  let e = v
  if (typeof e === 'string' && /^\s*\{/.test(e)) {
    try {
      e = JSON.parse(e)
    } catch {
      // texto que só parece JSON
    }
  }
  if (e && typeof e === 'object') e = e.error?.message || e.message || e.error || JSON.stringify(e)
  return String(e).slice(0, 500)
}

/** Corpo que o n8n manda em POST /ofertas (aceita os nomes antigos das data tables). */
export function offerInput(b = {}) {
  const store = lojaKey(b.loja || b.marketplace)
  if (!store) throw httpError(400, 'informe a loja: mercadolivre, shopee ou amazon')
  const statusIn = String(b.status || 'pronta')
  const status = LEGACY_STATUS[statusIn] || statusIn.toLowerCase()
  if (!['pronta', 'sem_imagem', 'erro_afiliado'].includes(status)) throw httpError(400, `status inválido para uma oferta nova: ${statusIn}`)
  const dedupe = String(b.chaveDedupe || b.dedupe || '').trim()
  if (!dedupe) throw httpError(400, 'informe "chaveDedupe" (a mesma oferta só entra uma vez por dia)')
  const s = v => (v === undefined || v === null || v === '' ? null : String(v))
  return {
    store,
    status,
    dedupe_key: dedupe.slice(0, 300),
    source_instance: s(b.instanciaOrigem || b.imagemInstancia),
    source_group: s(b.grupoOrigem),
    source_message_id: s(b.mensagemId || b.imagemMensagemId),
    product_id: s(b.produtoId),
    caption: s(b.legenda ?? b.legendaFinal),
    link_original: s(b.linkOriginal),
    link_affiliate: s(b.linkAfiliado),
    media_message_id: s(b.imagemMensagemId),
    media_instance: s(b.imagemInstancia),
    image_url: s(b.imagemUrl),
    origin: b.origem === 'busca' ? 'busca' : null,
    error: erroCurto(b.erro)
  }
}

/** Ordem da fila: as escolhidas para sair em seguida (a última escolhida primeiro), depois na ordem do número. */
export function filaOrderSql(ordem = 'captura') {
  return `queue_next DESC NULLS LAST, created_at ${ordem === 'recentes' ? 'DESC' : 'ASC'}, id ${ordem === 'recentes' ? 'DESC' : 'ASC'}`
}

// na fila: pronta e capturada há menos de N horas, ou escolhida à mão para sair em seguida (vale mesmo velha)
const NA_FILA = "status = 'pronta' AND automation = $2 AND (queue_next IS NOT NULL OR created_at >= now() - make_interval(hours => $1::int))"

const autoOut = a => ({ numero: a.name, motor: a.engine, config: { ...a.cfg }, atualizadoEm: a.updatedAt || null })

export class Afiliados {
  constructor(manager, clientes = null) {
    this.manager = manager
    // white label: cada cliente tem as contas de afiliado, o alerta e a captura dele (aff_settings "c<id>:...")
    this.clientes = clientes
    this.config = { ...CONFIG_DEFAULT }
    this.configs = new Map()
    // automações por número que posta: name -> { name, cfg, engine, flow }
    this.autos = new Map()
    this.engine = new FlowEngine(this)
    this.busca = new BuscaPropria(this)
    this.cupons = new Cupons(this)
    this.counters = new Map()
    this.lastStatus = new Map()
    this.lastTickAt = null
    this.lastCaptureAt = null
    this.rr = 0
    // conversa com o n8n, para o painel mostrar o sync: quando ele leu a configuração, mandou oferta, recebeu captura
    this.sync = { config: null, oferta: null, captura: null, capturaOk: null, capturaErro: null }
    this.timers = []
  }

  get tz() {
    return config.tz
  }

  async init() {
    const { rows } = await query("SELECT value FROM aff_settings WHERE key = 'config'")
    this.config = normalizeConfig(rows[0]?.value || {}, CONFIG_DEFAULT)
    const { rows: deles } = await query("SELECT key, value FROM aff_settings WHERE key ~ '^c[0-9]+:config$'")
    for (const r of deles) this.configs.set(Number(r.key.slice(1, r.key.indexOf(':'))), normalizeConfig(r.value || {}, CONFIG_DEFAULT))
    await this.loadAutomations()
    await this.busca.load()
    this.manager.listeners.push((inst, key, data) => this.onEvent(inst, key, data))
    this.timers.push(setInterval(() => this.flush().catch(err => logger.warn({ err: err.message }, 'falha ao gravar métricas')), 15_000))
    const cleanup = () => this.cleanup().catch(err => logger.warn({ err: err.message }, 'falha na limpeza das ofertas'))
    // a cada 10 min: quem limpa todo dia vê a fila zerar logo depois da meia-noite
    this.timers.push(setInterval(cleanup, 600_000))
    cleanup()
    this.timers.push(setInterval(() => this.statusTick().catch(err => logger.warn({ err: err.message }, 'falha ao postar oferta no status')), 60_000))
    this.timers.push(setInterval(() => this.engine.tick().catch(err => logger.warn({ err: err.message }, 'falha no motor de fluxo')), 60_000))
    // busca própria (opcional, à parte da captura): cada número na hora dele
    this.timers.push(setInterval(() => this.busca.tick().catch(err => logger.warn({ err: err.message }, 'falha na busca própria')), 60_000))
    for (const t of this.timers) t.unref()
  }

  async stop() {
    for (const t of this.timers) clearInterval(t)
    this.cupons.stop()
    await this.flush().catch(() => {})
  }

  // --- automações (uma por número que posta) ---

  async loadAutomations() {
    let { rows } = await query('SELECT * FROM aff_automations ORDER BY created_at')
    if (!rows.length && this.config.instanciaEnvio) {
      // versão antiga (uma configuração só): vira a automação do número que postava, ainda pelo n8n,
      // lendo os grupos de todos os números que acompanhavam grupos
      const { rows: leitores } = await query('SELECT DISTINCT instance_name FROM watched_groups')
      const cfg = normalizeConfig(
        { ...this.config, leitores: leitores.map(r => r.instance_name).filter(n => n !== this.config.instanciaEnvio).concat(this.config.instanciaEnvio) },
        AUTO_DEFAULT,
        AUTO_DEFAULT
      )
      await query('INSERT INTO aff_automations (instance_name, config, engine, flow) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [this.config.instanciaEnvio, cfg, 'n8n', presetFlow()])
      ;({ rows } = await query('SELECT * FROM aff_automations ORDER BY created_at'))
    }
    this.autos.clear()
    for (const r of rows) this.autos.set(r.instance_name, this.rowToAuto(r))
  }

  rowToAuto(r, prev = {}) {
    return {
      ...prev,
      name: r.instance_name,
      cfg: normalizeConfig(r.config || {}, AUTO_DEFAULT, AUTO_DEFAULT),
      engine: ENGINES.includes(r.engine) ? r.engine : 'interno',
      flow: normalizeFlow(r.flow || presetFlow()).flow,
      updatedAt: r.updated_at
    }
  }

  automations() {
    return [...this.autos.values()]
  }

  // --- dono de cada número (white label) ---

  /** Dono do número: id do cliente ou null (dono da plataforma). */
  dono(name) {
    return this.manager.get(name)?.clienteId ?? null
  }

  /** O dono do número pode rodar automação? (cliente com assinatura em dia; o dono da plataforma, sempre) */
  donoAtivo(name) {
    const d = this.dono(name)
    return d === null || !this.clientes || this.clientes.ativo(d)
  }

  /** Configuração de contas de afiliado/alerta do dono (cliente ou plataforma). */
  cfgDe(dono) {
    if (dono === null || dono === undefined) return this.config
    return this.configs.get(Number(dono)) || { ...CONFIG_DEFAULT, n8nCapturaUrl: '' }
  }

  /** Automações de um dono. */
  automationsDe(dono) {
    return this.automations().filter(a => this.dono(a.name) === (dono ?? null))
  }

  /** Nomes dos números de um dono. */
  numerosDe(dono) {
    return this.manager.list().filter(i => (i.clienteId ?? null) === (dono ?? null)).map(i => i.name)
  }

  /** Filtro SQL das ofertas do dono (coluna o.automation); empurra o parâmetro em params. */
  scopeSql(dono, params, col = 'o.automation') {
    if (dono === null || dono === undefined) {
      // dono da plataforma: tudo menos o que é de cliente
      params.push(this.manager.list().filter(i => i.clienteId != null).map(i => i.name))
      return `(${col} IS NULL OR NOT (${col} = ANY($${params.length})))`
    }
    params.push(this.numerosDe(dono))
    return `${col} = ANY($${params.length})`
  }

  /** Erro 404 se o número não é do dono (cliente não enxerga número de outro). */
  checkDono(name, dono) {
    if (dono === null || dono === undefined) return
    if (this.dono(name) !== Number(dono)) throw httpError(404, `conexão "${name}" não encontrada`)
  }

  auto(name, { required = true } = {}) {
    const a = this.autos.get(name)
    if (!a && required) throw httpError(404, `o número "${name}" ainda não tem automação`)
    return a || null
  }

  /** Números cujos grupos alimentam a automação (vazio = o próprio número). */
  readersOf(a) {
    return a.cfg.leitores?.length ? a.cfg.leitores : [a.name]
  }

  /** Automações que um número alimenta (normalmente uma: a dele). */
  fedBy(reader) {
    return this.automations().filter(a => this.readersOf(a).includes(reader))
  }

  /** O que o painel mostra de um número: a automação (ou o padrão, se ainda não tem) e quem ele alimenta. */
  async automationView(name) {
    const a = this.auto(name, { required: false })
    const alimenta = this.fedBy(name).filter(x => x.name !== name).map(x => x.name)
    if (!a) return { existe: false, numero: name, motor: 'interno', config: { ...AUTO_DEFAULT }, alimenta, fluxo: flowView(presetFlow(), AUTO_DEFAULT) }
    return { existe: true, ...autoOut(a), alimenta, fluxo: flowView(a.flow, a.cfg), ritmo: await this.preview(a), status: await this.statusPreview(a) }
  }

  async saveAutomation(name, { config: input = {}, motor, fluxo } = {}) {
    if (!this.manager.get(name)) throw httpError(404, `conexão "${name}" não encontrada`)
    const cur = this.auto(name, { required: false })
    let flow = cur?.flow || presetFlow()
    let patch = input
    if (fluxo) {
      const n = normalizeFlow(fluxo)
      flow = n.flow
      patch = { ...n.bound, ...input }
    }
    const cfg = normalizeConfig(patch, cur?.cfg || AUTO_DEFAULT, AUTO_DEFAULT)
    // só lê grupos de números do mesmo dono
    const dono = this.dono(name)
    cfg.leitores = (cfg.leitores || []).filter(n => this.manager.get(n) && this.dono(n) === dono)
    if (cfg.grupoDestino && this.automations().some(x => x.name !== name && x.cfg.grupoDestino === cfg.grupoDestino)) {
      throw httpError(409, 'outro número já posta nesse grupo: cada número tem o seu grupo de destino')
    }
    const engine = ENGINES.includes(motor) ? motor : cur?.engine || 'interno'
    const { rows } = await query(
      `INSERT INTO aff_automations (instance_name, config, engine, flow) VALUES ($1, $2, $3, $4)
       ON CONFLICT (instance_name) DO UPDATE SET config = EXCLUDED.config, engine = EXCLUDED.engine, flow = EXCLUDED.flow, updated_at = now()
       RETURNING *`,
      [name, cfg, engine, flow]
    )
    const a = this.rowToAuto(rows[0], cur || {})
    this.autos.set(name, a)
    return this.automationView(name)
  }

  async deleteAutomation(name) {
    await query('DELETE FROM aff_automations WHERE instance_name = $1', [name])
    this.autos.delete(name)
  }

  async resetFlow(name) {
    const a = this.auto(name)
    return this.saveAutomation(name, { fluxo: flowView(presetFlow(), a.cfg) })
  }

  /** Teste do fluxo a partir de um gatilho: anda pelos nós sem guardar, postar nem mandar nada. */
  async testFlow(name, { gatilho, texto, fluxo } = {}) {
    const saved = this.auto(name)
    const a = fluxo ? { ...saved, flow: normalizeFlow(fluxo).flow } : saved
    const t = a.flow.nodes.find(n => n.id === gatilho) || a.flow.nodes.find(n => n.type === 'gatilho.mensagem')
    if (!t) throw httpError(400, 'o fluxo não tem esse gatilho')
    const item = t.type === 'gatilho.mensagem'
      ? { mensagem: { id: 'TESTE', chat: 'teste@g.us', grupoNome: 'Teste', instancia: name, texto: texto || '', temMidia: false }, legenda: texto || '' }
      : {}
    const run = await this.engine.run(a, t, item, { teste: true })
    return run.toJSON()
  }

  async saveRun(name, trigger, run, item) {
    const resumo = item?.mensagem ? (item.mensagem.texto || '').slice(0, 140) : null
    await query(
      `INSERT INTO aff_flow_runs (instance_name, trigger_id, trigger_type, status, error, steps, summary, ms)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [name, trigger.id, trigger.type, run.status, run.error || null, JSON.stringify(run.steps), resumo, Date.now() - run.started]
    )
  }

  async listRuns(name, { limit = 30, antes } = {}) {
    const params = [name, Math.min(Math.max(Number(limit) || 30, 1), 100)]
    let extra = ''
    if (antes) {
      params.push(Number(antes))
      extra = 'AND id < $3'
    }
    const { rows } = await query(`SELECT * FROM aff_flow_runs WHERE instance_name = $1 ${extra} ORDER BY id DESC LIMIT $2`, params)
    return rows.map(r => ({ id: Number(r.id), em: r.created_at, gatilho: r.trigger_id, tipo: r.trigger_type, status: r.status, erro: r.error, resumo: r.summary, ms: r.ms, passos: r.steps }))
  }

  async sendText(name, to, text) {
    const inst = this.manager.get(name)
    if (!inst || inst.status !== 'open') throw httpError(409, `a conexão "${name}" está desconectada`)
    const jid = toJid(to)
    if (!jid) throw httpError(400, 'destino inválido')
    await inst.send(jid, { text })
  }

  // --- configuração e cookies ---

  async saveConfig(input, dono = null) {
    if (dono !== null && dono !== undefined) {
      // cliente não aponta a captura para outro endereço
      const { n8nCapturaUrl, ...rest } = input || {}
      void n8nCapturaUrl
      const cfg = normalizeConfig(rest, this.cfgDe(dono))
      this.configs.set(Number(dono), cfg)
      await query(
        `INSERT INTO aff_settings (key, value) VALUES ($1, $2)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
        [`c${Number(dono)}:config`, cfg]
      )
      return cfg
    }
    this.config = normalizeConfig(input, this.config)
    await query(
      `INSERT INTO aff_settings (key, value) VALUES ('config', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [this.config]
    )
    return this.config
  }

  /** Prefixo dos cookies do dono no aff_settings. */
  cookiePrefix(dono) {
    return dono === null || dono === undefined ? 'cookie:' : `c${Number(dono)}:cookie:`
  }

  async cookies(dono = null) {
    const prefix = this.cookiePrefix(dono)
    const { rows } = await query('SELECT key, value, updated_at FROM aff_settings WHERE key LIKE $1', [`${prefix}%`])
    const out = {}
    for (const r of rows) out[r.key.slice(prefix.length)] = { ...r.value, salvoEm: r.updated_at }
    return out
  }

  /** Resumo dos cookies para o painel (sem o valor). */
  async cookiesStatus(dono = null) {
    const all = await this.cookies(dono)
    const now = Date.now()
    return Object.fromEntries(
      ['mercadolivre', 'amazon'].map(loja => {
        const c = all[loja]
        if (!c?.valor) return [loja, { definido: false }]
        const validadeMs = loja === 'mercadolivre' ? validadeMercadoLivre(c.valor) : null
        return [loja, {
          definido: true,
          salvoEm: c.salvoEm,
          validade: validadeMs ? new Date(validadeMs).toISOString() : null,
          diasRestantes: validadeMs ? Math.floor((validadeMs - now) / 86_400_000) : null,
          vencido: validadeMs ? validadeMs <= now : false
        }]
      })
    )
  }

  async saveCookie(loja, cookie, dono = null) {
    const r = confereCookie(loja, cookie)
    if (!r.ok) throw httpError(400, r.mensagem)
    await query(
      `INSERT INTO aff_settings (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [`${this.cookiePrefix(dono)}${r.loja}`, { valor: r.cookie }]
    )
    return { loja: r.loja, mensagem: r.mensagem }
  }

  async deleteCookie(loja, dono = null) {
    const key = lojaKey(loja)
    if (!key) throw httpError(400, 'loja inválida')
    await query('DELETE FROM aff_settings WHERE key = $1', [`${this.cookiePrefix(dono)}${key}`])
  }

  /** Tags, chaves e cookies para gerar os links (motor do painel), do dono do número. */
  async linkConfig(dono = null) {
    const c = this.cfgDe(dono)
    const cookies = await this.cookies(dono)
    return {
      tagMercadoLivre: c.tagMercadoLivre,
      tagAmazon: c.tagAmazon,
      marketplaceIdAmazon: c.marketplaceIdAmazon,
      shopeeAppId: c.shopeeAppId,
      shopeeAppSecret: c.shopeeAppSecret,
      cookieMercadoLivre: cookies.mercadolivre?.valor || '',
      cookieAmazon: cookies.amazon?.valor || ''
    }
  }

  /** O que o fluxo do n8n precisa para gerar os links (com segredos e cookies). */
  async automationConfig() {
    this.sync.config = new Date()
    const first = this.automationsDe(null).find(a => a.engine === 'n8n')
    return {
      ativo: this.config.ativo,
      ...(await this.linkConfig()),
      instanciaEnvio: first?.name || '',
      grupoDestino: first?.cfg.grupoDestino || '',
      numeroAlerta: this.config.numeroAlerta
    }
  }

  /** Sync com o n8n: o que ele fez por último (o fluxo roda a sonda a cada 2 min e lê a configuração a cada captura). */
  syncInfo() {
    const iso = d => (d ? d.toISOString() : null)
    const tickAge = this.lastTickAt ? Date.now() - this.lastTickAt.getTime() : null
    return {
      sonda: iso(this.lastTickAt),
      configuracao: iso(this.sync.config),
      oferta: iso(this.sync.oferta),
      captura: iso(this.sync.captura),
      capturaOk: iso(this.sync.capturaOk),
      capturaErro: this.sync.capturaErro,
      // em dia: a sonda chamou nos últimos 5 minutos
      ligado: tickAge !== null && tickAge < 5 * 60_000,
      usado: this.automations().some(a => a.engine === 'n8n'),
      retencaoDias: config.afiliados.retentionDays
    }
  }

  captureUrl() {
    if (this.config.n8nCapturaUrl) return this.config.n8nCapturaUrl
    return config.afiliados.n8nWebhookUrl ? `${config.afiliados.n8nWebhookUrl}/afiliado-captura` : ''
  }

  // --- eventos das conexões: métricas e captura ---

  count(instance, metric, n = 1) {
    const k = `${instance}\u0000${metric}`
    this.counters.set(k, (this.counters.get(k) || 0) + n)
  }

  async flush() {
    if (!this.counters.size) return
    const batch = [...this.counters.entries()]
    this.counters.clear()
    const values = []
    const params = [this.tz]
    for (const [k, n] of batch) {
      const [inst, metric] = k.split('\u0000')
      params.push(inst, metric, n)
      const i = params.length
      values.push(`($${i - 2}, (now() AT TIME ZONE $1)::date, $${i - 1}, $${i})`)
    }
    try {
      await query(
        `INSERT INTO stats_daily (instance_name, day, metric, value) VALUES ${values.join(', ')}
         ON CONFLICT (instance_name, day, metric) DO UPDATE SET value = stats_daily.value + EXCLUDED.value`,
        params
      )
    } catch (err) {
      // devolve para a próxima tentativa
      for (const [k, n] of batch) this.counters.set(k, (this.counters.get(k) || 0) + n)
      throw err
    }
  }

  onEvent(inst, key, data) {
    if (key === 'MESSAGES_UPSERT') {
      if (data?.type !== 'notify') return
      this.count(inst.name, data.fromMe ? 'enviadas_celular' : 'recebidas')
      this.maybeCapture(inst, data)
      // alerta de cupons visto num grupo acompanhado (aba Cupons)
      this.cupons.onMessage(inst, data).catch(err => logger.debug({ err: err.message }, 'falha ao ler alerta de cupons'))
    } else if (key === 'SEND_MESSAGE') {
      this.count(inst.name, 'enviadas')
    } else if (key === 'GROUP_PARTICIPANTS_UPDATE') {
      this.onParticipants(inst, data).catch(err => logger.debug({ err: err.message }, 'falha ao gravar evento de grupo'))
    } else if (key === 'CONNECTION_UPDATE') {
      const prev = this.lastStatus.get(inst.name)
      if (prev === 'open' && data?.state === 'close') this.count(inst.name, 'quedas')
      this.lastStatus.set(inst.name, data?.state)
    }
  }

  async onParticipants(inst, data) {
    const action = data?.action
    if (!['add', 'remove', 'promote', 'demote'].includes(action) || !data?.id) return
    const people = (data.participants || []).map(p => (typeof p === 'string' ? p : p?.phoneNumber || p?.id)).filter(Boolean)
    if (!people.length) return
    if (action === 'add') this.count(inst.name, 'entradas', people.length)
    if (action === 'remove') this.count(inst.name, 'saidas', people.length)
    const params = []
    const values = people.slice(0, 500).map(p => {
      params.push(inst.name, data.id, p, action)
      const i = params.length
      return `($${i - 3}, $${i - 2}, $${i - 1}, $${i})`
    })
    await query(`INSERT INTO group_events (instance_name, group_jid, participant, action) VALUES ${values.join(', ')}`, params)
  }

  /**
   * Mensagem de grupo acompanhado: vai para o fluxo de cada número que esse grupo alimenta (painel ou n8n).
   * Vale também o que o próprio número manda pelo celular (encaminhar uma oferta para testar); o que o painel
   * posta nunca chega aqui (sai como SEND_MESSAGE) e o grupo de destino é sempre ignorado.
   */
  maybeCapture(inst, data) {
    if (!this.cfgDe(inst.clienteId ?? null).ativo || !data.isGroup || !data.watched) return
    // cliente com a assinatura vencida: não captura
    if (!this.donoAtivo(inst.name)) return
    // grupo de destino de qualquer número nunca é capturado (pegaria de volta o que foi postado)
    if (this.automations().some(a => a.cfg.grupoDestino === data.chat)) return
    const autos = this.fedBy(inst.name).filter(a => a.cfg.ativo)
    if (!autos.length) return
    const hasLink = /https?:\/\//i.test(data.text || '')
    let counted = false
    const countOnce = () => {
      if (counted) return
      counted = true
      this.count(inst.name, 'capturas')
      this.lastCaptureAt = new Date()
    }
    const msg = {
      id: data.id,
      chat: data.chat,
      grupoNome: inst.watchedGroups.get(data.chat) || null,
      instancia: inst.name,
      texto: data.text || '',
      temMidia: data.mediaType === 'image' || data.mediaType === 'video',
      mediaType: data.mediaType || null
    }
    for (const a of autos.filter(x => x.engine === 'interno')) {
      if (hasLink) countOnce()
      this.engine.onMessage(a, msg)
    }
    // o n8n é da plataforma: número de cliente não manda captura para ele
    if (hasLink && inst.clienteId == null && autos.some(a => a.engine === 'n8n')) {
      countOnce()
      this.forwardToN8n(inst, data)
    }
  }

  forwardToN8n(inst, data) {
    const url = this.captureUrl()
    if (!url) return
    const payload = {
      event: 'messages.upsert',
      instance: inst.name,
      data: {
        type: data.type,
        id: data.id,
        chat: data.chat,
        isGroup: true,
        watched: true,
        fromMe: false,
        text: data.text,
        mediaType: data.mediaType,
        hasMedia: data.hasMedia,
        groupSubject: inst.watchedGroups.get(data.chat) || null,
        timestamp: data.timestamp
      },
      date_time: new Date().toISOString(),
      server_url: config.publicUrl || null
    }
    this.sync.captura = new Date()
    deliverWebhook({ url, headers: {} }, 'MESSAGES_UPSERT', payload)?.then(r => {
      if (r?.ok) {
        this.sync.capturaOk = new Date()
        this.sync.capturaErro = null
      } else if (r) this.sync.capturaErro = r.erro
    })
  }

  // --- ofertas ---

  /** Grava uma oferta. Do n8n, o número dono sai de quem capturou; do fluxo do painel, vem junto. */
  async addOffer(body, owner = null) {
    if (!owner) this.sync.oferta = new Date()
    const o = offerInput(body)
    o.automation = owner || this.ownerOf(o.source_instance)
    const cols = Object.keys(o)
    const { rows } = await query(
      `INSERT INTO aff_offers (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})
       ON CONFLICT (dedupe_key) DO NOTHING RETURNING *`,
      cols.map(c => o[c])
    )
    if (!rows.length) return { criada: false, duplicada: true }
    return { criada: true, oferta: offerView(rows[0]) }
  }

  /** Dono de uma oferta vinda do n8n: a automação (pelo n8n) que esse número alimenta. */
  ownerOf(reader) {
    const list = this.automationsDe(null).filter(a => a.engine === 'n8n')
    return (reader && list.find(a => this.readersOf(a).includes(reader))?.name) || list[0]?.name || (this.autos.size === 1 ? this.automations()[0].name : null)
  }

  async offerExists(owner, chave) {
    const { rows } = await query('SELECT 1 FROM aff_offers WHERE dedupe_key = $1', [`${owner}|${chave}`])
    return rows.length > 0
  }

  async getOffer(id) {
    const { rows } = await query(
      `SELECT o.*, w.subject AS source_group_name FROM aff_offers o
       LEFT JOIN watched_groups w ON w.instance_name = o.source_instance AND w.group_jid = o.source_group
       WHERE o.id = $1`,
      [Number(id) || 0]
    )
    if (!rows.length) throw httpError(404, `oferta ${id} não encontrada`)
    return rows[0]
  }

  async listOffers({ status, loja, q, limit = 50, antes, numero, dono } = {}) {
    const params = []
    const where = []
    // painel: só as ofertas dos números de quem está vendo (dono undefined = todas, uso interno)
    if (!numero && dono !== undefined) where.push(this.scopeSql(dono, params))
    if (status) {
      const list = String(status).split(',').filter(s => STATUS.includes(s))
      if (list.length) {
        params.push(list)
        where.push(`o.status = ANY($${params.length})`)
      }
    }
    if (loja && lojaKey(loja)) {
      params.push(lojaKey(loja))
      where.push(`o.store = $${params.length}`)
    }
    if (numero) {
      params.push(String(numero))
      where.push(`o.automation = $${params.length}`)
    }
    if (q) {
      params.push(`%${String(q).toLowerCase()}%`)
      where.push(`(lower(o.caption) LIKE $${params.length} OR lower(o.product_id) LIKE $${params.length})`)
    }
    if (antes) {
      params.push(Number(antes))
      where.push(`o.id < $${params.length}`)
    }
    params.push(Math.min(Math.max(Number(limit) || 50, 1), 200))
    const { rows } = await query(
      `SELECT o.*, w.subject AS source_group_name FROM aff_offers o
       LEFT JOIN watched_groups w ON w.instance_name = o.source_instance AND w.group_jid = o.source_group
       ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
       ORDER BY o.id DESC LIMIT $${params.length}`,
      params
    )
    return rows.map(offerView)
  }

  async setOfferStatus(id, status) {
    if (!['pronta', 'descartada'].includes(status)) throw httpError(400, 'status inválido')
    const { rows } = await query(
      `UPDATE aff_offers SET status = $2, error = CASE WHEN $2 = 'pronta' THEN NULL ELSE error END,
         claimed_at = CASE WHEN $2 = 'pronta' THEN NULL ELSE claimed_at END,
         queue_next = CASE WHEN $2 = 'pronta' THEN queue_next ELSE NULL END
       WHERE id = $1 AND status <> 'postando' RETURNING *`,
      [Number(id) || 0, status]
    )
    if (!rows.length) throw httpError(409, 'a oferta não existe ou está sendo postada agora')
    return offerView(rows[0])
  }

  /** Ofertas reservadas há mais de 10 min sem retorno (o envio caiu no meio): viram erro de envio. */
  async expireStale() {
    await query(
      `UPDATE aff_offers SET status = 'erro_envio', error = 'o envio não terminou (o fluxo parou no meio?)'
       WHERE status = 'postando' AND claimed_at < now() - interval '10 minutes'`
    )
  }

  /** Escolhe a oferta que sai em seguida na fila do número (volta para a fila se tinha saído). */
  async setNext(id, on = true) {
    const { rows } = await query(
      on
        ? `UPDATE aff_offers SET status = 'pronta', queue_next = now(), error = NULL, claimed_at = NULL
           WHERE id = $1 AND status IN ('pronta', 'sem_imagem', 'erro_envio', 'descartada') RETURNING *`
        : "UPDATE aff_offers SET queue_next = NULL WHERE id = $1 AND status = 'pronta' RETURNING *",
      [Number(id) || 0]
    )
    if (!rows.length) throw httpError(409, on ? 'essa oferta não pode voltar para a fila (já saiu, está saindo ou o link deu erro)' : 'a oferta não está na fila')
    return offerView(rows[0])
  }

  /** Apaga uma oferta de vez (menos a que está sendo postada agora). */
  async deleteOffer(id) {
    const { rowCount } = await query("DELETE FROM aff_offers WHERE id = $1 AND status <> 'postando'", [Number(id) || 0])
    if (!rowCount) throw httpError(409, 'a oferta não existe ou está sendo postada agora')
    return { ok: true }
  }

  /** Esvazia a fila do número: apaga as ofertas que ainda iam sair. */
  async clearQueue(name) {
    const { rowCount } = await query("DELETE FROM aff_offers WHERE automation = $1 AND status = 'pronta'", [name])
    return { ok: true, apagadas: rowCount }
  }

  /** A fila do número na ordem em que vai sair; as que passaram da idade máxima vêm no fim, marcadas. */
  async queue(name) {
    const a = this.auto(name, { required: false })
    const cfg = a?.cfg || AUTO_DEFAULT
    const { rows } = await query(
      `SELECT o.*, w.subject AS source_group_name,
              (o.queue_next IS NULL AND o.created_at < now() - make_interval(hours => $1::int)) AS velha
       FROM aff_offers o
       LEFT JOIN watched_groups w ON w.instance_name = o.source_instance AND w.group_jid = o.source_group
       WHERE o.status = 'pronta' AND o.automation = $2
       ORDER BY velha, ${filaOrderSql(cfg.ordemFila).replace(/(queue_next|created_at|id)/g, 'o.$1')}
       LIMIT 300`,
      [cfg.idadeMaximaHoras, name]
    )
    return {
      numero: name,
      ordemFila: cfg.ordemFila,
      limpezaDias: cfg.limpezaDias,
      idadeMaximaHoras: cfg.idadeMaximaHoras,
      ofertas: rows.map(r => ({ ...offerView(r), velha: r.velha }))
    }
  }

  /** Dias que as ofertas do número ficam guardadas (1 = até a meia-noite). */
  limpezaDe(name) {
    const a = name ? this.autos.get(name) : null
    return a ? a.cfg.limpezaDias : config.afiliados.retentionDays
  }

  /**
   * Apaga as ofertas antigas: cada número no prazo dele (1 = tudo o que é de antes de hoje, à meia-noite);
   * as ofertas sem número seguem AFILIADOS_RETENTION_DAYS.
   */
  async cleanup() {
    const days = config.afiliados.retentionDays
    await this.expireStale()
    // execuções do fluxo: 3 dias bastam para entender o que aconteceu
    await query("DELETE FROM aff_flow_runs WHERE created_at < now() - interval '3 days'")
    const list = this.automations()
    for (const a of list) {
      const d = a.cfg.limpezaDias
      if (!(d > 0)) continue
      // começo do dia (no fuso do painel) de d-1 dias atrás: 1 = hoje à meia-noite, 2 = ontem à meia-noite...
      await query(
        `DELETE FROM aff_offers WHERE automation = $1 AND status <> 'postando'
           AND created_at < (date_trunc('day', now() AT TIME ZONE $2) - make_interval(days => $3::int - 1)) AT TIME ZONE $2`,
        [a.name, this.tz, d]
      )
    }
    if (days > 0) {
      await query(
        "DELETE FROM aff_offers WHERE (automation IS NULL OR NOT (automation = ANY($2))) AND status <> 'postando' AND created_at < now() - make_interval(days => $1::int)",
        [days, list.map(a => a.name)]
      )
      await query('DELETE FROM group_events WHERE created_at < now() - make_interval(days => $1::int)', [Math.max(days, ...list.map(a => a.cfg.limpezaDias)) * 3])
    }
  }

  /** Postagens do dia do número (contam as reservadas, para duas sondas seguidas não postarem coladas). */
  async ritmoState(a) {
    const { rows } = await query(
      `SELECT count(*) FILTER (WHERE (claimed_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date)::int AS hoje,
              max(claimed_at) AS ultimo
       FROM aff_offers WHERE claimed_at IS NOT NULL AND status IN ('postando', 'enviada', 'erro_envio') AND sent_instance = $2`,
      [this.tz, a.name]
    )
    return { enviadosHoje: rows[0].hoje, ultimoMs: rows[0].ultimo ? new Date(rows[0].ultimo).getTime() : 0 }
  }

  async readyCount(a) {
    const params = [a ? a.cfg.idadeMaximaHoras : 12]
    if (a) params.push(a.name)
    const { rows } = await query(
      a ? `SELECT count(*)::int AS n FROM aff_offers WHERE ${NA_FILA}` : "SELECT count(*)::int AS n FROM aff_offers WHERE status = 'pronta' AND created_at >= now() - make_interval(hours => $1::int)",
      params
    )
    return rows[0].n
  }

  /** Ofertas prontas de todos os números do dono. */
  async readyCountDe(dono) {
    const params = []
    const f = this.scopeSql(dono, params, 'automation')
    const { rows } = await query(`SELECT count(*)::int AS n FROM aff_offers WHERE status = 'pronta' AND created_at >= now() - interval '12 hours' AND ${f}`, params)
    return rows[0].n
  }

  /** Problema que impede o número de postar agora (ou null). */
  sendBlocker(a) {
    if (!a) return 'escolha um número em Automação e defina o grupo de destino'
    if (!this.donoAtivo(a.name)) return 'a assinatura venceu: pague em Assinatura para voltar a postar'
    if (!a.cfg.grupoDestino) return `informe o grupo de destino de "${a.name}" em Automação`
    const inst = this.manager.get(a.name)
    if (!inst) return `a conexão "${a.name}" não existe`
    if (inst.status !== 'open') return `a conexão "${a.name}" está desconectada`
    return null
  }

  /** Estado do ritmo sem efeito colateral (para o painel mostrar o próximo post). */
  async preview(a, now = Date.now()) {
    if (!a) return { modo: AUTO_DEFAULT.ritmo, motivo: this.sendBlocker(null), bloqueado: true, enviadosHoje: 0, postsPorDia: AUTO_DEFAULT.postsPorDia, horaInicio: AUTO_DEFAULT.horaInicio, horaFim: AUTO_DEFAULT.horaFim }
    const estado = await this.ritmoState(a)
    const temFila = (await this.readyCount(a)) > 0
    const d = decide({ agora: now, cfg: a.cfg, estado, temFila, tz: this.tz, random: () => 1 })
    const bloqueio = this.sendBlocker(a)
    const semGatilho = a.engine === 'interno' && !a.flow.nodes.some(n => n.type === 'gatilho.ritmo' && !n.off)
    return {
      numero: a.name,
      motor: a.engine,
      modo: d.R.modo,
      postsPorDia: d.R.postsPorDia,
      horaInicio: d.R.horaInicio,
      horaFim: d.R.horaFim,
      enviadosHoje: estado.enviadosHoje,
      ultimoEnvio: estado.ultimoMs ? new Date(estado.ultimoMs).toISOString() : null,
      motivo: bloqueio || (semGatilho ? 'o fluxo não tem o gatilho "No ritmo do número"' : d.postar ? 'na próxima sonda' : d.motivo),
      bloqueado: !!bloqueio || semGatilho,
      proximoEm: !bloqueio && !semGatilho && d.proximoEm ? new Date(d.proximoEm).toISOString() : null,
      faixa: d.faixa || null,
      intervalo: d.intervalo || null
    }
  }

  /** Reserva a próxima oferta da fila do número (status "postando"): a escolhida no painel ou a da vez na ordem do número. */
  async claimOffer(a, ordem = a.cfg.ordemFila) {
    const { rows } = await query(
      `UPDATE aff_offers SET status = 'postando', claimed_at = now(), sent_instance = $2, target_group = $3, queue_next = NULL
       WHERE id = (
         SELECT id FROM aff_offers WHERE ${NA_FILA}
         ORDER BY ${filaOrderSql(ordem)} LIMIT 1 FOR UPDATE SKIP LOCKED
       ) RETURNING *`,
      [a.cfg.idadeMaximaHoras, a.name, a.cfg.grupoDestino]
    )
    return rows[0] ? offerView(rows[0]) : null
  }

  async peekOffer(a, ordem = a.cfg.ordemFila) {
    const { rows } = await query(
      `SELECT * FROM aff_offers WHERE ${NA_FILA} ORDER BY ${filaOrderSql(ordem)} LIMIT 1`,
      [a.cfg.idadeMaximaHoras, a.name]
    )
    return rows[0] ? offerView(rows[0]) : null
  }

  /** Chamado pelo n8n a cada 2 min: passa pelos números que usam o n8n e reserva a oferta de quem está na hora. */
  async tick(now = Date.now()) {
    this.lastTickAt = new Date(now)
    await this.expireStale()
    const list = this.automationsDe(null).filter(a => a.engine === 'n8n')
    if (!list.length) return { postar: false, motivo: 'nenhum número usa o n8n' }
    const motivos = []
    // começa por um número diferente a cada sonda, para nenhum ficar sempre por último
    for (let i = 0; i < list.length; i++) {
      const a = list[(this.rr + i) % list.length]
      const bloqueio = this.sendBlocker(a)
      if (bloqueio && !a.cfg.envioPausado) {
        a.lastDecision = { postar: false, motivo: bloqueio, em: this.lastTickAt }
        motivos.push(`${a.name}: ${bloqueio}`)
        continue
      }
      const estado = await this.ritmoState(a)
      const temFila = (await this.readyCount(a)) > 0
      const d = decide({ agora: now, cfg: a.cfg, estado, temFila, tz: this.tz })
      a.lastDecision = { postar: d.postar, motivo: d.motivo, em: this.lastTickAt }
      if (!d.postar) {
        motivos.push(`${a.name}: ${d.motivo}`)
        continue
      }
      const o = await this.claimOffer(a)
      if (!o) {
        motivos.push(`${a.name}: fila vazia`)
        continue
      }
      this.rr = (this.rr + i + 1) % list.length
      return {
        postar: true,
        numero: a.name,
        oferta: { id: o.id, loja: o.loja, legenda: o.legenda },
        // espera de 1 a 2 min antes de postar: a sonda roda em minuto par, a postagem não
        esperarSegundos: rand(60, 120),
        resumo: `${a.name} | post ${d.enviadosHoje + 1}/${d.R.postsPorDia} | faixa ${d.faixa} | intervalo ${d.intervalo} min | ritmo ${d.R.modo}`
      }
    }
    return { postar: false, motivo: motivos.join(' · ') }
  }

  /**
   * Posta uma oferta no grupo de destino do número dono. Pelo fluxo (depois de reservar) ou pelo painel
   * (manual = "Postar agora"). Tenta a foto/vídeo da mensagem original; se não der, a foto do produto; no manual, aceita só texto.
   */
  async postOffer(id, { manual = false, a = null } = {}) {
    const row = await this.getOffer(id)
    const allowed = manual ? ['pronta', 'sem_imagem', 'erro_envio', 'descartada', 'enviada'] : ['postando']
    if (!allowed.includes(row.status)) throw httpError(409, `a oferta está "${row.status}"`)
    a = a || this.auto(row.sent_instance || row.automation || '', { required: false }) || (this.autos.size === 1 ? this.automations()[0] : null)
    const bloqueio = this.sendBlocker(a)
    if (bloqueio) {
      if (!manual) await this.markOffer(row.id, 'erro_envio', { error: bloqueio })
      throw httpError(409, bloqueio)
    }
    const inst = this.manager.get(a.name)
    const grupo = a.cfg.grupoDestino
    if (manual) await query("UPDATE aff_offers SET status = 'postando', claimed_at = now(), sent_instance = $2, target_group = $3, queue_next = NULL WHERE id = $1", [row.id, a.name, grupo])

    const link = linkDoStatus(row.caption || '', row.link_affiliate)
    const cartao = (a.cfg.postFormato || 'cartao') === 'cartao' && !!link
    // no layout dos grupos grandes: 🛒 nome, ❌ ~De~, 💸 *Por* 🚨🔥, 👉🔗 link
    const caption = cartao ? layoutOferta(row.caption || '', { link }) : row.caption || ''
    const attempts = []
    let notaCartao = ''
    if (cartao) {
      attempts.push(['cartão do link', async () => {
        let image = null
        try {
          image = await this.fotoDaOferta(row, a)
        } catch (err) {
          logger.debug({ err: err.message, oferta: row.id }, 'cartão do link sem foto')
        }
        // sem foto o cartão sai pequeno: melhor mandar a foto com a legenda (próxima tentativa)
        if (!image) throw new Error('sem foto para o cartão')
        const linkPreview = await inst.linkPreviewFor({ url: link, title: tituloDaLegenda(row.caption || ''), description: descricaoDaLegenda(row.caption || '', row.store), image })
        notaCartao = linkPreview.highQualityThumbnail ? 'grande' : `pequeno${linkPreview.erroFoto ? `: ${linkPreview.erroFoto}` : ''}`
        return { text: caption, linkPreview }
      }])
    }
    if (row.media_message_id) {
      attempts.push(['mídia original', async () => {
        const source = this.manager.get(row.media_instance || row.source_instance || a.name)
        if (!source) throw new Error('a conexão que capturou a oferta não existe mais')
        const stored = await source.downloadMedia(row.media_message_id)
        if (!['image', 'video'].includes(stored.mediaType)) throw new Error(`a mídia original é ${stored.mediaType}`)
        return mediaContent({ mediatype: stored.mediaType, media: stored.buffer, mimetype: stored.mimetype, caption })
      }])
    }
    if (row.image_url) attempts.push(['foto do produto', async () => mediaContent({ mediatype: 'image', url: row.image_url, caption })])
    if (manual || !attempts.length) attempts.push(['só texto', async () => ({ text: caption })])

    const erros = []
    for (const [via, build] of attempts) {
      try {
        const content = await build()
        const sent = await inst.send(grupo, content)
        await this.markOffer(row.id, 'enviada', { sent_message_id: sent?.key?.id || null, error: erros.length ? erros.join(' | ') : null })
        this.count(inst.name, 'postadas')
        return { ok: true, via: notaCartao && via === 'cartão do link' ? `${via}, ${notaCartao}` : via, oferta: offerView(await this.getOffer(row.id)) }
      } catch (err) {
        erros.push(`${via}: ${err.message}`)
        // conexão caiu ou grupo fechado para não-admins: não adianta tentar de novo com outra foto
        if (err.status === 409 || err.status === 403) break
      }
    }
    await this.markOffer(row.id, 'erro_envio', { error: erros.join(' | ').slice(0, 2000) })
    return { ok: false, erro: erros.join(' | '), oferta: offerView(await this.getOffer(row.id)) }
  }

  /** Foto da oferta como Buffer: a mídia da mensagem original ou a foto do produto na loja. */
  async fotoDaOferta(row, a) {
    if (row.media_message_id) {
      try {
        const source = this.manager.get(row.media_instance || row.source_instance || a.name)
        const stored = source && await source.downloadMedia(row.media_message_id)
        if (stored?.mediaType === 'image') return stored.buffer
      } catch (err) {
        if (!row.image_url) throw err
      }
    }
    if (row.image_url) return baixaImagem(row.image_url)
    return null
  }

  // --- status do WhatsApp ---

  async statusState(a) {
    const { rows } = await query(
      `SELECT count(*) FILTER (WHERE status_error IS NULL)::int AS feitos, max(status_posted_at) AS ultimo
       FROM aff_offers
       WHERE status_posted_at IS NOT NULL AND sent_instance = $2 AND (status_posted_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date`,
      [this.tz, a.name]
    )
    return { feitosHoje: rows[0].feitos, ultimoMs: rows[0].ultimo ? new Date(rows[0].ultimo).getTime() : 0 }
  }

  async statusPreview(a) {
    if (!a) return { ativo: false, porDia: AUTO_DEFAULT.statusPorDia, feitosHoje: 0, motivo: 'desligado', proximoEm: null }
    const d = decideStatus({ cfg: a.cfg, estado: await this.statusState(a), tz: this.tz })
    return { ativo: !!a.cfg.statusAtivo, porDia: d.porDia, feitosHoje: d.feitos, motivo: d.motivo, proximoEm: d.proximoEm ? new Date(d.proximoEm).toISOString() : null }
  }

  /** A cada minuto, para os números pelo n8n: quando é hora, posta no status a oferta enviada mais recente. */
  async statusTick() {
    for (const a of this.automationsDe(null)) {
      if (a.engine !== 'n8n' || a.statusBusy || !a.cfg.statusAtivo || this.sendBlocker(a)) continue
      const d = decideStatus({ cfg: a.cfg, estado: await this.statusState(a), tz: this.tz })
      if (!d.postar) continue
      a.statusBusy = true
      try {
        await this.statusFor(a)
      } finally {
        a.statusBusy = false
      }
    }
  }

  /** Posta no status do número uma oferta (a informada ou a última enviada ao grupo que ainda não foi). */
  async statusFor(a, id = null) {
    let row
    if (id) {
      await this.markStatusClaim(id)
      row = await this.getOffer(id)
    } else {
      // só ofertas que já saíram no grupo há menos de 12 h, com foto, uma vez cada
      const { rows } = await query(
        `UPDATE aff_offers SET status_posted_at = now(), status_error = NULL
         WHERE id = (
           SELECT id FROM aff_offers
           WHERE status = 'enviada' AND sent_instance = $1 AND status_posted_at IS NULL AND sent_at > now() - interval '12 hours'
             AND (media_message_id IS NOT NULL OR image_url IS NOT NULL)
           ORDER BY sent_at DESC LIMIT 1 FOR UPDATE SKIP LOCKED)
         RETURNING *`,
        [a.name]
      )
      row = rows[0]
    }
    if (!row) return null
    return this.postStatus(row, a)
  }

  async markStatusClaim(id) {
    await query('UPDATE aff_offers SET status_posted_at = now(), status_error = NULL WHERE id = $1', [id])
  }

  /** Posta a oferta no status do número (foto original, ou a do produto, com a legenda). */
  async postStatus(row, a = null) {
    a = a || this.auto(row.sent_instance || row.automation || '', { required: false })
    const inst = a && this.manager.get(a.name)
    if (!inst) return { ok: false, oferta: Number(row.id), erro: 'a oferta não tem número que posta' }
    const caption = row.caption || ''
    // no status do grupo de destino (padrão) ou no status pessoal do número
    const grupo = (a.cfg.statusOnde || 'grupo') === 'grupo' ? a.cfg.grupoDestino : ''
    const publica = body => (grupo ? inst.sendGroupStatus(grupo, body) : inst.sendStatus({ ...body, allContacts: true }, { force: true }))
    const fontes = []
    if (row.media_message_id) {
      fontes.push(async () => {
        const source = this.manager.get(row.media_instance || row.source_instance || a.name)
        if (!source) throw new Error('a conexão que capturou a oferta não existe mais')
        const stored = await source.downloadMedia(row.media_message_id)
        if (!['image', 'video'].includes(stored.mediaType)) throw new Error(`a mídia original é ${stored.mediaType}`)
        return { type: stored.mediaType, content: stored.buffer }
      })
    }
    if (row.image_url) fontes.push(async () => ({ type: 'image', content: row.image_url }))
    const erros = []

    // com link: texto no fundo colorido + cartão do link (foto, nome, preço); quem vê toca e vai para a loja
    const link = linkDoStatus(caption, row.link_affiliate)
    if ((a.cfg.statusFormato || 'link') === 'link' && link) {
      let image = null
      for (const fonte of fontes) {
        try {
          const f = await fonte()
          if (f.type !== 'image') continue
          image = Buffer.isBuffer(f.content) ? f.content : await baixaImagem(f.content)
          break
        } catch (err) {
          erros.push(`foto: ${err.message}`)
        }
      }
      try {
        // "auto": uma cor diferente a cada post (nunca a mesma da anterior deste número)
        this.ultimaCor = this.ultimaCor || new Map()
        const cor = /^#[0-9a-f]{6}$/i.test(a.cfg.statusCor || '') ? a.cfg.statusCor : proximaCor(this.ultimaCor.get(a.name))
        this.ultimaCor.set(a.name, cor)
        const out = await publica({
          type: 'text',
          content: textoDoStatus(caption, { loja: row.store, link }),
          backgroundColor: cor,
          font: 1,
          linkPreview: { url: link, title: tituloDaLegenda(caption), description: descricaoDaLegenda(caption, row.store), image }
        })
        this.count(inst.name, 'status')
        return { ok: true, oferta: Number(row.id), recipients: out.recipients, formato: 'link', onde: grupo ? 'grupo' : 'numero', cor, cartao: out.cartao || null }
      } catch (err) {
        erros.push(err.message)
        // 409 = número fora do ar: não adianta tentar como foto
        if (err.status === 409) fontes.length = 0
      }
    }

    for (const fonte of fontes) {
      try {
        const { type, content } = await fonte()
        const out = await publica({ type, content, caption })
        this.count(inst.name, 'status')
        return { ok: true, oferta: Number(row.id), recipients: out.recipients, formato: 'foto', onde: grupo ? 'grupo' : 'numero' }
      } catch (err) {
        erros.push(err.message)
        if (err.status === 409) break
      }
    }
    // marca o erro (não conta no limite do dia) para não tentar a mesma oferta de novo
    await query('UPDATE aff_offers SET status_error = $2 WHERE id = $1', [row.id, erros.join(' | ').slice(0, 500) || 'sem foto'])
    return { ok: false, oferta: Number(row.id), erro: erros.join(' | ') || 'a oferta não tem foto' }
  }

  async markOffer(id, status, { error = null, sent_message_id = null } = {}) {
    await query(
      `UPDATE aff_offers SET status = $2, error = $3, sent_message_id = COALESCE($4, sent_message_id),
         sent_at = CASE WHEN $2 = 'enviada' THEN now() ELSE sent_at END
       WHERE id = $1`,
      [id, status, error, sent_message_id]
    )
  }

  // --- painel: visão geral, números e saúde ---

  async summary(dias = 7, numero = null, dono = null) {
    dias = Math.min(Math.max(Number(dias) || 7, 1), 90)
    const tz = this.tz
    const a = numero ? this.auto(numero, { required: false }) : null
    // filtro do número escolhido no topo do painel, ou de todos os números do dono ($3 em todas as consultas)
    const sp = ['', '']
    const f = numero ? 'AND o.automation = $3' : `AND ${this.scopeSql(dono, sp)}`
    const p = (...args) => [...args, numero || sp[2]]
    const [{ rows: hoje }, { rows: serie }, { rows: lojas }, { rows: fontes }] = await Promise.all([
      query(
        `SELECT count(*)::int AS capturadas,
                count(*) FILTER (WHERE status = 'enviada')::int AS enviadas,
                count(*) FILTER (WHERE status IN ('erro_afiliado', 'erro_envio'))::int AS erros,
                count(*) FILTER (WHERE status = 'sem_imagem')::int AS sem_imagem
         FROM aff_offers o WHERE (created_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date AND $2::int > 0 ${f}`,
        p(tz, 1)
      ),
      query(
        `SELECT d::date AS dia,
                count(o.id)::int AS capturadas,
                count(o.id) FILTER (WHERE o.status = 'enviada')::int AS enviadas,
                count(o.id) FILTER (WHERE o.status IN ('erro_afiliado', 'erro_envio'))::int AS erros
         FROM generate_series((now() AT TIME ZONE $1)::date - ($2::int - 1), (now() AT TIME ZONE $1)::date, interval '1 day') d
         LEFT JOIN aff_offers o ON (o.created_at AT TIME ZONE $1)::date = d::date ${f}
         GROUP BY d ORDER BY d`,
        p(tz, dias)
      ),
      query(
        `SELECT store AS loja, count(*)::int AS capturadas,
                count(*) FILTER (WHERE status = 'enviada')::int AS enviadas,
                count(*) FILTER (WHERE status IN ('erro_afiliado', 'erro_envio'))::int AS erros
         FROM aff_offers o WHERE created_at >= now() - make_interval(days => $2::int) AND $1::text IS NOT NULL ${f}
         GROUP BY store ORDER BY capturadas DESC`,
        p(tz, dias)
      ),
      query(
        `SELECT o.source_group AS grupo, max(w.subject) AS nome, count(*)::int AS capturadas,
                count(*) FILTER (WHERE o.status = 'enviada')::int AS enviadas
         FROM aff_offers o LEFT JOIN watched_groups w ON w.instance_name = o.source_instance AND w.group_jid = o.source_group
         WHERE o.created_at >= now() - make_interval(days => $2::int) AND o.source_group IS NOT NULL AND $1::text IS NOT NULL ${f}
         GROUP BY o.source_group ORDER BY capturadas DESC LIMIT 8`,
        p(tz, dias)
      )
    ])
    const meus = this.automationsDe(dono)
    const ritmoDe = a || (!numero && meus.length === 1 ? meus[0] : null)
    return {
      dias,
      numero: numero || null,
      hoje: { ...hoje[0], fila: a ? await this.readyCount(a) : await this.readyCountDe(dono) },
      serie: serie.map(r => ({ ...r, dia: localDay(r.dia) })),
      lojas: lojas.map(r => ({ ...r, nome: LOJAS[r.loja] || r.loja })),
      fontes,
      ritmo: await this.preview(ritmoDe),
      envioPausado: ritmoDe ? ritmoDe.cfg.envioPausado : meus.every(x => x.cfg.envioPausado) && meus.length > 0,
      ativo: this.cfgDe(dono).ativo && (!a || a.cfg.ativo),
      motor: a?.engine || null
    }
  }

  /** Métricas diárias de cada número nos últimos N dias. */
  async numbers(dias = 7, only = null, dono = null) {
    dias = Math.min(Math.max(Number(dias) || 7, 1), 90)
    await this.flush().catch(() => {})
    const params = [this.tz, dias]
    if (only) params.push(only)
    const { rows } = await query(
      `SELECT instance_name, day, metric, value FROM stats_daily
       WHERE day > (now() AT TIME ZONE $1)::date - $2::int ${only ? 'AND instance_name = $3' : ''}
       ORDER BY day`,
      params
    )
    const today = localClock(Date.now(), this.tz).dia
    const days = []
    for (let i = dias - 1; i >= 0; i--) days.push(localClock(Date.now() - i * 86_400_000, this.tz).dia)
    return this.manager.list().filter(i => (only ? i.name === only : (i.clienteId ?? null) === dono)).map(inst => {
      const mine = rows.filter(r => r.instance_name === inst.name)
      const per = metric => days.map(d => mine.find(r => r.metric === metric && localDay(r.day) === d)?.value || 0)
      const serie = Object.fromEntries(Object.keys(METRICS).map(m => [m, per(m)]))
      const total = Object.fromEntries(Object.keys(METRICS).map(m => [m, serie[m].reduce((a, b) => a + b, 0)]))
      const hoje = Object.fromEntries(Object.keys(METRICS).map(m => [m, serie[m][days.indexOf(today)] || 0]))
      const a = this.autos.get(inst.name)
      const papeis = []
      if (a) papeis.push('postador')
      if (inst.watchedGroups.size) papeis.push('leitor')
      return {
        name: inst.name,
        status: inst.status,
        phone: inst.phone,
        profileName: inst.profileName,
        profilePicUrl: inst.profilePicUrl,
        gruposAcompanhados: inst.watchedGroups.size,
        papeis,
        automacao: a ? { motor: a.engine, grupoDestino: a.cfg.grupoDestino, pausado: a.cfg.envioPausado } : null,
        alimenta: this.fedBy(inst.name).filter(x => x.name !== inst.name).map(x => x.name),
        dias: days,
        serie,
        total,
        hoje
      }
    })
  }

  /** Entradas e saídas por grupo de um número (os grupos com mais movimento primeiro). */
  async groupActivity(name, dias = 30) {
    const inst = this.manager.get(name)
    if (!inst) throw httpError(404, `conexão "${name}" não encontrada`)
    const { rows } = await query(
      `SELECT group_jid, count(*) FILTER (WHERE action = 'add')::int AS entradas,
              count(*) FILTER (WHERE action = 'remove')::int AS saidas, max(created_at) AS ultimo
       FROM group_events WHERE instance_name = $1 AND created_at >= now() - make_interval(days => $2::int)
       GROUP BY group_jid ORDER BY count(*) DESC LIMIT 20`,
      [name, Math.min(Math.max(Number(dias) || 30, 1), 180)]
    )
    const names = new Map((inst.groupList || []).map(g => [g.id, g]))
    const destino = this.autos.get(name)?.cfg.grupoDestino
    return rows.map(r => ({
      grupo: r.group_jid,
      nome: names.get(r.group_jid)?.subject || inst.watchedGroups.get(r.group_jid) || null,
      membros: names.get(r.group_jid)?.size ?? names.get(r.group_jid)?.participants?.length ?? null,
      entradas: r.entradas,
      saidas: r.saidas,
      ultimo: r.ultimo,
      destino: r.group_jid === destino
    }))
  }

  /** Grupo de destino de um número: nome, membros e entradas/saídas por dia. */
  async targetGroup(dias = 7, a = null) {
    if (!a?.cfg.grupoDestino) return null
    const grupo = a.cfg.grupoDestino
    const out = { id: grupo, numero: a.name, nome: null, membros: null, admin: null, entradas: [], saidas: [] }
    const inst = this.manager.get(a.name)
    if (inst?.status === 'open') {
      try {
        const meta = await inst.groupMetadata(grupo)
        out.nome = meta.subject
        out.membros = meta.participants?.length ?? null
        const self = inst.selfIn(meta, inst.sock)
        out.admin = !!self?.admin
        out.participa = !!self
      } catch (err) {
        out.erro = err.message
      }
    }
    const { rows } = await query(
      `SELECT d::date AS dia,
              count(e.id) FILTER (WHERE e.action = 'add')::int AS entradas,
              count(e.id) FILTER (WHERE e.action = 'remove')::int AS saidas
       FROM generate_series((now() AT TIME ZONE $1)::date - ($2::int - 1), (now() AT TIME ZONE $1)::date, interval '1 day') d
       LEFT JOIN group_events e ON e.group_jid = $3 AND (e.created_at AT TIME ZONE $1)::date = d::date
       GROUP BY d ORDER BY d`,
      [this.tz, Math.min(Math.max(Number(dias) || 7, 1), 90), grupo]
    )
    out.dias = rows.map(r => localDay(r.dia))
    out.entradas = rows.map(r => r.entradas)
    out.saidas = rows.map(r => r.saidas)
    return out
  }

  /** Automação que o painel mostra: a do número escolhido, ou a única que existe. */
  pick(numero, dono = null) {
    if (numero) return this.auto(numero, { required: false })
    const meus = this.automationsDe(dono)
    return meus.length === 1 ? meus[0] : null
  }

  /** Checklist de saúde de um número (ou de todos): o que está certo e o que falta para a automação rodar. */
  async health(numero = null, dono = null) {
    if (numero) dono = this.dono(numero)
    const c = this.cfgDe(dono)
    const items = []
    const add = (chave, ok, titulo, detalhe, nivel) => items.push({ chave, ok, nivel: nivel || (ok ? 'ok' : 'erro'), titulo, detalhe })
    const list = numero ? [this.auto(numero, { required: false })].filter(Boolean) : this.automationsDe(dono)
    if (dono !== null && this.clientes && !this.clientes.ativo(dono)) {
      add('assinatura', false, 'Assinatura', 'Venceu. Pague em Assinatura para as automações voltarem a rodar.')
    }

    if (!list.length) {
      add('postador', false, 'Número que posta', numero ? `"${numero}" ainda não posta. Em Automação, escolha o grupo de destino dele.` : 'Nenhum número posta ainda. Em Automação, escolha o grupo de destino.')
    }
    for (const a of list) {
      const pre = list.length > 1 ? `${a.name} · ` : ''
      const inst = this.manager.get(a.name)
      if (!inst) add(`postador:${a.name}`, false, `${pre}Conexão`, `A conexão "${a.name}" não existe mais.`)
      else add(`postador:${a.name}`, inst.status === 'open', `${pre}Conexão`, inst.status === 'open' ? `${a.name} conectada` : `${a.name} está desconectada`)

      if (!a.cfg.grupoDestino) add(`destino:${a.name}`, false, `${pre}Grupo de destino`, 'Escolha o grupo onde as ofertas são postadas.')
      else {
        const g = await this.targetGroup(1, a).catch(() => null)
        if (g?.participa === false) add(`destino:${a.name}`, false, `${pre}Grupo de destino`, 'O número não está nesse grupo.')
        else if (g?.nome) add(`destino:${a.name}`, true, `${pre}Grupo de destino`, `${g.nome} · ${g.membros ?? '?'} membros${g.admin ? ' · admin' : ''}`)
        else add(`destino:${a.name}`, true, `${pre}Grupo de destino`, a.cfg.grupoDestino, 'aviso')
      }

      const leitores = this.readersOf(a).map(n => this.manager.get(n)).filter(Boolean)
      const grupos = leitores.reduce((n, i) => n + i.watchedGroups.size, 0)
      const fora = leitores.filter(i => i.status !== 'open' && i.watchedGroups.size)
      if (!grupos) add(`leitores:${a.name}`, false, `${pre}Grupos acompanhados`, 'Nenhum grupo marcado. Em Automação › Grupos, ligue Acompanhar nos grupos de ofertas.')
      else if (fora.length) add(`leitores:${a.name}`, false, `${pre}Grupos acompanhados`, `Fora do ar: ${fora.map(i => i.name).join(', ')}`)
      else add(`leitores:${a.name}`, true, `${pre}Grupos acompanhados`, `${grupos} grupo${grupos > 1 ? 's' : ''}${leitores.length > 1 || leitores[0]?.name !== a.name ? ` em ${leitores.map(i => i.name).join(', ')}` : ''}`)

      if (a.engine === 'interno') {
        const faltam = ['gatilho.mensagem', 'gatilho.ritmo', 'oferta.fila', 'whatsapp.postar'].filter(t => !a.flow.nodes.some(n => n.type === t && !n.off))
        const { rows } = await query("SELECT count(*) FILTER (WHERE status = 'erro')::int AS erros, max(created_at) AS ultima FROM aff_flow_runs WHERE instance_name = $1 AND created_at > now() - interval '24 hours'", [a.name])
        if (faltam.length) add(`fluxo:${a.name}`, false, `${pre}Fluxo`, `Faltam nós essenciais: ${faltam.map(t => t.split('.')[1]).join(', ')}. Restaure o fluxo pronto se precisar.`, 'aviso')
        else if (rows[0].erros) add(`fluxo:${a.name}`, false, `${pre}Fluxo`, `${rows[0].erros} execução(ões) com erro nas últimas 24h. Veja em Fluxo › Execuções.`, 'aviso')
        else add(`fluxo:${a.name}`, true, `${pre}Fluxo`, `Roda aqui no painel · ${a.flow.nodes.length} nós`)
      }
    }

    // aparece quando algum número roda pelo n8n ou quando o n8n está chamando (stack com n8n ligado)
    if (dono === null && (list.some(a => a.engine === 'n8n') || (!numero && this.lastTickAt))) {
      const url = this.captureUrl()
      const tickAge = this.lastTickAt ? Date.now() - this.lastTickAt.getTime() : null
      if (!url) add('n8n', false, 'n8n', 'Sem endereço de captura: defina N8N_WEBHOOK_URL na stack ou a URL em Automação.')
      else if (tickAge === null) add('n8n', false, 'n8n', 'O fluxo ainda não chamou o Ballys desde que ele iniciou (a sonda roda a cada 2 min).', 'aviso')
      else if (tickAge > 6 * 60_000) add('n8n', false, 'n8n', `A última sonda foi há ${Math.round(tickAge / 60_000)} min. O fluxo está ativo?`)
      else add('n8n', true, 'n8n', `Fluxo ativo · última sonda há ${Math.max(1, Math.round(tickAge / 60_000))} min`)
    }

    const up = numero ? [numero] : []
    const uw = numero ? 'automation = $1' : this.scopeSql(dono, up, 'automation')
    const { rows } = await query(`SELECT max(created_at) AS ultima FROM aff_offers WHERE ${uw}`, up)
    const ultima = rows[0].ultima || (!numero && dono === null && this.lastCaptureAt)
    add('captura', !!ultima, 'Última oferta', ultima ? new Date(ultima).toISOString() : 'Nenhuma oferta capturada ainda.', ultima ? 'ok' : 'aviso')

    const ck = await this.cookiesStatus(dono)
    const ml = ck.mercadolivre
    if (!ml.definido) add('cookie-ml', false, 'Cookie do Mercado Livre', 'Cole o cookie da conta de afiliado.')
    else if (ml.vencido) add('cookie-ml', false, 'Cookie do Mercado Livre', 'Venceu. Cole um novo.')
    else add('cookie-ml', true, 'Cookie do Mercado Livre', ml.diasRestantes !== null ? `Vence em ${ml.diasRestantes} dias` : 'Salvo', ml.diasRestantes !== null && ml.diasRestantes <= 5 ? 'aviso' : 'ok')
    add('cookie-amazon', ck.amazon.definido, 'Cookie da Amazon', ck.amazon.definido ? 'Salvo' : 'Cole o cookie da conta de associado (sem ele, o link sai longo).', ck.amazon.definido ? 'ok' : 'aviso')
    add('shopee', !!(c.shopeeAppId && c.shopeeAppSecret), 'Chaves da Shopee', c.shopeeAppId && c.shopeeAppSecret ? 'Definidas' : 'Informe o App ID e o segredo da API de afiliados.', c.shopeeAppId ? 'ok' : 'aviso')
    const tags = [c.tagMercadoLivre && 'Mercado Livre', c.tagAmazon && 'Amazon'].filter(Boolean)
    add('tags', tags.length === 2, 'Tags de afiliado', tags.length ? `Definidas: ${tags.join(', ')}` : 'Informe as tags do Mercado Livre e da Amazon.', tags.length ? (tags.length === 2 ? 'ok' : 'aviso') : 'erro')
    for (const a of list.filter(x => x.cfg.statusAtivo)) {
      const st = await this.statusPreview(a)
      const { rows: falhas } = await query(
        `SELECT status_error FROM aff_offers WHERE status_error IS NOT NULL AND sent_instance = $1 AND status_posted_at > now() - interval '6 hours'
         ORDER BY status_posted_at DESC LIMIT 1`,
        [a.name]
      )
      const det = `${st.feitosHoje} de ${st.porDia} hoje${falhas[0] ? ` · última falha: ${falhas[0].status_error}` : ''}`
      add(`status:${a.name}`, !falhas[0], `${list.length > 1 ? `${a.name} · ` : ''}Status do WhatsApp`, det, falhas[0] ? 'aviso' : 'ok')
    }
    return items
  }

  /** Checagem diária (o n8n às 23:30 ou o nó "Checar problemas"): só devolve texto quando algo está errado. */
  async report(numero = null, dono = null) {
    if (numero) dono = this.dono(numero)
    const c = this.cfgDe(dono)
    const params = numero ? [numero] : []
    const { rows } = await query(
      `SELECT count(*)::int AS total,
              count(*) FILTER (WHERE status = 'enviada')::int AS enviadas,
              count(*) FILTER (WHERE status = 'erro_afiliado')::int AS erro_afiliado,
              count(*) FILTER (WHERE status = 'erro_envio')::int AS erro_envio,
              count(*) FILTER (WHERE status = 'sem_imagem')::int AS sem_imagem,
              count(*) FILTER (WHERE error LIKE '%SITESTRIPE_FALHOU%')::int AS sitestripe
       FROM aff_offers WHERE created_at >= now() - interval '24 hours' ${numero ? 'AND automation = $1' : ''}`,
      params
    )
    const s = rows[0]
    const problemas = []
    const health = await this.health(numero, dono)
    for (const h of health) if (!h.ok && h.nivel === 'erro' && h.chave !== 'tags') problemas.push(`*${h.titulo}:* ${h.detalhe}`)
    if (s.total === 0) problemas.push('*Nenhuma oferta capturada nas últimas 24h.* Pode ser a conexão leitora fora do ar, nenhum grupo acompanhado ou só silêncio nos grupos.')
    if (s.erro_afiliado >= 3) problemas.push(`*${s.erro_afiliado} de ${s.total} capturas não viraram link de afiliado.* Quase sempre é cookie do Mercado Livre vencido.`)
    if (s.sitestripe >= 3) problemas.push(`*O encurtador da Amazon falhou ${s.sitestripe} vezes.* Os links saem longos (a comissão continua sua). Atualize o cookie da Amazon.`)
    if (s.erro_envio >= 3) problemas.push(`*${s.erro_envio} ofertas falharam no envio.* Confira a conexão${numero ? ` "${numero}"` : ''} e se ela ainda é admin do grupo.`)
    const ml = (await this.cookiesStatus(dono)).mercadolivre
    if (ml.definido && !ml.vencido && ml.diasRestantes !== null && ml.diasRestantes <= 3) problemas.push(`*O cookie do Mercado Livre vence em ${ml.diasRestantes} dia(s).* Cole um novo no painel.`)

    const texto = problemas.length
      ? `🚨 *Alerta · plataforma de afiliados${numero ? ` · ${numero}` : ''}*\n\n${problemas.join('\n\n')}\n\n_Últimas 24h: ${s.total} capturas · ${s.enviadas} enviadas · ${s.erro_afiliado} erro de afiliado · ${s.erro_envio} erro de envio · ${s.sem_imagem} sem imagem._`
      : null
    const instancia = numero || this.automationsDe(dono).find(a => this.manager.get(a.name)?.status === 'open')?.name || null
    return { ok: !problemas.length, problemas, texto, numeroAlerta: c.numeroAlerta || null, instancia, ultimas24h: s }
  }
}

/** DATE do Postgres (vem como Date à meia-noite local do servidor) -> "AAAA-MM-DD" */
function localDay(d) {
  if (typeof d === 'string') return d.slice(0, 10)
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
