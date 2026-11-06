// White label: marca do painel, Clientes (dono da plataforma), Marca e venda (dono) e Assinatura (cliente).
// Usa os ajudantes do app.js (api, esc, icon, hint, toast, openModal...), carregado depois deste arquivo.
/* global $, api, esc, hint, icon, toast, openModal, closeModal, copy, onSubmit, bolinho, setSession */
/* exported applyMarca, renderClientes, renderVenda, renderAssinatura, marcaAtual */

let marcaAtual = null

/** Aplica nome, cor e logo da marca (vem de /api/publico/marca e do login). */
function applyMarca(m) {
  if (!m) return
  marcaAtual = m
  const d = document.documentElement
  if (m.cor && /^#[0-9a-f]{6}$/i.test(m.cor) && m.cor.toLowerCase() !== '#6510e0') {
    d.style.setProperty('--violet', m.cor)
    d.style.setProperty('--accent', m.cor)
  } else {
    d.style.removeProperty('--violet')
    d.style.removeProperty('--accent')
  }
  const nome = m.nome || 'Afiliado'
  document.title = nome
  document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', nome)
  const brand = $('#brand-name')
  if (brand) brand.textContent = nome
  for (const el of document.querySelectorAll('[data-marca-logo]')) {
    el.hidden = !m.logo
    if (m.logo) el.src = m.logo
  }
  const t = $('#login-title')
  if (t) t.textContent = nome === 'Afiliado' ? 'Oi, eu sou o Bolinho' : `Entrar no ${nome}`
  const sub = $('#login-sub')
  if (sub) sub.textContent = nome === 'Afiliado'
    ? 'Cuido das suas ofertas e dos seus números de WhatsApp. Entre com o seu usuário (ou e-mail) e a senha.'
    : 'Entre com o seu e-mail e a senha.'
  const cad = $('#login-signup')
  if (cad) cad.hidden = !m.vendas
}

