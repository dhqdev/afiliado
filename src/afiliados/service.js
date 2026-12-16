// Plataforma de afiliados: o Ballys guarda as ofertas, a configuração, os cookies e as métricas.
// Cada número que posta tem a sua automação (grupo de destino, ritmo, horário, status), rodada pelo próprio painel:
//
//   grupos acompanhados ──► fluxo do número (fluxo.js) ──► fila ──► ritmo ──► posta
import { config } from '../config.js'
import { query as dbQuery } from '../db.js'
import { logger } from '../logger.js'
import { mediaContent } from '../messages.js'
import { fotoDoCartao } from '../instance-manager.js'
import { comAvisos } from '../painel-eventos.js'
import { trocaMarca } from './marca.js'
import { linkCardThumb, toJid } from '../utils.js'
import { CANAL_RE } from '../canais.js'
import { confereCookie, lojaKey, validadeMercadoLivre } from './cookies.js'
import { BuscaPropria } from './busca.js'
import { Cupons } from './cupons.js'
import { Captacao } from './captacao.js'
import { Rodizio } from './rodizio.js'
import { AprovaEntrada } from './entrada.js'
import { FlowEngine, flowView, normalizeFlow, presetFlow } from './fluxo.js'
import { MODELO_PADRAO } from './ia.js'
import { MODOS_RITMO, aquecimento, decide, decideStatus, localClock } from './ritmo.js'
import { STATUS_CORES, STATUS_FORMATOS, baixaImagem, descricaoDaLegenda, layoutOferta, linkDoStatus, proximaCor, textoDoStatus, tituloDaLegenda } from './status-link.js'

// toda escrita nas ofertas e no histórico do fluxo avisa o painel na hora (Ofertas e Início se atualizam sozinhos)
const query = comAvisos(dbQuery)

const httpError = (status, message) => Object.assign(new Error(message), { status })

export const STATUS = ['pronta', 'postando', 'enviada', 'sem_imagem', 'erro_afiliado', 'erro_envio', 'descartada']

// status das versões antigas (nomes em maiúsculas) -> status do Ballys
const LEGACY_STATUS = { PRONTO: 'pronta', SEM_IMAGEM: 'sem_imagem', ERRO_AFILIADO: 'erro_afiliado', ERRO_ENVIO: 'erro_envio', ENVIADO: 'enviada' }

// métricas diárias por número (tabela stats_daily)
export const METRICS = {
  recebidas: 'Mensagens recebidas',
  enviadas: 'Enviadas pela plataforma',
  enviadas_celular: 'Enviadas pelo celular',
  capturas: 'Ofertas capturadas',
  postadas: 'Ofertas postadas',
  canal: 'Ofertas no canal',
  entradas: 'Entradas em grupos',
  saidas: 'Saídas de grupos',
  quedas: 'Quedas de conexão',
  status: 'Ofertas no status'
}

export const CONFIG_DEFAULT = {
  // captura ligada: as ofertas dos grupos acompanhados entram no fluxo de cada número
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
  // status do WhatsApp: repete no status do número que posta algumas ofertas já enviadas ao grupo
  statusAtivo: false,
  statusPorDia: 10,
  // textos por IA (busca própria): chave e modelo do OpenRouter
  openrouterKey: '',
  openrouterModelo: MODELO_PADRAO
}

// o que vale para todos os números (contas de afiliado, alerta, IA)
export const GLOBAL_KEYS = ['ativo', 'numeroAlerta', 'tagMercadoLivre', 'tagAmazon', 'marketplaceIdAmazon', 'shopeeAppId', 'shopeeAppSecret', 'openrouterKey', 'openrouterModelo']

// o que cada número tem de seu: ativo = captura deste número; leitores = números cujos grupos alimentam este (vazio = ele mesmo)
export const AUTO_DEFAULT = {
  ativo: true,
  envioPausado: false,
  grupoDestino: '',
  // canal do WhatsApp do número: cada oferta que sai no grupo sai também lá (foto com a legenda)
  canalDestino: '',
  canalNome: '',
  canalAtivo: true,
  // grupo de destino que pede aprovação para entrar: o número aprova sozinho, aos poucos e só no horário dele
  aprovarEntrada: false,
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
  // botoes = foto, texto e os botões "Abrir <loja>" e "Clique para Copiar" (experimental: o WhatsApp do celular
  // não mostra mensagem com botões mandada por conta comum, só o WhatsApp Web);
  // cartao = texto no layout dos grupos grandes + cartão do link com a foto; original = foto com a legenda como veio
  postFormato: 'cartao',
  // foto do post: original = a da mensagem capturada (igual a reencaminhar no WhatsApp), com a marca d'água do outro
  // grupo trocada pela marcaTexto quando der; loja = a foto do produto na loja
  fotoOrigem: 'original',
  // a sua marca, escrita por cima da "pílula" com o @ do grupo de onde a oferta veio (vazio = não mexe na foto)
  marcaTexto: '',
  // ordem da fila: captura = na ordem em que chegaram dos grupos (a mais antiga sai primeiro); recentes = a mais nova primeiro
  ordemFila: 'captura',
  // de quantos em quantos dias as ofertas do número são apagadas; 1 = todo dia à meia-noite (a fila começa do zero a cada dia)
  limpezaDias: 1,
  // número recém-pareado posta menos nos primeiros 7 dias (15, 25, 35... posts) e não posta status nos 3 primeiros
  aquecimento: true
}

