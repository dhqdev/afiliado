// Textos por IA pelo OpenRouter (um endereço só que dá acesso a vários modelos: GPT, Gemini, Claude, Llama...).
// Usado pela busca própria para escrever a legenda de cada oferta. Sem chave, a legenda sai de um modelo fixo.

export const OPENROUTER_URL = 'https://openrouter.ai/api/v1'
export const MODELO_PADRAO = 'openai/gpt-4o-mini'
// sugestões que aparecem no painel (qualquer modelo do openrouter.ai/models funciona)
export const MODELOS_SUGERIDOS = ['openai/gpt-4o-mini', 'google/gemini-2.5-flash', 'anthropic/claude-haiku-4.5', 'deepseek/deepseek-chat', 'meta-llama/llama-3.3-70b-instruct']

const LOJA_NOME = { mercadolivre: 'Mercado Livre', shopee: 'Shopee', amazon: 'Amazon' }

export const reais = v => (Number(v) > 0 ? Number(v).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }).replace(/\u00a0/g, ' ') : '')

/** Legenda sem IA: título, preço de/por, desconto e o link. */
export function legendaModelo(p, link) {
  const linhas = [`🔥 *${p.titulo}*`, '']
  if (p.precoAntigo > p.preco) linhas.push(`~De ${reais(p.precoAntigo)}~`)
  if (p.preco) linhas.push(`*Por ${reais(p.preco)}*${p.desconto ? ` (${p.desconto}% OFF)` : ''}`)
  linhas.push('', `🛒 ${LOJA_NOME[p.loja] || p.loja}`)
  return `${linhas.join('\n').trim()}\n\n👉 ${link}`
}

/** O que a IA recebe: só fatos do produto (ela não inventa preço nem link). */
export function promptDaOferta(p, instrucoes = '') {
  const fatos = {
    produto: p.titulo,
    loja: LOJA_NOME[p.loja] || p.loja,
    preco: reais(p.preco) || null,
    precoAntes: p.precoAntigo > p.preco ? reais(p.precoAntigo) : null,
    desconto: p.desconto ? `${p.desconto}%` : null,
    avaliacao: p.avaliacao || null,
    vendidos: p.vendas || null,
    frete: p.freteGratis ? 'frete grátis' : null
  }
  const system = [
    'Você escreve legendas de ofertas para um grupo de promoções no WhatsApp, em português do Brasil.',
    'Use a formatação do WhatsApp: *negrito* e ~riscado~. Nada de markdown com # ou **.',
    'Curta: de 3 a 7 linhas. No máximo 3 emojis no texto todo.',
    'Use só os fatos recebidos. Não invente preço, cupom, prazo, estoque nem característica que não esteja no nome do produto.',
    'Se houver preço antigo, mostre "De" riscado e "Por" em negrito.',
    'Não escreva link nem endereço de site: o link é colocado depois, no fim.',
    'Responda só com a legenda, sem comentários.'
  ].join('\n')
  const extra = String(instrucoes || '').trim()
  const user = `${extra ? `Instruções do dono do grupo (siga se não contrariar as regras): ${extra}\n\n` : ''}Oferta:\n${JSON.stringify(fatos, null, 2)}`
  return [{ role: 'system', content: system }, { role: 'user', content: user }]
}

/** Limpa o que a IA devolveu: sem links (só o nosso entra), sem aspas em volta, sem ** de markdown. */
export function limpaTextoIa(txt) {
  return String(txt || '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\*\*(.+?)\*\*/g, '*$1*')
    .replace(/^["'`]+|["'`]+$/g, '')
    .replace(/[ \t]+$/gm, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, 1200)
}

export class OpenRouter {
  constructor({ chave, modelo, fetchImpl = fetch, publicUrl = '' } = {}) {
    this.chave = chave
    this.modelo = modelo || MODELO_PADRAO
    this.fetch = fetchImpl
    this.publicUrl = publicUrl
  }

  headers() {
    if (!this.chave) throw new Error('falta a chave do OpenRouter (Automação › Textos por IA)')
    return {
      Authorization: `Bearer ${this.chave}`,
      'Content-Type': 'application/json',
      // opcionais: aparecem no painel do OpenRouter como origem do uso
      ...(this.publicUrl ? { 'HTTP-Referer': this.publicUrl } : {}),
      'X-Title': 'Afiliado'
    }
  }

  async request(path, opts) {
    try {
      return await this.fetch(`${OPENROUTER_URL}${path}`, opts)
    } catch (err) {
      throw new Error(`não consegui falar com o OpenRouter (${err.name === 'TimeoutError' ? 'demorou demais' : err.message})`, { cause: err })
    }
  }

  async chat(messages, { maxTokens = 400, temperature = 0.8 } = {}) {
    const res = await this.request('/chat/completions', {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({ model: this.modelo, messages, max_tokens: maxTokens, temperature }),
      signal: AbortSignal.timeout(45_000)
    })
    const out = await res.json().catch(() => ({}))
    if (!res.ok || out.error) {
      const msg = out.error?.message || `respondeu ${res.status}`
      if (res.status === 401) throw new Error('o OpenRouter recusou a chave (confira se colou inteira)')
      if (res.status === 402) throw new Error('a conta do OpenRouter está sem crédito')
      throw new Error(`OpenRouter: ${msg}`)
    }
    const txt = out.choices?.[0]?.message?.content
    if (!txt) throw new Error('o OpenRouter não devolveu texto')
    return { texto: txt, modelo: out.model || this.modelo, tokens: out.usage?.total_tokens || null }
  }

  /** Confere a chave: limite e quanto já gastou (GET /key). */
  async conta() {
    const res = await this.request('/key', { headers: this.headers(), signal: AbortSignal.timeout(15_000) })
    const out = await res.json().catch(() => ({}))
    if (res.status === 401) throw new Error('o OpenRouter recusou a chave (confira se colou inteira)')
    if (!res.ok) throw new Error(`OpenRouter respondeu ${res.status}`)
    const d = out.data || {}
    return { nome: d.label || null, gastoUsd: d.usage ?? null, limiteUsd: d.limit ?? null, gratis: !!d.is_free_tier }
  }

  /** Legenda da oferta: texto da IA + o link no fim. */
  async legenda(p, link, instrucoes) {
    const r = await this.chat(promptDaOferta(p, instrucoes))
    const texto = limpaTextoIa(r.texto)
    if (!texto) throw new Error('a IA devolveu texto vazio')
    return { legenda: `${texto}\n\n👉 ${link}`, modelo: r.modelo }
  }
}
