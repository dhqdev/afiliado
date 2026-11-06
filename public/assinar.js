// Página de venda do white label: mostra o plano, cria a conta e manda para o pagamento no Asaas.
/* global bolinho */
const $ = s => document.querySelector(s)
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const real = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })

try {
  const p = JSON.parse(localStorage.getItem('ballys.prefs') || '{}')
  if (p.theme && p.theme !== 'auto') document.documentElement.dataset.theme = p.theme
} catch {}

let marca = null

async function init() {
  try {
    marca = await (await fetch('/api/publico/marca')).json()
  } catch {
    marca = { nome: 'Afiliado', vendas: false }
  }
  const nome = marca.nome || 'Afiliado'
  document.title = `Criar conta · ${nome}`
  if (marca.cor && /^#[0-9a-f]{6}$/i.test(marca.cor)) {
    document.documentElement.style.setProperty('--violet', marca.cor)
    document.documentElement.style.setProperty('--accent', marca.cor)
  }
  if (marca.logo) {
    const img = $('[data-marca-logo]')
    img.src = marca.logo
    img.hidden = false
  } else $('#momo').innerHTML = bolinho('greeting', 96)
  $('#titulo').textContent = `Criar conta no ${nome}`
  if (!marca.vendas) {
    $('#fechado').hidden = false
    return
  }
  const pl = marca.plano
  $('#plano').hidden = false
  $('#plano').innerHTML = `<small class="muted">${esc(pl.nome)}</small>
    <b class="preco">${real(pl.valor)} <small class="muted">a cada ${pl.dias} dias</small></b>
    <ul>
      <li>Até ${pl.limiteNumeros} número${pl.limiteNumeros === 1 ? '' : 's'} de WhatsApp</li>
      <li>Links de Mercado Livre, Shopee e Amazon trocados pelos seus</li>
      <li>Postagem no ritmo humano, com horário e status do WhatsApp</li>
      ${pl.diasTeste ? `<li><b>${pl.diasTeste} dia${pl.diasTeste === 1 ? '' : 's'} grátis</b> para testar</li>` : ''}
    </ul>`
  if (pl.diasTeste) $('#btn').textContent = `Começar ${pl.diasTeste} dia${pl.diasTeste === 1 ? '' : 's'} grátis`
  $('#form').hidden = false
}

$('#form').addEventListener('submit', async e => {
  e.preventDefault()
  const btn = $('#btn')
  btn.disabled = true
  $('#erro').hidden = true
  try {
    const body = Object.fromEntries(new FormData(e.target))
    const res = await fetch('/api/publico/assinar', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
    const data = await res.json().catch(() => ({}))
    if (!res.ok) throw new Error(data.error || 'não deu para criar a conta')
    // já deixa logado no painel deste aparelho
    try { localStorage.setItem('ballys.apikey', data.token) } catch {}
    e.target.hidden = true
    $('#plano').hidden = true
    const link = data.cobranca?.link
    $('#sub').textContent = link
      ? 'Conta criada! Falta só o pagamento. Assim que ele for confirmado, o painel libera sozinho.'
      : 'Conta criada! Entre no painel para continuar.'
    $('#ok').hidden = false
    $('#ok').innerHTML = `${link ? `<a class="btn" href="${esc(link)}">Pagar agora</a>` : ''}
      <a class="btn ghost" href="/">${link && !marca.plano.diasTeste ? 'Já paguei: entrar no painel' : 'Entrar no painel'}</a>`
  } catch (err) {
    $('#erro').textContent = err.message
    $('#erro').hidden = false
  } finally {
    btn.disabled = false
  }
})

init()