const SECRET_KEYS = ['shopeeAppSecret', 'openrouterKey']
const NUM_KEYS = ['postsPorDia', 'intervaloMin', 'intervaloMax', 'picoMin', 'picoMax', 'idadeMaximaHoras', 'statusPorDia', 'limpezaDias']
const BOOL_KEYS = ['ativo', 'envioPausado', 'statusAtivo', 'aquecimento', 'canalAtivo', 'aprovarEntrada']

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
  if (out.canalDestino && !CANAL_RE.test(out.canalDestino)) out.canalDestino = ''
  if ('canalNome' in out) out.canalNome = out.canalDestino ? out.canalNome.slice(0, 100) : ''
  if ('numeroAlerta' in out) out.numeroAlerta = out.numeroAlerta.replace(/\D/g, '')
  if ('ritmo' in out && !MODOS_RITMO.includes(out.ritmo)) out.ritmo = 'cauteloso'
  if ('statusPorDia' in out) out.statusPorDia = Math.min(out.statusPorDia, 30)
  if ('openrouterModelo' in out && !out.openrouterModelo) out.openrouterModelo = MODELO_PADRAO
  if ('statusFormato' in out && !STATUS_FORMATOS.includes(out.statusFormato)) out.statusFormato = 'link'
  if ('statusOnde' in out && !['grupo', 'numero'].includes(out.statusOnde)) out.statusOnde = 'grupo'
  if ('postFormato' in out && !['botoes', 'cartao', 'original'].includes(out.postFormato)) out.postFormato = 'cartao'
  if ('fotoOrigem' in out && !['loja', 'original'].includes(out.fotoOrigem)) out.fotoOrigem = 'original'
  if ('marcaTexto' in out) out.marcaTexto = out.marcaTexto.slice(0, 40)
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

/** Oferta como sai da API (nomes em português). */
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
    canalEm: r.canal_sent_at || null,
    canalErro: r.canal_error || null,
    numero: r.automation || null,
    // escolhida no painel para sair antes das outras ("Postar em seguida")
    proxima: !!r.queue_next,
    // grupo (capturada nos grupos) ou busca (achada pela busca própria)
    origem: r.origin || 'grupo'
  }
}

/** Erro legível: se vier o objeto de erro inteiro (com stack), fica só a mensagem. */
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

/** Oferta nova vinda do fluxo ou da busca própria (aceita os nomes antigos). */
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

/** O número usa a foto do produto na loja antes da foto que veio na mensagem capturada? */
/** Toda foto de post no mesmo formato do cartão (quadrada, fundo branco, 1080 px); sem o sharp, vai como veio. */
async function fotoPadrao(buf) {
  try {
    return (await fotoDoCartao(buf)).buffer
  } catch {
    return buf
  }
}

const NOME_LOJA = { mercadolivre: 'Mercado Livre', shopee: 'Shopee', amazon: 'Amazon' }

/** Os botões do post: abre o link (com o nome da loja) e copia o link. */
export function botoesDaOferta(link, loja = '') {
  const nome = NOME_LOJA[loja]
  return [
    { text: nome ? `🛍️ Abrir ${nome}` : '🛍️ Abrir oferta', url: link },
    { text: 'Clique para Copiar', copy: link }
  ]
}

const fotoDaLoja = a => (a?.cfg?.fotoOrigem || 'original') === 'loja'

/** Foto que veio do grupo: a marca d'água de lá vira a sua (Automação › Envio › Sua marca na foto). */
async function comSuaMarca(buf, a) {
  const texto = a?.cfg?.marcaTexto
  if (!texto) return buf
  try {
    const r = await trocaMarca(buf, texto)
    if (r.trocou) logger.debug({ numero: a.name, onde: r.onde }, 'marca d\'água do outro grupo trocada')
    return r.buffer
  } catch (err) {
    logger.debug({ err: err.message }, 'não deu para trocar a marca d\'água; vai a foto como veio')
    return buf
  }
}

