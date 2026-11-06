// Cliente da API do Asaas (v3): cadastra o comprador e gera a cobrança. O comprador paga pela página do
// Asaas (Pix, boleto ou cartão) e o Asaas avisa o painel pelo webhook /api/asaas/webhook.
// Documentação: https://docs.asaas.com/reference
const BASE = {
  producao: 'https://api.asaas.com/v3',
  sandbox: 'https://api-sandbox.asaas.com/v3'
}

const httpError = (status, message) => Object.assign(new Error(message), { status })

export const FORMAS = {
  UNDEFINED: 'O comprador escolhe (Pix, boleto ou cartão)',
  PIX: 'Só Pix',
  BOLETO: 'Só boleto',
  CREDIT_CARD: 'Só cartão de crédito'
}

/** Pagamento confirmado no Asaas (cartão aprovado ou Pix/boleto compensado). */
export const PAGO = ['CONFIRMED', 'RECEIVED', 'RECEIVED_IN_CASH']

export class Asaas {
  constructor({ apiKey, ambiente = 'sandbox' }, fetchFn = globalThis.fetch) {
    this.apiKey = apiKey
    this.base = BASE[ambiente] || BASE.sandbox
    this.fetch = fetchFn
  }

  async req(method, path, body) {
    if (!this.apiKey) throw httpError(400, 'a chave da API do Asaas não foi definida (Ajustes › Venda)')
    const res = await this.fetch(`${this.base}${path}`, {
      method,
      headers: { 'content-type': 'application/json', access_token: this.apiKey, 'user-agent': 'afiliado-plataforma' },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(20_000)
    })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) {
      const msg = data?.errors?.map(e => e.description).join('; ') || `Asaas respondeu ${res.status}`
      throw httpError(res.status === 401 ? 400 : 502, `Asaas: ${msg}`)
    }
    return data
  }

  /** Cadastra o comprador (o Asaas exige nome e CPF/CNPJ para gerar cobrança). */
  createCustomer({ nome, email, cpfCnpj, telefone, ref }) {
    return this.req('POST', '/customers', {
      name: nome,
      email,
      cpfCnpj: String(cpfCnpj || '').replace(/\D/g, ''),
      mobilePhone: String(telefone || '').replace(/\D/g, '') || undefined,
      externalReference: ref,
      notificationDisabled: false
    })
  }

  /** Cobrança avulsa: devolve { id, invoiceUrl, status, dueDate, value }. */
  createPayment({ customer, valor, forma = 'UNDEFINED', vencimento, descricao, ref }) {
    return this.req('POST', '/payments', {
      customer,
      billingType: FORMAS[forma] ? forma : 'UNDEFINED',
      value: Number(valor),
      dueDate: vencimento,
      description: descricao,
      externalReference: ref
    })
  }

  getPayment(id) {
    return this.req('GET', `/payments/${encodeURIComponent(id)}`)
  }

  /** Confere a chave: lê o saldo (não mexe em nada). */
  async check() {
    const b = await this.req('GET', '/finance/balance')
    return { ok: true, saldo: b.balance ?? null }
  }
}
