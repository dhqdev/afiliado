// White label: a marca do painel, os clientes que compram acesso e a cobrança pelo Asaas.
//
//   comprador ──► /assinar.html ──► conta criada (pendente) ──► cobrança no Asaas ──► paga
//   Asaas ──► POST /api/asaas/webhook ──► +30 dias de acesso ──► números e automações dele voltam a rodar
//
// Cada cliente tem os próprios números de WhatsApp, automações, ofertas e contas de afiliado. Venceu: o painel
// dele mostra a tela de pagamento e nada dele posta até pagar de novo (os números continuam conectados).
import { createHmac, randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { config } from '../config.js'
import { query } from '../db.js'
import { logger } from '../logger.js'
import { Asaas, FORMAS, PAGO } from './asaas.js'

const scrypt = promisify(scryptCb)
const httpError = (status, message) => Object.assign(new Error(message), { status })
const SESSION_DAYS = 30
const env = process.env

/** O que o dono da plataforma ajusta em Ajustes › Marca e venda (a stack dá os valores iniciais). */
export const PLATAFORMA_DEFAULT = {
  // marca (white label)
  marcaNome: env.MARCA_NOME || 'Afiliado',
  marcaCor: env.MARCA_COR || '#6510e0',
  marcaLogoUrl: env.MARCA_LOGO_URL || '',
  suporteWhatsapp: (env.MARCA_SUPORTE || '').replace(/\D/g, ''),
  // venda de acesso
  vendasAtivas: ['1', 'true', 'on', 'yes'].includes(String(env.VENDAS_ATIVAS || '').toLowerCase()),
  planoNome: env.PLANO_NOME || 'Plano mensal',
  planoValor: Number(env.PLANO_VALOR || 97),
  planoDias: Number(env.PLANO_DIAS || 30),
  planoLimiteNumeros: Number(env.PLANO_LIMITE_NUMEROS || 2),
  diasTeste: Number(env.PLANO_DIAS_TESTE || 0),
  formaPagamento: env.ASAAS_FORMA || 'UNDEFINED',
  // Asaas
  asaasAmbiente: env.ASAAS_AMBIENTE === 'producao' ? 'producao' : 'sandbox',
  asaasApiKey: env.ASAAS_API_KEY || '',
  asaasWebhookToken: env.ASAAS_WEBHOOK_TOKEN || ''
}
const SECRETS = ['asaasApiKey', 'asaasWebhookToken']

function normalizePlataforma(input = {}, cur = PLATAFORMA_DEFAULT) {
  const out = { ...PLATAFORMA_DEFAULT, ...cur }
  const num = (v, min, max) => {
    const n = Number(String(v).replace(',', '.'))
    return Number.isFinite(n) ? Math.min(Math.max(n, min), max) : null
  }
  for (const [k, v] of Object.entries(input)) {
    if (!(k in PLATAFORMA_DEFAULT) || v === undefined) continue
    if (SECRETS.includes(k)) {
      // em branco = mantém o que já estava
      if (v !== '' && v !== null) out[k] = String(v).trim()
    } else if (k === 'vendasAtivas') out[k] = v === true || v === 'true' || v === 'on'
    else if (k === 'planoValor') out[k] = num(v, 0, 100_000) ?? out[k]
    else if (k === 'planoDias') out[k] = Math.round(num(v, 1, 3650) ?? out[k])
    else if (k === 'planoLimiteNumeros') out[k] = Math.round(num(v, 0, 1000) ?? out[k])
    else if (k === 'diasTeste') out[k] = Math.round(num(v, 0, 90) ?? out[k])
    else out[k] = String(v ?? '').trim()
  }
  if (!/^#[0-9a-f]{6}$/i.test(out.marcaCor)) out.marcaCor = PLATAFORMA_DEFAULT.marcaCor
  if (out.marcaLogoUrl && !/^https?:\/\//i.test(out.marcaLogoUrl)) throw httpError(400, 'o logo precisa ser um endereço que começa com https://')
  out.marcaNome = out.marcaNome.slice(0, 40) || 'Afiliado'
  out.suporteWhatsapp = out.suporteWhatsapp.replace(/\D/g, '')
  if (!FORMAS[out.formaPagamento]) out.formaPagamento = 'UNDEFINED'
  if (!['sandbox', 'producao'].includes(out.asaasAmbiente)) out.asaasAmbiente = 'sandbox'
  return out
}

// --- senha (scrypt com sal) ---

export async function hashSenha(senha) {
  const salt = randomBytes(16)
  const hash = await scrypt(String(senha), salt, 32)
  return `scrypt$${salt.toString('base64url')}$${hash.toString('base64url')}`
}

export async function confereSenha(senha, guardado) {
  const [alg, salt, hash] = String(guardado || '').split('$')
  if (alg !== 'scrypt' || !salt || !hash) return false
  const got = await scrypt(String(senha), Buffer.from(salt, 'base64url'), 32)
  const want = Buffer.from(hash, 'base64url')
  return got.length === want.length && timingSafeEqual(got, want)
}

const emailOk = e => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e)
const soDigitos = v => String(v || '').replace(/\D/g, '')

/** Cliente como sai da API (sem a senha). */
export function clienteView(c, extra = {}) {
  return {
    id: c.id,
    nome: c.nome,
    email: c.email,
    telefone: c.telefone,
    cpfCnpj: c.cpf_cnpj,
    status: c.status,
    situacao: situacao(c),
    pagoAte: c.pago_ate,
    diasRestantes: c.pago_ate ? Math.ceil((new Date(c.pago_ate).getTime() - Date.now()) / 86_400_000) : null,
    limiteNumeros: c.limite_numeros,
    obs: c.obs,
    ultimoLogin: c.ultimo_login,
    criadoEm: c.created_at,
    ...extra
  }
}

/** ativo | vencido | pendente (nunca pagou) | bloqueado */
export function situacao(c, now = Date.now()) {
  if (!c) return 'bloqueado'
  if (c.status === 'bloqueado') return 'bloqueado'
  if (!c.pago_ate) return 'pendente'
  return new Date(c.pago_ate).getTime() > now ? 'ativo' : 'vencido'
}

export class Clientes {
  constructor() {
    this.cache = new Map()
    this.plataforma = { ...PLATAFORMA_DEFAULT }
    this.manager = null
    this.fetch = globalThis.fetch
  }

  async init(manager) {
    this.manager = manager
    const { rows } = await query("SELECT value FROM aff_settings WHERE key = 'plataforma'")
    this.plataforma = normalizePlataforma(rows[0]?.value || {})
    // token do webhook: gerado uma vez se a stack não definiu
    if (!this.plataforma.asaasWebhookToken) await this.savePlataforma({ asaasWebhookToken: randomBytes(24).toString('hex') })
    await this.reload()
  }

  async reload() {
    const { rows } = await query('SELECT * FROM clientes')
    this.cache = new Map(rows.map(r => [r.id, r]))
  }

  get(id) {
    return this.cache.get(Number(id)) || null
  }

  /** O cliente pode usar o painel e as automações dele podem rodar? */
  ativo(id) {
    return situacao(this.get(id)) === 'ativo'
  }

  // --- marca e configuração da venda ---

  async savePlataforma(input) {
    this.plataforma = normalizePlataforma(input, this.plataforma)
    await query(
      `INSERT INTO aff_settings (key, value) VALUES ('plataforma', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [this.plataforma]
    )
    return this.plataformaView()
  }

  /** Para o dono da plataforma: tudo, com os segredos mascarados e o endereço do webhook. */
  plataformaView() {
    const p = { ...this.plataforma }
    for (const k of SECRETS) {
      p[`${k}Definido`] = !!p[k]
      p[k] = ''
    }
    // o token do webhook aparece inteiro: ele é colado no Asaas
    p.asaasWebhookToken = this.plataforma.asaasWebhookToken
    p.webhookUrl = config.publicUrl ? `${config.publicUrl.replace(/\/+$/, '')}/api/asaas/webhook` : '/api/asaas/webhook'
    p.formas = FORMAS
    p.paginaVenda = config.publicUrl ? `${config.publicUrl.replace(/\/+$/, '')}/assinar.html` : '/assinar.html'
    return p
  }

  /** O que qualquer visitante vê (tela de login e página de venda). */
  marca() {
    const p = this.plataforma
    return {
      nome: p.marcaNome,
      cor: p.marcaCor,
      logo: p.marcaLogoUrl || null,
      suporte: p.suporteWhatsapp || null,
      vendas: p.vendasAtivas && !!p.asaasApiKey,
      plano: { nome: p.planoNome, valor: p.planoValor, dias: p.planoDias, limiteNumeros: p.planoLimiteNumeros, diasTeste: p.diasTeste }
    }
  }

  asaas() {
    return new Asaas({ apiKey: this.plataforma.asaasApiKey, ambiente: this.plataforma.asaasAmbiente }, this.fetch)
  }

  // --- clientes ---

  numerosDe(id) {
    return this.manager ? this.manager.list().filter(i => i.clienteId === Number(id)) : []
  }

  limiteDe(c) {
    return c.limite_numeros ?? this.plataforma.planoLimiteNumeros
  }

  async list() {
    await this.reload()
    const { rows: pags } = await query(
      `SELECT cliente_id, sum(valor) FILTER (WHERE status = 'pago') AS total, max(pago_em) AS ultimo FROM pagamentos GROUP BY cliente_id`
    )
    const por = new Map(pags.map(p => [p.cliente_id, p]))
    return [...this.cache.values()]
      .sort((a, b) => b.id - a.id)
      .map(c => clienteView(c, {
        numeros: this.numerosDe(c.id).map(i => ({ name: i.name, status: i.status, phone: i.phone })),
        limite: this.limiteDe(c),
        totalPago: Number(por.get(c.id)?.total || 0),
        ultimoPagamento: por.get(c.id)?.ultimo || null
      }))
  }

  async create({ nome, email, senha, telefone, cpfCnpj, dias = 0, limiteNumeros = null, obs = null }) {
    nome = String(nome || '').trim().slice(0, 120)
    email = String(email || '').trim().toLowerCase()
    if (!nome) throw httpError(400, 'informe o nome')
    if (!emailOk(email)) throw httpError(400, 'e-mail inválido')
    if (String(senha || '').length < 8) throw httpError(400, 'a senha precisa de pelo menos 8 caracteres')
    if (email === config.panelUser.toLowerCase()) throw httpError(409, 'esse e-mail já está em uso')
    const doc = soDigitos(cpfCnpj)
    if (doc && doc.length !== 11 && doc.length !== 14) throw httpError(400, 'CPF ou CNPJ inválido')
    const d = Math.max(0, Math.round(Number(dias) || 0))
    try {
      const { rows } = await query(
        `INSERT INTO clientes (nome, email, senha_hash, telefone, cpf_cnpj, pago_ate, limite_numeros, obs)
         VALUES ($1, $2, $3, $4, $5, CASE WHEN $6::int > 0 THEN now() + make_interval(days => $6::int) END, $7, $8) RETURNING *`,
        [nome, email, await hashSenha(senha), soDigitos(telefone) || null, doc || null, d, limiteNumeros, obs]
      )
      this.cache.set(rows[0].id, rows[0])
      return rows[0]
    } catch (err) {
      if (err.code === '23505') throw httpError(409, 'já existe uma conta com esse e-mail')
      throw err
    }
  }

  async update(id, input = {}) {
    const c = this.get(id)
    if (!c) throw httpError(404, 'cliente não encontrado')
    const sets = []
    const params = [c.id]
    const set = (col, v) => {
      params.push(v)
      sets.push(`${col} = $${params.length}`)
    }
    if (input.nome !== undefined) set('nome', String(input.nome).trim().slice(0, 120) || c.nome)
    if (input.email !== undefined) {
      const e = String(input.email).trim().toLowerCase()
      if (!emailOk(e)) throw httpError(400, 'e-mail inválido')
      set('email', e)
    }
    if (input.telefone !== undefined) set('telefone', soDigitos(input.telefone) || null)
    if (input.cpfCnpj !== undefined) set('cpf_cnpj', soDigitos(input.cpfCnpj) || null)
    if (input.status !== undefined) {
      if (!['ativo', 'bloqueado'].includes(input.status)) throw httpError(400, 'status: ativo ou bloqueado')
      set('status', input.status)
    }
    if (input.limiteNumeros !== undefined) set('limite_numeros', input.limiteNumeros === null || input.limiteNumeros === '' ? null : Math.max(0, Math.round(Number(input.limiteNumeros) || 0)))
    if (input.obs !== undefined) set('obs', String(input.obs || '').slice(0, 1000) || null)
    if (input.pagoAte !== undefined) set('pago_ate', input.pagoAte ? new Date(input.pagoAte) : null)
    if (input.senha) {
      if (String(input.senha).length < 8) throw httpError(400, 'a senha precisa de pelo menos 8 caracteres')
      set('senha_hash', await hashSenha(input.senha))
    }
    if (!sets.length) return c
    try {
      const { rows } = await query(`UPDATE clientes SET ${sets.join(', ')}, updated_at = now() WHERE id = $1 RETURNING *`, params)
      this.cache.set(c.id, rows[0])
      return rows[0]
    } catch (err) {
      if (err.code === '23505') throw httpError(409, 'já existe uma conta com esse e-mail')
      throw err
    }
  }

  /** Soma dias de acesso a partir de hoje ou do fim do período atual (o que vier depois). */
  async addDias(id, dias) {
    const { rows } = await query(
      `UPDATE clientes SET pago_ate = GREATEST(COALESCE(pago_ate, now()), now()) + make_interval(days => $2::int), updated_at = now()
       WHERE id = $1 RETURNING *`,
      [Number(id), Math.round(Number(dias))]
    )
    if (!rows.length) throw httpError(404, 'cliente não encontrado')
    this.cache.set(rows[0].id, rows[0])
    return rows[0]
  }

  /** Apaga o cliente e os números dele (desloga do WhatsApp). */
  async remove(id, afiliados = null) {
    const c = this.get(id)
    if (!c) throw httpError(404, 'cliente não encontrado')
    for (const inst of this.numerosDe(c.id)) {
      await afiliados?.deleteAutomation(inst.name).catch(() => {})
      await this.manager.remove(inst)
    }
    await query("DELETE FROM aff_settings WHERE key LIKE $1", [`c${c.id}:%`])
    await query('DELETE FROM clientes WHERE id = $1', [c.id])
    this.cache.delete(c.id)
  }

  // --- login e sessão do cliente ---

  sign(c, data) {
    // trocar a senha do cliente (ou a API_KEY) derruba as sessões dele
    return createHmac('sha256', `cliente:${config.apiKey}:${c.senha_hash}`).update(data).digest('base64url')
  }

  session(c) {
    const exp = Date.now() + SESSION_DAYS * 86_400_000
    const data = `${c.id}.${exp}`
    return { token: `c1.${data}.${this.sign(c, data)}`, expira: new Date(exp).toISOString(), usuario: c.email, cliente: c.id }
  }

  async login(email, senha) {
    const e = String(email || '').trim().toLowerCase()
    const c = [...this.cache.values()].find(x => x.email === e)
    // confere mesmo sem achar, para o tempo de resposta não dizer se o e-mail existe
    const ok = await confereSenha(senha, c?.senha_hash || 'scrypt$AAAAAAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA')
    if (!c || !ok) return null
    if (c.status === 'bloqueado') throw httpError(403, 'esta conta foi bloqueada: fale com o suporte')
    query('UPDATE clientes SET ultimo_login = now() WHERE id = $1', [c.id]).catch(() => {})
    return this.session(c)
  }

  /** Token c1.<id>.<expira>.<assinatura> -> id do cliente (ou null). Bloqueado não entra. */
  checkSession(token) {
    const m = /^c1\.(\d+)\.(\d+)\.([\w-]+)$/.exec(String(token || ''))
    if (!m || Number(m[2]) < Date.now()) return null
    const c = this.get(m[1])
    if (!c || c.status === 'bloqueado') return null
    const want = Buffer.from(this.sign(c, `${m[1]}.${m[2]}`))
    const got = Buffer.from(m[3])
    return want.length === got.length && timingSafeEqual(want, got) ? c.id : null
  }

  // --- venda e cobrança ---

  /** Cadastro pela página de venda: cria a conta (com o teste grátis, se houver) e a primeira cobrança. */
  async signup(body = {}) {
    const p = this.plataforma
    if (!p.vendasAtivas || !p.asaasApiKey) throw httpError(403, 'as vendas estão fechadas no momento')
    const doc = soDigitos(body.cpfCnpj)
    if (doc.length !== 11 && doc.length !== 14) throw httpError(400, 'informe um CPF ou CNPJ válido (o Asaas exige para gerar a cobrança)')
    if (soDigitos(body.telefone).length < 10) throw httpError(400, 'informe o WhatsApp com DDD')
    const c = await this.create({ nome: body.nome, email: body.email, senha: body.senha, telefone: body.telefone, cpfCnpj: doc, dias: p.diasTeste })
    let cobranca = null
    try {
      cobranca = await this.cobrar(c.id)
    } catch (err) {
      // a conta fica criada: dá para pagar depois pelo painel
      logger.warn({ err: err.message, cliente: c.id }, 'falha ao gerar a cobrança do cadastro')
    }
    return { ...this.session(c), cobranca }
  }

  /** Gera (ou reaproveita, se ainda está aberta) a cobrança do próximo período. */
  async cobrar(id) {
    const c = this.get(id)
    if (!c) throw httpError(404, 'cliente não encontrado')
    const p = this.plataforma
    const { rows: abertas } = await query(
      `SELECT * FROM pagamentos WHERE cliente_id = $1 AND status = 'pendente' AND origem = 'asaas' AND link IS NOT NULL
         AND created_at > now() - interval '3 days' AND valor = $2 ORDER BY id DESC LIMIT 1`,
      [c.id, p.planoValor]
    )
    if (abertas[0]) return pagamentoView(abertas[0])
    if (!(p.planoValor > 0)) throw httpError(400, 'defina o valor do plano em Ajustes › Marca e venda')
    const asaas = this.asaas()
    let customer = c.asaas_customer_id
    if (!customer) {
      if (!c.cpf_cnpj) throw httpError(400, 'informe o CPF ou CNPJ em Assinatura para gerar a cobrança')
      const cu = await asaas.createCustomer({ nome: c.nome, email: c.email, cpfCnpj: c.cpf_cnpj, telefone: c.telefone, ref: `cliente:${c.id}` })
      customer = cu.id
      await query('UPDATE clientes SET asaas_customer_id = $2 WHERE id = $1', [c.id, customer])
      this.cache.set(c.id, { ...c, asaas_customer_id: customer })
    }
    const venc = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10)
    const { rows } = await query(
      `INSERT INTO pagamentos (cliente_id, valor, dias, status, vencimento, forma) VALUES ($1, $2, $3, 'pendente', $4, $5) RETURNING id`,
      [c.id, p.planoValor, p.planoDias, venc, p.formaPagamento]
    )
    const pid = rows[0].id
    const pay = await asaas.createPayment({
      customer,
      valor: p.planoValor,
      forma: p.formaPagamento,
      vencimento: venc,
      descricao: `${p.marcaNome} · ${p.planoNome} (${p.planoDias} dias)`,
      ref: `pagamento:${pid}`
    })
    const { rows: out } = await query('UPDATE pagamentos SET asaas_id = $2, link = $3 WHERE id = $1 RETURNING *', [pid, pay.id, pay.invoiceUrl])
    return pagamentoView(out[0])
  }

  async pagamentos(id, limit = 20) {
    const { rows } = await query('SELECT * FROM pagamentos WHERE cliente_id = $1 ORDER BY id DESC LIMIT $2', [Number(id), limit])
    return rows.map(pagamentoView)
  }

  /** Pagamento lançado à mão pelo dono (dinheiro, Pix direto): soma os dias na hora. */
  async pagamentoManual(id, { valor = 0, dias }) {
    const c = this.get(id)
    if (!c) throw httpError(404, 'cliente não encontrado')
    const d = Math.round(Number(dias) || this.plataforma.planoDias)
    if (d < 1) throw httpError(400, 'informe os dias')
    await query(
      `INSERT INTO pagamentos (cliente_id, valor, dias, status, origem, pago_em) VALUES ($1, $2, $3, 'pago', 'manual', now())`,
      [c.id, Number(valor) || 0, d]
    )
    return this.addDias(c.id, d)
  }

  /**
   * Aviso do Asaas. Só confia no token do cabeçalho "asaas-access-token" e, antes de liberar, confere o
   * pagamento direto na API do Asaas (um aviso forjado não libera nada).
   */
  async webhook(token, body = {}) {
    const want = Buffer.from(String(this.plataforma.asaasWebhookToken || ''))
    const got = Buffer.from(String(token || ''))
    if (!want.length || want.length !== got.length || !timingSafeEqual(want, got)) throw httpError(401, 'token do webhook inválido')
    const pay = body.payment
    if (!pay?.id) return { ok: true, ignorado: 'sem pagamento' }
    const { rows } = await query('SELECT * FROM pagamentos WHERE asaas_id = $1', [pay.id])
    let row = rows[0]
    if (!row) {
      // cobrança criada direto no Asaas com "pagamento:<id>" ou para um comprador já conhecido
      const ref = /^pagamento:(\d+)$/.exec(pay.externalReference || '')
      if (ref) row = (await query('SELECT * FROM pagamentos WHERE id = $1', [Number(ref[1])])).rows[0]
      if (!row) return { ok: true, ignorado: 'cobrança desconhecida' }
    }
    const evento = String(body.event || '')
    if (['PAYMENT_CONFIRMED', 'PAYMENT_RECEIVED'].includes(evento)) {
      const real = await this.asaas().getPayment(pay.id)
      if (!PAGO.includes(real.status)) return { ok: true, ignorado: `status no Asaas: ${real.status}` }
      // só libera uma vez por cobrança (o Asaas manda CONFIRMED e depois RECEIVED para o cartão)
      const { rowCount } = await query(
        `UPDATE pagamentos SET status = 'pago', pago_em = now(), forma = $2, asaas_id = $3 WHERE id = $1 AND status <> 'pago'`,
        [row.id, real.billingType || row.forma, pay.id]
      )
      if (rowCount) {
        const c = await this.addDias(row.cliente_id, row.dias)
        logger.info({ cliente: c.id, dias: row.dias, ate: c.pago_ate }, 'pagamento confirmado: acesso liberado')
        return { ok: true, liberado: true, pagoAte: c.pago_ate }
      }
      return { ok: true, repetido: true }
    }
    if (['PAYMENT_OVERDUE', 'PAYMENT_DELETED', 'PAYMENT_REFUNDED', 'PAYMENT_CHARGEBACK_REQUESTED'].includes(evento)) {
      const st = { PAYMENT_OVERDUE: 'vencido', PAYMENT_DELETED: 'cancelado', PAYMENT_REFUNDED: 'estornado', PAYMENT_CHARGEBACK_REQUESTED: 'contestado' }[evento]
      await query(`UPDATE pagamentos SET status = $2 WHERE id = $1 AND status <> 'pago'`, [row.id, st])
      // estorno ou contestação de algo já pago: tira os dias de volta
      if (['PAYMENT_REFUNDED', 'PAYMENT_CHARGEBACK_REQUESTED'].includes(evento) && row.status === 'pago') {
        await query(`UPDATE pagamentos SET status = $2 WHERE id = $1`, [row.id, st])
        await this.addDias(row.cliente_id, -row.dias)
      }
    }
    return { ok: true }
  }
}

export function pagamentoView(r) {
  return {
    id: Number(r.id),
    valor: Number(r.valor),
    dias: r.dias,
    status: r.status,
    forma: r.forma,
    link: r.link,
    vencimento: r.vencimento instanceof Date ? `${r.vencimento.getFullYear()}-${String(r.vencimento.getMonth() + 1).padStart(2, '0')}-${String(r.vencimento.getDate()).padStart(2, '0')}` : r.vencimento,
    origem: r.origem,
    pagoEm: r.pago_em,
    criadoEm: r.created_at
  }
}