/** Quem manda as mensagens da automação: o número da vez no rodízio do grupo, ou o próprio número dono. */
const quemPosta = (af, a) => (a ? af.rodizio?.postador(a.name) ?? a.name : null)

const autoOut = a => ({ numero: a.name, motor: a.engine, config: { ...a.cfg }, atualizadoEm: a.updatedAt || null })

export class Afiliados {
  constructor(manager) {
    this.manager = manager
    this.config = { ...CONFIG_DEFAULT }
    this.configs = new Map()
    // automações por número que posta: name -> { name, cfg, engine, flow }
    this.autos = new Map()
    this.engine = new FlowEngine(this)
    this.busca = new BuscaPropria(this)
    this.cupons = new Cupons(this)
    this.captacao = new Captacao(this)
    // rodízio: vários números no mesmo grupo, um posta de cada vez (rodizio.js)
    this.rodizio = new Rodizio(this)
    // aprova sozinho quem pede para entrar no grupo de destino (entrada.js)
    this.entrada = new AprovaEntrada(this)
    this.counters = new Map()
    this.lastStatus = new Map()
    this.lastCaptureAt = null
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
    await this.rodizio.init()
    this.entrada.start()
    this.manager.listeners.push((inst, key, data) => this.onEvent(inst, key, data))
    this.timers.push(setInterval(() => this.flush().catch(err => logger.warn({ err: err.message }, 'falha ao gravar métricas')), 15_000))
    const cleanup = () => this.cleanup().catch(err => logger.warn({ err: err.message }, 'falha na limpeza das ofertas'))
    // a cada 10 min: quem limpa todo dia vê a fila zerar logo depois da meia-noite
    this.timers.push(setInterval(cleanup, 600_000))
    cleanup()
    this.timers.push(setInterval(() => this.engine.tick().catch(err => logger.warn({ err: err.message }, 'falha no motor de fluxo')), 60_000))
    // busca própria (opcional, à parte da captura): cada número na hora dele
    this.timers.push(setInterval(() => this.busca.tick().catch(err => logger.warn({ err: err.message }, 'falha na busca própria')), 60_000))
    for (const t of this.timers) t.unref()
  }

  async stop() {
    for (const t of this.timers) clearInterval(t)
    this.rodizio.stop()
    this.entrada.stop()
    this.cupons.stop()
    await this.flush().catch(() => {})
  }

  // --- automações (uma por número que posta) ---