const real = v => Number(v || 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })
const dia = d => (d ? new Date(d).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—')
const SIT = {
  ativo: ['Em dia', 'ok'],
  vencido: ['Vencido', 'bad'],
  pendente: ['Aguardando pagamento', 'warn'],
  bloqueado: ['Bloqueado', 'muted']
}
const sitBadge = s => {
  const [l, c] = SIT[s] || [s, 'muted']
  return `<span class="badge b-${c}">${l}</span>`
}
const PAG = { pendente: ['Aberto', 'warn'], pago: ['Pago', 'ok'], vencido: ['Vencido', 'bad'], cancelado: ['Cancelado', 'muted'], estornado: ['Estornado', 'bad'], contestado: ['Contestado', 'bad'] }
const pagBadge = s => {
  const [l, c] = PAG[s] || [s, 'muted']
  return `<span class="badge b-${c}">${l}</span>`
}

// --- Clientes (dono da plataforma) ---

async function renderClientes() {
  $('#view').innerHTML = `<section class="view">
    <div class="view-head"><div><h1>Clientes</h1><p class="muted">Quem comprou acesso. Cada cliente entra com o e-mail dele e vê só os números, ofertas e contas de afiliado dele.</p></div>
      <div class="head-actions"><a class="btn ghost small" href="#/venda">${icon('gear')}Marca e venda</a><button class="small" id="cl-new">${icon('plus')}Novo cliente</button></div></div>
    <div class="kpis" id="cl-kpis"></div>
    <div class="card" style="padding:0"><div id="cl-list"><p class="muted pad">Carregando…</p></div></div>
  </section>`
  $('#cl-new').addEventListener('click', () => openNovoCliente())
  await paintClientes()
}

async function paintClientes() {
  const list = await api('/clientes')
  const n = s => list.filter(c => c.situacao === s).length
  const mrr = list.filter(c => c.situacao === 'ativo').length * (marcaAtual?.plano?.valor || 0)
  $('#cl-kpis').innerHTML = [
    ['Em dia', n('ativo')], ['Vencidos', n('vencido')], ['Aguardando', n('pendente')], ['Receita do mês (estimada)', real(mrr)]
  ].map(([l, v]) => `<div class="kpi"><small>${l}</small><b>${v}</b><span></span></div>`).join('')
  const box = $('#cl-list')
  if (!list.length) {
    box.innerHTML = `<div class="empty" style="border:0">${bolinho('thinking', 64)}<p><b>Nenhum cliente ainda.</b></p>
      <p class="muted">Crie um aqui ou ligue a venda em <a href="#/venda">Marca e venda</a> e divulgue a página de cadastro.</p></div>`
    return
  }
  box.innerHTML = list.map(c => `<div class="list-row" data-id="${c.id}">
      <span class="grow" style="flex:1;min-width:0"><b>${esc(c.nome)}</b><small class="muted">${esc(c.email)} · ${c.numeros.length}/${c.limite} número${c.limite === 1 ? '' : 's'}${c.pagoAte ? ` · até ${dia(c.pagoAte)}` : ''}</small></span>
      ${sitBadge(c.situacao)}
      <button class="ghost small" data-act="abrir">Abrir</button>
    </div>`).join('')
  box.onclick = e => {
    const row = e.target.closest('[data-id]')
    if (!row) return
    const c = list.find(x => x.id === Number(row.dataset.id))
    if (c) openCliente(c)
  }
}

function openNovoCliente() {
  openModal('Novo cliente', `<form id="nc-form">
    <label class="field"><span>Nome *</span><input name="nome" required></label>
    <label class="field"><span>E-mail *</span><input name="email" type="email" required autocapitalize="off">${hint('É o login dele no painel.')}</label>
    <label class="field"><span>Senha inicial *</span><input name="senha" minlength="8" required autocomplete="new-password">${hint('Mínimo de 8 caracteres. Ele troca depois em Assinatura.')}</label>
    <label class="field"><span>WhatsApp</span><input name="telefone" inputmode="tel" placeholder="11999990000"></label>
    <label class="field"><span>CPF ou CNPJ</span><input name="cpfCnpj" inputmode="numeric">${hint('Precisa para gerar cobrança pelo Asaas. Pode deixar em branco se ele paga por fora.')}</label>
    <label class="field"><span>Dias liberados agora</span><input name="dias" type="number" min="0" value="${marcaAtual?.plano?.dias || 30}">${hint('0 = a conta fica aguardando pagamento.')}</label>
    <label class="field"><span>Limite de números</span><input name="limiteNumeros" type="number" min="0" placeholder="padrão do plano (${marcaAtual?.plano?.limiteNumeros ?? 2})"></label>
    <div class="row-end"><button type="submit">Criar cliente</button></div>
  </form>`)
  onSubmit($('#nc-form'), async () => {
    const f = Object.fromEntries(new FormData($('#nc-form')))
    if (f.limiteNumeros === '') delete f.limiteNumeros
    await api('/clientes', { method: 'POST', body: f })
    closeModal()
    toast('Cliente criado')
    paintClientes()
  })
}

async function openCliente(c) {
  openModal(c.nome, `<div class="stack" style="display:flex;flex-direction:column;gap:14px">
    <div class="row-end" style="justify-content:flex-start">${sitBadge(c.situacao)}<span class="muted">${c.pagoAte ? `acesso até <b>${dia(c.pagoAte)}</b>${c.diasRestantes > 0 ? ` (${c.diasRestantes} dias)` : ''}` : 'nunca pagou'}</span></div>
    <div class="kv"><small>Login</small>${esc(c.email)}</div>
    <div class="kv"><small>WhatsApp · CPF/CNPJ</small>${esc(c.telefone || '—')} · ${esc(c.cpfCnpj || '—')}</div>
    <div class="kv"><small>Números</small>${c.numeros.length ? c.numeros.map(n => `${esc(n.name)} (${esc(n.status)})`).join(', ') : 'nenhum'} · limite ${c.limite}</div>
    <div class="kv"><small>Total pago</small>${real(c.totalPago)}</div>
    <div class="row-end" style="justify-content:flex-start">
      <button class="small" data-a="dias30">+${marcaAtual?.plano?.dias || 30} dias</button>
      <button class="ghost small" data-a="manual">Lançar pagamento</button>
      <button class="ghost small" data-a="link">Gerar link de pagamento</button>
      <button class="ghost small" data-a="entrar">Entrar como ele</button>
    </div>
    <form id="cl-edit">
      <label class="field"><span>Limite de números</span><input name="limiteNumeros" type="number" min="0" value="${c.limiteNumeros ?? ''}" placeholder="padrão do plano">${hint('Vazio = o limite do plano (Marca e venda).')}</label>
      <label class="field"><span>Nova senha</span><input name="senha" minlength="8" autocomplete="new-password" placeholder="vazio = manter">${hint('Trocar a senha desconecta o cliente de todos os aparelhos.')}</label>
      <label class="field"><span>Anotações</span><textarea name="obs" rows="2">${esc(c.obs || '')}</textarea></label>
      <div class="row-end"><button class="danger small" type="button" data-a="excluir">Excluir</button>
        <button class="ghost small" type="button" data-a="bloquear">${c.status === 'bloqueado' ? 'Desbloquear' : 'Bloquear'}</button>
        <button type="submit" class="small">Salvar</button></div>
    </form>
    <div><b>Pagamentos</b><div id="cl-pags" class="muted">Carregando…</div></div>
  </div>`)
  const body = $('#modal-body')
  const reload = async msg => {
    if (msg) toast(msg)
    const list = await api('/clientes')
    const nc = list.find(x => x.id === c.id)
    paintClientes()
    if (nc) openCliente(nc)
    else closeModal()
  }
  api(`/clientes/${c.id}/pagamentos`).then(p => {
    $('#cl-pags').innerHTML = p.length
      ? `<table class="tbl"><thead><tr><th>Data</th><th>Valor</th><th>Dias</th><th>Status</th></tr></thead><tbody>${p.map(x => `<tr><td>${dia(x.pagoEm || x.criadoEm)}${x.origem === 'manual' ? ' <small class="muted">manual</small>' : ''}</td><td>${real(x.valor)}</td><td>${x.dias}</td><td>${x.link && x.status === 'pendente' ? `<a href="${esc(x.link)}" target="_blank" rel="noopener">${pagBadge(x.status)}</a>` : pagBadge(x.status)}</td></tr>`).join('')}</tbody></table>`
      : 'Nenhum ainda.'
  }).catch(() => {})
  onSubmit($('#cl-edit'), async () => {
    const f = Object.fromEntries(new FormData($('#cl-edit')))
    if (!f.senha) delete f.senha
    await api(`/clientes/${c.id}`, { method: 'PUT', body: f })
    reload('Salvo')
  })
  body.querySelectorAll('[data-a]').forEach(b => b.addEventListener('click', async () => {
    const a = b.dataset.a
    b.disabled = true
    try {
      if (a === 'dias30') {
        await api(`/clientes/${c.id}/dias`, { method: 'POST', body: { dias: marcaAtual?.plano?.dias || 30 } })
        return reload('Dias somados')
      }
      if (a === 'manual') {
        const valor = prompt('Valor recebido (R$)', String(marcaAtual?.plano?.valor || ''))
        if (valor === null) return
        const dias = prompt('Quantos dias liberar?', String(marcaAtual?.plano?.dias || 30))
        if (dias === null) return
        await api(`/clientes/${c.id}/pagamento`, { method: 'POST', body: { valor: Number(String(valor).replace(',', '.')), dias: Number(dias) } })
        return reload('Pagamento lançado')
      }
      if (a === 'link') {
        const p = await api(`/clientes/${c.id}/cobrar`, { method: 'POST' })
        await copy(p.link, 'Link de pagamento copiado')
        return
      }
      if (a === 'entrar') {
        if (!confirm(`Abrir o painel como ${c.nome}? Você sai da sua conta neste aparelho (entre de novo depois).`)) return
        const s = await api(`/clientes/${c.id}/entrar`, { method: 'POST' })
        setSession(s.token)
        return
      }
      if (a === 'bloquear') {
        await api(`/clientes/${c.id}`, { method: 'PUT', body: { status: c.status === 'bloqueado' ? 'ativo' : 'bloqueado' } })
        return reload(c.status === 'bloqueado' ? 'Desbloqueado' : 'Bloqueado')
      }
      if (a === 'excluir') {
        if (!confirm(`Excluir ${c.nome}? Os números dele são deslogados e apagados, junto com automações e ofertas. Não tem volta.`)) return
        await api(`/clientes/${c.id}`, { method: 'DELETE' })
        closeModal()
        toast('Cliente excluído')
        paintClientes()
      }
    } catch (err) {
      toast(err.message)
    } finally {
      b.disabled = false
    }
  }))
}

// --- Marca e venda (dono da plataforma) ---

async function renderVenda() {
  const p = await api('/plataforma')
  const formas = Object.entries(p.formas).map(([k, l]) => `<option value="${k}" ${p.formaPagamento === k ? 'selected' : ''}>${esc(l)}</option>`).join('')
  $('#view').innerHTML = `<section class="view narrow">
    <div class="view-head"><div><h1>Marca e venda</h1><p class="muted">O nome e a cor que os clientes veem, o plano que você vende e a conta do Asaas que recebe. Salva quando você clica em Salvar.</p></div></div>
    <form id="vd-form" class="settings">
      <div class="set"><div class="set-head"><b>Marca</b></div>
        <label class="field"><span>Nome do painel</span><input name="marcaNome" value="${esc(p.marcaNome)}" maxlength="40">${hint('Aparece no topo, no título da aba, no login e na página de cadastro. Ex.: "Achadinhos Pro".')}</label>
        <label class="field"><span>Cor principal</span><input name="marcaCor" type="color" value="${esc(p.marcaCor)}">${hint('Botões, item ativo do menu e destaques. O roxo do Bolinho é #6510e0.')}</label>
        <label class="field"><span>Logo (endereço da imagem)</span><input name="marcaLogoUrl" type="url" value="${esc(p.marcaLogoUrl)}" placeholder="https://seusite.com/logo.png">${hint('Opcional. Uma imagem PNG ou SVG quadrada, hospedada em https. Aparece ao lado do nome. Vazio = só o Bolinho.')}</label>
        <label class="field"><span>WhatsApp do suporte</span><input name="suporteWhatsapp" inputmode="tel" value="${esc(p.suporteWhatsapp)}" placeholder="5511999990000">${hint('Com DDI e DDD, só números. Vira o botão "Falar com o suporte" para os clientes.')}</label>
      </div>
      <div class="set"><div class="set-head"><b>Plano</b><label class="trow" style="padding:0;border:0"><span class="trow-text"><b>Vendas abertas</b></span><input type="checkbox" class="switch" name="vendasAtivas" ${p.vendasAtivas ? 'checked' : ''}></label></div>
        ${hint(`Aberto: qualquer pessoa cria a conta pela página de cadastro e paga pelo Asaas. Página: <a href="${esc(p.paginaVenda)}" target="_blank" rel="noopener">${esc(p.paginaVenda)}</a>`)}
        <label class="field"><span>Nome do plano</span><input name="planoNome" value="${esc(p.planoNome)}">${hint('Aparece na página de cadastro e na descrição da cobrança.')}</label>
        <label class="field"><span>Valor (R$)</span><input name="planoValor" inputmode="decimal" value="${esc(String(p.planoValor).replace('.', ','))}">${hint('Quanto o cliente paga a cada período. O Asaas cobra a taxa dele em cima disso (veja a taxa de Pix, boleto e cartão na sua conta).')}</label>
        <label class="field"><span>Dias de acesso por pagamento</span><input name="planoDias" type="number" min="1" value="${p.planoDias}">${hint('Cada pagamento confirmado soma estes dias. Pagou antes de vencer? Soma a partir do fim do período atual, ninguém perde dias.')}</label>
        <label class="field"><span>Números de WhatsApp por cliente</span><input name="planoLimiteNumeros" type="number" min="0" value="${p.planoLimiteNumeros}">${hint('Quantos números cada cliente pode conectar. Dá para mudar de um cliente só em Clientes.')}</label>
        <label class="field"><span>Dias grátis no cadastro</span><input name="diasTeste" type="number" min="0" value="${p.diasTeste}">${hint('0 = só libera depois do primeiro pagamento. Ex.: 3 = ele usa 3 dias antes de pagar.')}</label>
        <label class="field"><span>Forma de pagamento</span><select name="formaPagamento">${formas}</select>${hint('"O comprador escolhe" mostra Pix, boleto e cartão na página do Asaas. Pix libera em segundos; boleto leva até 3 dias úteis.')}</label>
      </div>
      <div class="set"><div class="set-head"><b>Asaas</b><button type="button" class="ghost small" id="vd-test">Testar a chave</button></div>
        <label class="field"><span>Ambiente</span><select name="asaasAmbiente"><option value="sandbox" ${p.asaasAmbiente === 'sandbox' ? 'selected' : ''}>Sandbox (testes, dinheiro de mentira)</option><option value="producao" ${p.asaasAmbiente === 'producao' ? 'selected' : ''}>Produção (cobra de verdade)</option></select>${hint('Comece no sandbox (conta em sandbox.asaas.com) e troque para produção quando o teste passar. A chave de um ambiente não vale no outro.')}</label>
        <label class="field"><span>Chave da API</span><input name="asaasApiKey" type="password" autocomplete="new-password" placeholder="${p.asaasApiKeyDefinido ? '•••••••• salva (vazio = manter)' : '$aact_...'}">${hint('No Asaas: Integrações › Chaves de API › Gerar chave. Começa com <code>$aact_</code>. Fica só no seu servidor.')}</label>
        <div class="kv"><small>URL do webhook (cole no Asaas)</small><span><code>${esc(p.webhookUrl)}</code> <button type="button" class="ghost small" data-copy="${esc(p.webhookUrl)}">${icon('copy')}Copiar</button></span></div>
        <div class="kv"><small>Token de autenticação do webhook (cole no Asaas)</small><span><code>${esc(p.asaasWebhookToken)}</code> <button type="button" class="ghost small" data-copy="${esc(p.asaasWebhookToken)}">${icon('copy')}Copiar</button></span></div>
        ${hint('No Asaas: Integrações › Webhooks › Adicionar. Cole a URL e o token acima, versão da API v3, tipo de envio "Sequencial", e marque os eventos de cobrança: <b>Cobrança confirmada</b> (PAYMENT_CONFIRMED), <b>Cobrança recebida</b> (PAYMENT_RECEIVED), <b>Cobrança vencida</b>, <b>Cobrança removida</b> e <b>Cobrança estornada</b>. O painel confere cada aviso direto na API do Asaas antes de liberar.')}
        ${p.webhookUrl.startsWith('/') ? '<p class="warn-box">Defina PUBLIC_URL na stack (ex.: https://painel.seudominio.com) para a URL do webhook sair completa.</p>' : ''}
      </div>
      <div class="row-end"><button type="submit">Salvar</button></div>
    </form>
  </section>`
  const form = $('#vd-form')
  form.addEventListener('click', e => {
    const b = e.target.closest('[data-copy]')
    if (b) copy(b.dataset.copy)
  })
  $('#vd-test').addEventListener('click', async e => {
    e.target.disabled = true
    try {
      const r = await api('/plataforma/asaas/testar', { method: 'POST' })
      toast(`Chave funcionando${r.saldo !== null ? ` · saldo ${real(r.saldo)}` : ''}`)
    } catch (err) {
      toast(err.message)
    } finally {
      e.target.disabled = false
    }
  })
  onSubmit(form, async () => {
    const f = Object.fromEntries(new FormData(form))
    f.vendasAtivas = form.elements.vendasAtivas.checked
    const out = await api('/plataforma', { method: 'PUT', body: f })
    applyMarca({ ...marcaAtual, nome: out.marcaNome, cor: out.marcaCor, logo: out.marcaLogoUrl || null, suporte: out.suporteWhatsapp, plano: { nome: out.planoNome, valor: out.planoValor, dias: out.planoDias, limiteNumeros: out.planoLimiteNumeros, diasTeste: out.diasTeste } })
    toast('Salvo')
    renderVenda()
  })
}

// --- Assinatura (cliente) ---

async function renderAssinatura() {
  const c = await api('/conta')
  const sup = c.marca?.suporte
  const vencido = c.situacao !== 'ativo'
  $('#view').innerHTML = `<section class="view narrow">
    <div class="view-head"><div><h1>Assinatura</h1><p class="muted">O seu plano, os pagamentos e os seus dados.</p></div></div>
    <div class="settings">
      ${vencido ? `<div class="momo-say">${bolinho('alerta', 46)}<p>${c.situacao === 'pendente' ? 'Falta o primeiro pagamento para liberar o painel.' : 'Sua assinatura venceu. Os números continuam conectados, mas nada é postado até pagar.'} O acesso libera sozinho assim que o pagamento for confirmado.</p></div>` : ''}
      <div class="set"><div class="set-head"><b>${esc(c.marca?.plano?.nome || 'Plano')}</b>${sitBadge(c.situacao)}</div>
        <div class="kv"><small>Valor</small>${real(c.marca?.plano?.valor)} a cada ${c.marca?.plano?.dias || 30} dias</div>
        <div class="kv"><small>Acesso até</small>${c.pagoAte ? `${dia(c.pagoAte)}${c.diasRestantes > 0 ? ` · faltam ${c.diasRestantes} dias` : ''}` : '—'}</div>
        <div class="kv"><small>Números</small>${c.numeros} de ${c.limite}</div>
        <div class="row-end" style="justify-content:flex-start">
          ${c.podePagar ? `<button id="as-pagar">${icon('zap')}${vencido ? 'Pagar e liberar' : 'Pagar o próximo período'}</button>` : ''}
          ${sup ? `<a class="btn ghost" href="https://wa.me/${esc(sup)}" target="_blank" rel="noopener">${icon('chat')}Falar com o suporte</a>` : ''}
        </div>
        ${hint('O pagamento abre a página do Asaas (Pix, boleto ou cartão). Pix e cartão liberam em segundos; boleto em até 3 dias úteis. Pagar antes de vencer soma os dias no fim do período atual.')}
      </div>
      <div class="set"><div class="set-head"><b>Pagamentos</b></div>
        ${c.pagamentos.length ? `<table class="tbl"><thead><tr><th>Data</th><th>Valor</th><th>Status</th></tr></thead><tbody>${c.pagamentos.map(x => `<tr><td>${dia(x.pagoEm || x.criadoEm)}</td><td>${real(x.valor)}</td><td>${x.link && x.status === 'pendente' ? `<a href="${esc(x.link)}" target="_blank" rel="noopener">${pagBadge(x.status)} pagar</a>` : pagBadge(x.status)}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nenhum ainda.</p>'}
      </div>
      <form class="set" id="as-dados"><div class="set-head"><b>Seus dados</b></div>
        <label class="field"><span>Nome</span><input name="nome" value="${esc(c.nome)}"></label>
        <label class="field"><span>WhatsApp</span><input name="telefone" inputmode="tel" value="${esc(c.telefone || '')}"></label>
        <label class="field"><span>CPF ou CNPJ</span><input name="cpfCnpj" inputmode="numeric" value="${esc(c.cpfCnpj || '')}">${hint('Vai na cobrança do Asaas.')}</label>
        <label class="field"><span>E-mail (login)</span><input value="${esc(c.email)}" disabled></label>
        <details class="adv"><summary><b>Trocar a senha</b></summary>
          <label class="field"><span>Senha atual</span><input name="senhaAtual" type="password" autocomplete="current-password"></label>
          <label class="field"><span>Nova senha</span><input name="senha" type="password" minlength="8" autocomplete="new-password"></label>
        </details>
        <div class="row-end"><button type="submit">Salvar</button></div>
      </form>
    </div>
  </section>`
  $('#as-pagar')?.addEventListener('click', async e => {
    e.target.disabled = true
    // abre a aba antes do pedido (o navegador do celular bloqueia janela aberta depois de esperar)
    const win = window.open('', '_blank')
    try {
      const p = await api('/conta/pagar', { method: 'POST' })
      if (win) win.location = p.link
      else location.href = p.link
      setTimeout(renderAssinatura, 1500)
    } catch (err) {
      win?.close()
      toast(err.message)
    } finally {
      e.target.disabled = false
    }
  })
  onSubmit($('#as-dados'), async () => {
    const f = Object.fromEntries(new FormData($('#as-dados')))
    if (!f.senha) {
      delete f.senha
      delete f.senhaAtual
    }
    const out = await api('/conta', { method: 'PUT', body: f })
    if (out.sessao) setSession(out.sessao.token, { stay: true })
    toast('Salvo')
  })
}

