// Conferência dos cookies das contas de afiliado antes de gravar: um cookie errado
// derrubaria a geração de links inteira (o fluxo usa esses cookies para criar os links).

export const LOJAS = {
  mercadolivre: 'Mercado Livre',
  shopee: 'Shopee',
  amazon: 'Amazon'
}

/** Normaliza o nome da loja vindo do fluxo, do painel ou de versões antigas ("MERCADO LIVRE"). */
export function lojaKey(v) {
  const s = String(v || '').toLowerCase().replace(/[^a-z]/g, '')
  if (s.startsWith('mercado') || s === 'ml') return 'mercadolivre'
  if (s.startsWith('shopee')) return 'shopee'
  if (s.startsWith('amazon') || s === 'amz') return 'amazon'
  return null
}

const fmtData = ms => new Date(ms).toISOString().slice(0, 10).split('-').reverse().join('/')

/** Validade do cookie do Mercado Livre: vem no JWT do nsa_rotok. */
export function validadeMercadoLivre(cookie) {
  const m = String(cookie || '').match(/nsa_rotok=([^;]+)/)
  if (!m) return null
  try {
    const part = m[1].split('.')[1].replace(/-/g, '+').replace(/_/g, '/')
    const payload = JSON.parse(Buffer.from(part, 'base64').toString('utf8'))
    return payload?.exp ? payload.exp * 1000 : null
  } catch {
    return null
  }
}

/**
 * Confere um cookie colado no painel.
 * Devolve { ok: true, loja, cookie, validadeMs?, mensagem } ou { ok: false, mensagem }.
 */
export function confereCookie(lojaInput, texto, agora = Date.now()) {
  const loja = lojaKey(lojaInput)
  const cookie = String(texto || '').trim().replace(/^cookie:\s*/i, '')
  if (!cookie) return { ok: false, mensagem: 'O cookie veio vazio.' }

  if (loja === 'mercadolivre') {
    if (!/nsa_rotok=/.test(cookie) || !/ssid=/.test(cookie)) {
      return { ok: false, mensagem: 'Isso não parece o cookie de uma conta logada no Mercado Livre (faltou nsa_rotok e/ou ssid). Copie o cookie inteiro com a conta logada.' }
    }
    const validadeMs = validadeMercadoLivre(cookie)
    if (validadeMs && validadeMs <= agora) return { ok: false, mensagem: `Esse cookie já venceu (em ${fmtData(validadeMs)}). Pegue um novo no navegador.` }
    const dias = validadeMs ? Math.round((validadeMs - agora) / 86_400_000) : null
    return {
      ok: true,
      loja,
      cookie,
      validadeMs,
      mensagem: dias !== null ? `Vale até ${fmtData(validadeMs)} (${dias} dias).` : 'Aceito, mas não consegui ler a validade.'
    }
  }

  if (loja === 'amazon') {
    // cookie de visitante não tem os tokens de sessão: o SiteStripe devolveria a página de login
    const faltando = ['session-token', 'at-acbbr', 'ubid-acbbr', 'session-id'].filter(c => !new RegExp(`(^|[;\\s])${c}=`).test(cookie))
    if (faltando.length) return { ok: false, mensagem: `Isso não parece o cookie de uma conta logada na amazon.com.br. Faltou: ${faltando.join(', ')}.` }
    return { ok: true, loja, cookie, validadeMs: null, mensagem: 'A Amazon não informa a validade. Se o encurtador começar a falhar, cole um novo.' }
  }

  return { ok: false, mensagem: 'Escolha Mercado Livre ou Amazon.' }
}