  async loadAutomations() {
    // números que rodavam pelo n8n passam a rodar no painel, com a mesma configuração e o mesmo fluxo
    const { rowCount: migrados } = await query("UPDATE aff_automations SET engine = 'interno', updated_at = now() WHERE engine <> 'interno'")
    if (migrados) logger.info({ numeros: migrados }, 'automações que rodavam pelo n8n agora rodam no painel')
    let { rows } = await query('SELECT * FROM aff_automations ORDER BY created_at')
    if (!rows.length && this.config.instanciaEnvio) {
      // versão antiga (uma configuração só): vira a automação do número que postava, rodando no painel,
      // lendo os grupos de todos os números que acompanhavam grupos
      const { rows: leitores } = await query('SELECT DISTINCT instance_name FROM watched_groups')
      const cfg = normalizeConfig(
        { ...this.config, leitores: leitores.map(r => r.instance_name).filter(n => n !== this.config.instanciaEnvio).concat(this.config.instanciaEnvio) },
        AUTO_DEFAULT,
        AUTO_DEFAULT
      )
      await query('INSERT INTO aff_automations (instance_name, config, engine, flow) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [this.config.instanciaEnvio, cfg, 'interno', presetFlow()])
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
      engine: 'interno',
      flow: normalizeFlow(r.flow || presetFlow()).flow,
      updatedAt: r.updated_at
    }
  }

  automations() {
    return [...this.autos.values()]
  }

  // --- dono de cada número: a plataforma tem um dono só (null); as funções abaixo ficam para as rotas e consultas ---

  /** Dono do número: sempre null (o dono da plataforma). */
  dono() {
    return null
  }

  /** Configuração de contas de afiliado/alerta do dono (cliente ou plataforma). */
  cfgDe(dono) {
    if (dono === null || dono === undefined) return this.config
    return this.configs.get(Number(dono)) || { ...CONFIG_DEFAULT }
  }

  /** Automações de um dono. */
  automationsDe(dono) {
    return this.automations().filter(a => this.dono(a.name) === (dono ?? null))
  }

  /** Filtro SQL das ofertas do dono (coluna o.automation); empurra o parâmetro em params. */
  scopeSql(dono, params, col = 'o.automation') {
    // um dono só: todas as ofertas (o parâmetro continua para as consultas manterem a numeração do $n)
    params.push([])
    return `(${col} IS NULL OR NOT (${col} = ANY($${params.length})))`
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

  /** Número que manda as mensagens da automação agora: o da vez no rodízio do grupo, ou o próprio número. */
  posterOf(a) {
    return quemPosta(this, a)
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
    if (!a) {
      // reserva no rodízio de outro número: posta pelo fluxo de lá, não tem fluxo próprio
      const rodizio = this.rodizio.grupoDoNumero(name)
      const rodizioDe = rodizio && rodizio !== name ? rodizio : null
      return { existe: false, numero: name, motor: 'interno', config: { ...AUTO_DEFAULT }, alimenta, rodizioDe, fluxo: flowView(presetFlow(), AUTO_DEFAULT) }
    }
    return { existe: true, ...autoOut(a), alimenta, fluxo: flowView(a.flow, a.cfg), ritmo: await this.preview(a), status: await this.statusPreview(a) }
  }

  async saveAutomation(name, { config: input = {}, fluxo } = {}) {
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
    const { rows } = await query(
      `INSERT INTO aff_automations (instance_name, config, engine, flow) VALUES ($1, $2, $3, $4)
       ON CONFLICT (instance_name) DO UPDATE SET config = EXCLUDED.config, engine = EXCLUDED.engine, flow = EXCLUDED.flow, updated_at = now()
       RETURNING *`,
      [name, cfg, 'interno', flow]
    )
    const a = this.rowToAuto(rows[0], cur || {})
    this.autos.set(name, a)
    return this.automationView(name)
  }

  async deleteAutomation(name) {
    await query('DELETE FROM aff_automations WHERE instance_name = $1', [name])
    this.autos.delete(name)
    await this.rodizio.remove(name)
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
      const cfg = normalizeConfig(input || {}, this.cfgDe(dono))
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
    } else if (key === 'GROUP_JOIN_REQUEST') {
      this.entrada.onPedido(data)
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
   * Mensagem de grupo acompanhado: vai para o fluxo de cada número que esse grupo alimenta.
   * Vale também o que o próprio número manda pelo celular (encaminhar uma oferta para testar); o que o painel
   * posta nunca chega aqui (sai como SEND_MESSAGE) e o grupo de destino é sempre ignorado.
   */
  maybeCapture(inst, data) {
    if (!this.cfgDe(null).ativo || !data.isGroup || !data.watched) return
    // grupo de destino de qualquer número nunca é capturado (pegaria de volta o que foi postado)
    if (this.automations().some(a => a.cfg.grupoDestino === data.chat)) return
    const autos = this.fedBy(inst.name).filter(a => a.cfg.ativo)
    if (!autos.length) return
    const hasLink = /https?:\/\//i.test(data.text || '')
    const msg = {
      id: data.id,
      chat: data.chat,
      grupoNome: inst.watchedGroups.get(data.chat) || null,
      instancia: inst.name,
      texto: data.text || '',
      temMidia: data.mediaType === 'image' || data.mediaType === 'video',
      mediaType: data.mediaType || null,
      // cartão do link com foto (o jeito dos grupos grandes): a foto dele serve para o post, mesmo sem a da loja
      temCartao: !!config.storeMessages && linkCardThumb(data.message)
    }
    if (hasLink) {
      this.count(inst.name, 'capturas')
      this.lastCaptureAt = new Date()
    }
    for (const a of autos) this.engine.onMessage(a, msg)
  }

  // --- ofertas ---

  /** Grava uma oferta na fila do número dono (o fluxo ou a busca própria dizem qual é). */
  async addOffer(body, owner) {
    const o = offerInput(body)
    o.automation = owner
    const cols = Object.keys(o)
    const { rows } = await query(
      `INSERT INTO aff_offers (${cols.join(', ')}) VALUES (${cols.map((_, i) => `$${i + 1}`).join(', ')})
       ON CONFLICT (dedupe_key) DO NOTHING RETURNING *`,
      cols.map(c => o[c])
    )
    if (!rows.length) return { criada: false, duplicada: true }
    return { criada: true, oferta: offerView(rows[0]) }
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

  /** Apaga todas as ofertas, de qualquer status (menos a que está sendo postada agora), do número ou de todos os do dono. */
  async clearAllOffers(dono, numero = null) {
    const params = []
    const f = numero ? (params.push(String(numero)), 'automation = $1') : this.scopeSql(dono, params, 'automation')
    const { rowCount } = await query(`DELETE FROM aff_offers WHERE status <> 'postando' AND ${f}`, params)
    return { ok: true, apagadas: rowCount }
  }

  /** Esvazia de uma vez a fila de todos os números do dono. */
  async clearQueues(dono) {
    const nomes = this.automationsDe(dono).map(a => a.name)
    if (!nomes.length) return { ok: true, apagadas: 0, numeros: [] }
    const { rowCount } = await query("DELETE FROM aff_offers WHERE automation = ANY($1) AND status = 'pronta'", [nomes])
    return { ok: true, apagadas: rowCount, numeros: nomes }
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
    // a fila zera todo dia, em todos os números: o que foi capturado ontem e não saiu é apagado à meia-noite
    // (no fuso do painel); o prazo de cada número (limpezaDias) vale para o histórico (enviadas, erros...)
    await query(
      `DELETE FROM aff_offers WHERE status = 'pronta'
         AND created_at < date_trunc('day', now() AT TIME ZONE $1) AT TIME ZONE $1`,
      [this.tz]
    )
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

  /** Aquecimento do número que posta agora: { dia, teto } nos 7 primeiros dias depois de pareado, ou null. */
  aquecimentoDe(a, now = Date.now()) {
    if (!a || a.cfg.aquecimento === false) return null
    return aquecimento(this.manager.get(this.posterOf(a))?.pareadoEm, now, this.tz)
  }

  /**
   * Estado do ritmo considerando o aquecimento: número novo conta só os posts dele no dia (no rodízio, o que o
   * anterior postou não gasta a cota de quem acabou de chegar) e decide com o teto do dia.
   */
  async ritmoComAquecimento(a, now = Date.now()) {
    const estado = await this.ritmoState(a)
    const aq = this.aquecimentoDe(a, now)
    if (!aq) return { estado, aq: null }
    const { rows } = await query(
      `SELECT count(*)::int AS n FROM aff_offers
       WHERE claimed_at IS NOT NULL AND status IN ('postando', 'enviada', 'erro_envio') AND COALESCE(posted_by, sent_instance) = $2
         AND (claimed_at AT TIME ZONE $1)::date = (now() AT TIME ZONE $1)::date`,
      [this.tz, this.posterOf(a)]
    )
    return { estado: { ...estado, enviadosHoje: rows[0].n }, aq: { ...aq, feitos: rows[0].n } }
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
    if (!a.cfg.grupoDestino) return `informe o grupo de destino de "${a.name}" em Automação`
    const quem = this.posterOf(a)
    const inst = this.manager.get(quem)
    if (!inst) return `a conexão "${quem}" não existe`
    if (inst.status !== 'open') {
      const rod = this.rodizio.ligado(a.name)
      return `a conexão "${quem}" está desconectada${rod && rod.numeros.length > 1 ? ` (o rodízio passa para o próximo da fila depois de ${rod.toleranciaMin} min)` : ''}`
    }
    return null
  }

  /** Estado do ritmo sem efeito colateral (para o painel mostrar o próximo post). */
  async preview(a, now = Date.now()) {
    if (!a) return { modo: AUTO_DEFAULT.ritmo, motivo: this.sendBlocker(null), bloqueado: true, enviadosHoje: 0, postsPorDia: AUTO_DEFAULT.postsPorDia, horaInicio: AUTO_DEFAULT.horaInicio, horaFim: AUTO_DEFAULT.horaFim }
    const { estado, aq } = await this.ritmoComAquecimento(a, now)
    const temFila = (await this.readyCount(a)) > 0
    const d = decide({ agora: now, cfg: a.cfg, estado, temFila, tz: this.tz, random: () => 1, teto: aq?.teto })
    const bloqueio = this.sendBlocker(a)
    const semGatilho = !a.flow.nodes.some(n => n.type === 'gatilho.ritmo' && !n.off)
    // rodízio acabou de trocar um número bloqueado: o próximo espera um pouco antes do primeiro post
    const respiro = this.rodizio?.respiroAte?.(a.name, now) || 0
    if (respiro && !bloqueio && !semGatilho && (!d.proximoEm || d.proximoEm < respiro)) {
      d.motivo = 'respiro depois da troca do rodízio'
      d.proximoEm = respiro
    }
    if (aq && d.motivo === 'limite do dia') d.motivo = `número novo aquecendo (dia ${aq.dia} de 7: até ${aq.teto} posts)`
    return {
      aquecimento: aq ? { dia: aq.dia, teto: aq.teto } : null,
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
    // no rodízio, quem posta é o número da vez (a oferta continua sendo da automação do grupo)
    const inst = this.manager.get(quemPosta(this, a))
    const grupo = a.cfg.grupoDestino
    if (manual) await query("UPDATE aff_offers SET status = 'postando', claimed_at = now(), sent_instance = $2, target_group = $3, queue_next = NULL WHERE id = $1", [row.id, a.name, grupo])

    const link = linkDoStatus(row.caption || '', row.link_affiliate)
    const formato = a.cfg.postFormato || 'cartao'
    const botoes = formato === 'botoes' && !!link
    const cartao = (formato === 'cartao' || botoes) && !!link
    // no layout dos grupos grandes: 🛒 nome, ❌ ~De~, 💸 *Por* 🚨🔥, 👉🔗 link
    const caption = cartao ? layoutOferta(row.caption || '', { link }) : row.caption || ''
    const attempts = []
    let notaCartao = ''
    if (botoes) {
      // foto em cima, o texto e os botões "Abrir <loja>" e "Clique para Copiar" (o link) embaixo
      attempts.push(['botões', async () => {
        let image = null
        try {
          image = await this.fotoDaOferta(row, a)
        } catch (err) {
          logger.debug({ err: err.message, oferta: row.id }, 'botões sem foto')
        }
        if (image) {
          try {
            image = await fotoPadrao(image)
          } catch {
            // vai como veio
          }
        }
        return { botoes: { text: caption, image, buttons: botoesDaOferta(link, row.store) } }
      }])
    }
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
        if (stored.mediaType === 'image') return mediaContent({ mediatype: 'image', media: await fotoPadrao(await comSuaMarca(stored.buffer, a)), caption })
        return mediaContent({ mediatype: stored.mediaType, media: stored.buffer, mimetype: stored.mimetype, caption })
      }])
    }
    if (row.image_url) {
      const daLoja = ['foto do produto', async () => mediaContent({ mediatype: 'image', media: await fotoPadrao(await baixaImagem(row.image_url)), caption })]
      // foto da loja primeiro: a da mensagem capturada costuma vir com a marca d'água de quem divulgou antes
      const i = fotoDaLoja(a) ? attempts.findIndex(([via]) => via === 'mídia original') : -1
      if (i >= 0) attempts.splice(i, 0, daLoja)
      else attempts.push(daLoja)
    }
    if (manual || !attempts.length) attempts.push(['só texto', async () => ({ text: caption })])

    const erros = []
    for (const [via, build] of attempts) {
      try {
        const content = await build()
        let sent
        try {
          sent = await inst.send(grupo, content)
        } catch (err) {
          // erro do WhatsApp ao mandar (não da foto): conta para o rodízio saber que o número não está respondendo
          this.rodizio?.envioFalhou(inst.name, err.message)
          throw err
        }
        this.rodizio?.envioOk(inst.name)
        await this.markOffer(row.id, 'enviada', { sent_message_id: sent?.key?.id || null, error: erros.length ? erros.join(' | ') : null, posted_by: inst.name })
        this.count(inst.name, 'postadas')
        if (a.cfg.canalDestino && a.cfg.canalAtivo !== false) this.agendaCanal(row, a, inst, caption)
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

  /**
   * Repete no canal do WhatsApp a oferta que acabou de sair no grupo, pelo mesmo número, de 15 a 45 s depois (os dois
   * no mesmo segundo parece disparo). Não segura o fluxo: o resultado fica na oferta (canal_sent_at / canal_error).
   */
  agendaCanal(row, a, inst, caption) {
    const espera = this.canalEsperaMs ?? Math.round(15_000 + Math.random() * 30_000)
    const t = setTimeout(() => {
      this.postCanal(row, a, inst, caption).catch(err => logger.warn({ err: err.message, oferta: row.id }, 'canal: falhou'))
    }, espera)
    t.unref?.()
  }

  /**
   * Posta a oferta no canal: foto com a legenda (no canal o cartão do link com foto grande não é garantido) ou,
   * sem foto, só o texto. Falha no canal não conta para o rodízio: o grupo é o que manda.
   */
  async postCanal(row, a, inst, caption) {
    const canal = a.cfg.canalDestino
    if (!canal) return { ok: false, erro: 'sem canal' }
    try {
      let content = { text: caption }
      try {
        const foto = await this.fotoDaOferta(row, a)
        if (foto) content = mediaContent({ mediatype: 'image', media: await fotoPadrao(foto), caption })
      } catch (err) {
        logger.debug({ err: err.message, oferta: row.id }, 'canal: sem foto, vai só o texto')
      }
      await inst.send(canal, content)
      await this.marcaCanal(row.id)
      this.count(inst.name, 'canal')
      return { ok: true }
    } catch (err) {
      const erro = /not.?authori[sz]ed|forbidden|401|403/i.test(err.message)
        ? `o ${inst.name} não é administrador do canal ${a.cfg.canalNome || canal}`
        : err.message
      await this.marcaCanal(row.id, erro).catch(() => {})
      logger.warn({ oferta: row.id, canal, instance: inst.name, err: err.message }, 'não deu para postar no canal')
      return { ok: false, erro }
    }
  }

  /** Guarda na oferta se ela saiu no canal (ou o erro). */
  async marcaCanal(id, erro = null) {
    if (erro) await query('UPDATE aff_offers SET canal_error = $2 WHERE id = $1', [id, String(erro).slice(0, 500)])
    else await query('UPDATE aff_offers SET canal_sent_at = now(), canal_error = NULL WHERE id = $1', [id])
  }

  /**
   * Foto da oferta como Buffer. Com fotoOrigem = original (padrão), vem a da mensagem capturada (mídia ou cartão
   * do link), com a marca d'água do outro grupo trocada pela sua; com loja, a foto do produto na loja vem primeiro.
   */
  async fotoDaOferta(row, a) {
    if (row.image_url && fotoDaLoja(a)) {
      try {
        return await baixaImagem(row.image_url)
      } catch (err) {
        logger.debug({ err: err.message, oferta: row.id }, 'foto da loja não baixou: vai a da mensagem')
      }
    }
    if (row.media_message_id) {
      try {
        const source = this.manager.get(row.media_instance || row.source_instance || a.name)
        const stored = source && await source.downloadMedia(row.media_message_id)
        if (stored?.mediaType === 'image') return comSuaMarca(stored.buffer, a)
      } catch (err) {
        if (!row.image_url) throw err
      }
    }
    // a mensagem de origem veio com cartão do link (grupos de ofertas): a mesma foto grande dele
    const doCartao = await this.fotoDoCartaoDeOrigem(row, a)
    if (doCartao) return comSuaMarca(doCartao, a)
    if (row.image_url) return baixaImagem(row.image_url)
    return null
  }

  /** Foto em alta do cartão do link da mensagem capturada, se ela tinha uma. */
  async fotoDoCartaoDeOrigem(row, a) {
    if (!row.source_message_id || row.media_message_id) return null
    try {
      const source = this.manager.get(row.source_instance || a?.name || '')
      return (await source?.downloadLinkThumb?.(row.source_message_id)) || null
    } catch (err) {
      logger.debug({ err: err.message, oferta: row.id }, 'não deu para baixar a foto do cartão de origem')
      return null
    }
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
    const inst = a && this.manager.get(quemPosta(this, a))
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
    if (row.source_message_id && !row.media_message_id) {
      fontes.push(async () => {
        const foto = await this.fotoDoCartaoDeOrigem(row, a)
        if (!foto) throw new Error('a mensagem de origem não tem foto no cartão')
        return { type: 'image', content: foto }
      })
    }
    if (row.image_url) {
      const daLoja = async () => ({ type: 'image', content: row.image_url })
      if (fotoDaLoja(a)) fontes.unshift(daLoja)
      else fontes.push(daLoja)
    }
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

  async markOffer(id, status, { error = null, sent_message_id = null, posted_by = null } = {}) {
    await query(
      `UPDATE aff_offers SET status = $2, error = $3, sent_message_id = COALESCE($4, sent_message_id),
         sent_at = CASE WHEN $2 = 'enviada' THEN now() ELSE sent_at END, posted_by = COALESCE($5, posted_by)
       WHERE id = $1`,
      [id, status, error, sent_message_id, posted_by]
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
    const [{ rows: hoje }, { rows: serie }, { rows: horas }, { rows: estados }] = await Promise.all([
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
        // o gráfico do Início mostra pelo menos 7 dias, mesmo com o período "Hoje"
        p(tz, Math.max(dias, 7))
      ),
      // postagens por hora do dia no período (mostra se o ritmo está espalhado como o de uma pessoa)
      query(
        `SELECT extract(hour FROM o.sent_at AT TIME ZONE $1)::int AS hora, count(*)::int AS n
         FROM aff_offers o WHERE o.status = 'enviada' AND (o.sent_at AT TIME ZONE $1)::date > (now() AT TIME ZONE $1)::date - $2::int ${f}
         GROUP BY hora`,
        p(tz, dias)
      ),
      // o que aconteceu com as ofertas capturadas no período
      query(
        `SELECT o.status, count(*)::int AS n
         FROM aff_offers o WHERE (o.created_at AT TIME ZONE $1)::date > (now() AT TIME ZONE $1)::date - $2::int ${f}
         GROUP BY o.status`,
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
      horas: Array.from({ length: 24 }, (_, h) => horas.find(r => r.hora === h)?.n || 0),
      estados: Object.fromEntries(estados.map(r => [r.status, r.n])),
      ritmo: await this.preview(ritmoDe),
      envioPausado: ritmoDe ? ritmoDe.cfg.envioPausado : meus.every(x => x.cfg.envioPausado) && meus.length > 0,
      ativo: this.cfgDe(dono).ativo && (!a || a.cfg.ativo),
      motor: a?.engine || null
    }
  }

  /** Métricas diárias de cada número nos últimos N dias. */
  async numbers(dias = 7, only = null) {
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
    return this.manager.list().filter(i => (!only || i.name === only)).map(inst => {
      const mine = rows.filter(r => r.instance_name === inst.name)
      const per = metric => days.map(d => mine.find(r => r.metric === metric && localDay(r.day) === d)?.value || 0)
      const serie = Object.fromEntries(Object.keys(METRICS).map(m => [m, per(m)]))
      const total = Object.fromEntries(Object.keys(METRICS).map(m => [m, serie[m].reduce((a, b) => a + b, 0)]))
      const hoje = Object.fromEntries(Object.keys(METRICS).map(m => [m, serie[m][days.indexOf(today)] || 0]))
      const a = this.autos.get(inst.name)
      const papeis = []
      if (a) papeis.push('postador')
      const rod = this.rodizio.grupoDoNumero(inst.name)
      if (rod && rod !== inst.name) papeis.push('rodizio')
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
    const quem = this.posterOf(a)
    const out = { id: grupo, numero: quem, nome: null, membros: null, admin: null, entradas: [], saidas: [] }
    const inst = this.manager.get(quem)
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
    if (!list.length) {
      add('postador', false, 'Número que posta', numero ? `"${numero}" ainda não posta. Em Automação, escolha o grupo de destino dele.` : 'Nenhum número posta ainda. Em Automação, escolha o grupo de destino.')
    }
    for (const a of list) {
      const pre = list.length > 1 ? `${a.name} · ` : ''
      const quem = this.posterOf(a)
      const inst = this.manager.get(quem)
      if (!inst) add(`postador:${a.name}`, false, `${pre}Conexão`, `A conexão "${quem}" não existe mais.`)
      else add(`postador:${a.name}`, inst.status === 'open', `${pre}Conexão`, inst.status === 'open' ? `${quem} conectada` : `${quem} está desconectada`)
      const rod = this.rodizio.ligado(a.name)
      if (rod) {
        const prontos = rod.numeros.filter(n => this.manager.get(n)?.status === 'open')
        const reservas = prontos.filter(n => n !== quem).length
        add(`rodizio:${a.name}`, reservas > 0, `${pre}Rodízio`, `Postando: ${quem} · ${prontos.length} de ${rod.numeros.length} conectados${reservas ? ` · ${reservas} de reserva` : ' · nenhum de reserva'}`, reservas ? 'ok' : 'aviso')
      }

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

      const faltam = ['gatilho.mensagem', 'gatilho.ritmo', 'oferta.fila', 'whatsapp.postar'].filter(t => !a.flow.nodes.some(n => n.type === t && !n.off))
      const { rows } = await query("SELECT count(*) FILTER (WHERE status = 'erro')::int AS erros, max(created_at) AS ultima FROM aff_flow_runs WHERE instance_name = $1 AND created_at > now() - interval '24 hours'", [a.name])
      if (faltam.length) add(`fluxo:${a.name}`, false, `${pre}Fluxo`, `Faltam nós essenciais: ${faltam.map(t => t.split('.')[1]).join(', ')}. Toque em Fluxo › Fluxo pronto para voltar ao padrão.`, 'aviso')
      else if (rows[0].erros) add(`fluxo:${a.name}`, false, `${pre}Fluxo`, `${rows[0].erros} execução(ões) com erro nas últimas 24h. Veja em Fluxo › Execuções.`, 'aviso')
      else add(`fluxo:${a.name}`, true, `${pre}Fluxo`, `Roda aqui no painel · ${a.flow.nodes.length} nós`)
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

  /** Checagem diária (o nó "Checar problemas" do fluxo): só devolve texto quando algo está errado. */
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
    const instancia = (numero && this.rodizio.postador(numero)) || this.automationsDe(dono).map(a => this.posterOf(a)).find(n => this.manager.get(n)?.status === 'open') || null
    return { ok: !problemas.length, problemas, texto, numeroAlerta: c.numeroAlerta || null, instancia, ultimas24h: s }
  }
}

/** DATE do Postgres (vem como Date à meia-noite local do servidor) -> "AAAA-MM-DD" */
function localDay(d) {
  if (typeof d === 'string') return d.slice(0, 10)
  const pad = n => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
