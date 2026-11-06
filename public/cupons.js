// Aba Cupons: monta o "ALERTA DE CUPOM" dos grupos grandes (título, categorias, 🎟️🎟️ CÓDIGO e a regra, e o seu
// link no fim, com o cartão do link de imagem grande) e posta no grupo do número escolhido no topo.
// Usa os ajudantes do app.js e do afiliados.js (api, esc, icon, waFormat, fillGroups, relTime...).
/* global $, $$, api, esc, hint, icon, toast, openModal, closeModal, enc, apiKey, refreshInstances, currentNum, noNumber,
   autoSave, saveBadge, flushSaves, toggleRow, formValues, fillGroups, waFormat, relTime */
/* exported renderCupons */

const CP_IMAGENS = [['pagina', 'A imagem da página do link'], ['propria', 'Uma imagem minha'], ['padrao', 'A amarela "Alerta de cupom" do painel']]

const cpRow = (i = {}) => `<div class="cp-row">
    <input name="itens" data-f="categoria" placeholder="Categoria (opcional)" value="${esc(i.categoria || '')}" aria-label="Categoria">
    <input name="itens" data-f="codigo" placeholder="CÓDIGO" value="${esc(i.codigo || '')}" aria-label="Código do cupom" autocapitalize="characters">
    <input name="itens" data-f="descricao" placeholder="10% OFF a partir de R$149, limitado a R$200." value="${esc(i.descricao || '')}" aria-label="Regra do cupom">
    <button type="button" class="ghost small icon-only" data-cp="del" title="Tirar este cupom" aria-label="Tirar este cupom">${icon('trash')}</button>
  </div>`

function cpItens() {
  return $$('#cp-rows .cp-row').map(r => ({
    categoria: $('[data-f=categoria]', r).value.trim(),
    codigo: $('[data-f=codigo]', r).value.trim().toUpperCase(),
    descricao: $('[data-f=descricao]', r).value.trim()
  })).filter(i => i.codigo)
}

async function renderCupons() {
  await refreshInstances()
  const inst = currentNum()
  $('#view').innerHTML = `<section class="view af">
    <div class="view-head"><div><h1>Cupons</h1><p class="muted">O alerta de cupons dos grupos grandes: a lista de cupons por categoria, o seu link no fim e o cartão com a imagem grande. Monte aqui e poste no grupo do número escolhido no topo.</p></div></div>
    <div id="cp-body"><p class="muted pad">Carregando…</p></div></section>`
  if (!inst) return noNumber($('#cp-body'))
  const v = await api(`/afiliados/cupons/${enc(inst.name)}`)
  const c = v.config
  $('#cp-body').innerHTML = `<div class="cols-2 top">
    <form id="cp-form" class="stack">
      <div class="card">
        <div class="card-head"><div class="card-title">${icon('tag')}<b>Cupons</b></div>${saveBadge}</div>
        <label class="field"><span>Título</span><input name="titulo" value="${esc(c.titulo)}" placeholder="NOVOS CUPONS NO ML"></label>
        <div class="field"><span>Lista</span>
          <div id="cp-rows" class="cp-rows">${(c.itens.length ? c.itens : [{}]).map(cpRow).join('')}</div>
          ${hint('Categoria em branco = a mesma do cupom de cima. O código sai em negrito com 🎟️🎟️ na frente, e a regra na linha de baixo.')}
        </div>
        <div class="row-end">
          <button type="button" class="ghost small" data-cp="colar">${icon('copy')}Colar alerta de outro grupo</button>
          <button type="button" class="small" data-cp="add">${icon('plus')}Cupom</button>
        </div>
        <div id="cp-visto"></div>
      </div>
      <div class="card">
        <div class="card-title">${icon('link')}<b>Link e imagem</b></div>
        <label class="field"><span>Link do fim</span><input name="link" type="url" value="${esc(c.link)}" placeholder="https://www.mercadolivre.com.br/cupons">
          ${hint('A página onde a pessoa ativa os cupons. Pode colar o link do alerta de outro grupo: ele vira o seu.')}</label>
        ${toggleRow('converter', 'Trocar pelo meu link de afiliado', 'Usa a conta de Contas de afiliado (Mercado Livre: cookie e tag). Desligado, o link vai como está.', c.converter)}
        <label class="field"><span>Frase antes do link</span><input name="chamada" value="${esc(c.chamada)}" placeholder="👉 Ative aqui e pesquise pelo produto desejado:"></label>
        <label class="field"><span>Imagem do cartão</span><select name="imagemModo">${CP_IMAGENS.map(([k, l]) => `<option value="${k}" ${c.imagemModo === k ? 'selected' : ''}>${l}</option>`).join('')}</select>
          ${hint('Sai grande em cima da mensagem, como nos grupos grandes. Se a página do link não tiver imagem, vai a amarela.')}</label>
        <div class="cp-img-row" id="cp-img-row" ${c.imagemModo === 'propria' ? '' : 'hidden'}>
          <img id="cp-img" alt="" hidden>
          <label class="btn ghost small">${icon('image')}Escolher imagem<input type="file" accept="image/*" id="cp-file" data-nosave hidden></label>
          <button type="button" class="ghost small danger" data-cp="semimg" ${v.temImagem ? '' : 'hidden'}>Tirar</button>
        </div>
      </div>
      <div class="card">
        <div class="card-title">${icon('send')}<b>Onde e quando</b></div>
        <label class="field"><span>Grupo</span><select name="grupo" id="cp-grupo"><option value="">Carregando…</option></select>
          ${hint('Em branco, vai no grupo de destino do número (Automação › Envio).')}</label>
        ${toggleRow('autoAtualizar', 'Pegar a lista sozinho dos grupos acompanhados', 'Quando um alerta de cupons (2 ou mais) aparece num grupo que o número lê, a lista daqui é trocada por ele. O seu link continua o seu.', c.autoAtualizar)}
        ${toggleRow('autoPostar', 'Postar sozinho quando a lista mudar', 'Posta de 1 a 4 minutos depois de pegar uma lista nova, se o envio do número não estiver pausado.', c.autoPostar)}
        <label class="field" id="cp-horas" ${c.autoPostar ? '' : 'hidden'}><span>No máximo um alerta a cada (horas)</span><input name="horasEntre" type="number" min="1" max="72" inputmode="numeric" value="${esc(c.horasEntre)}"></label>
      </div>
    </form>
    <div class="stack cp-side">
      <div class="card">
        <div class="card-head"><div class="card-title">${icon('eye')}<b>Como fica no grupo</b></div></div>
        <div class="cp-bubble">
          <div class="cp-card"><div class="cp-card-img" id="cp-card-img"></div><small id="cp-card-host"></small></div>
          <div class="wa-preview" id="cp-texto"></div>
        </div>
        <div id="cp-out"></div>
        <div class="row-end">
          <button type="button" class="ghost small" data-cp="previa">${icon('link')}Gerar meu link</button>
          <button type="button" class="small" data-cp="postar">${icon('send')}Postar no grupo agora</button>
        </div>
        <p class="note" id="cp-ultimo"></p>
      </div>
    </div>
  </div>`

  const form = $('#cp-form')
  let state = v
  const paint = s => {
    state = s
    $('#cp-texto').innerHTML = waFormat(s.texto || '')
    const link = s.linkAfiliado || s.config.link
    let host = ''
    try { host = link ? new URL(link).hostname.replace(/^www\./, '') : '' } catch {}
    $('#cp-card-host').textContent = host
    $('#cp-ultimo').innerHTML = s.ultimoPost
      ? `Último alerta ${relTime(s.ultimoPost.em)}${s.ultimoPost.auto ? ' (sozinho)' : ''}, ${esc(s.ultimoPost.via || '')}.`
      : 'Ainda não postou nenhum alerta por aqui.'
    if (!s.linkAfiliado && s.config.converter && s.config.link) $('#cp-ultimo').innerHTML += ' O seu link é gerado na hora de postar (ou em "Gerar meu link").'
    paintVisto(s)
    paintImg(s)
  }
  const paintVisto = s => {
    const box = $('#cp-visto')
    const cap = s.capturado
    box.innerHTML = cap?.itens?.length
      ? `<div class="note cp-visto"><span>Visto nos grupos ${relTime(cap.em)}${cap.grupo ? ` em <b>${esc(cap.grupo)}</b>` : ''}: ${cap.itens.length} cupons (${cap.itens.slice(0, 4).map(i => esc(i.codigo)).join(', ')}${cap.itens.length > 4 ? '…' : ''}).</span>
          <button type="button" class="ghost small" data-cp="usar">Usar esta lista</button></div>`
      : hint('Quando o número ler um alerta de cupons num grupo acompanhado, ele aparece aqui para você usar com um toque.')
  }
  let imgUrl = null
  const paintImg = async s => {
    const box = $('#cp-card-img')
    const modo = s.config.imagemModo
    $('#cp-img-row').hidden = modo !== 'propria'
    $('[data-cp=semimg]').hidden = !s.temImagem
    let src = '/cupom-alerta.jpg'
    let nota = ''
    if (modo === 'propria' && s.temImagem) {
      try {
        const res = await fetch(`/api/afiliados/cupons/${enc(inst.name)}/imagem`, { headers: { apikey: apiKey } })
        if (res.ok) {
          if (imgUrl) URL.revokeObjectURL(imgUrl)
          imgUrl = URL.createObjectURL(await res.blob())
          src = imgUrl
        }
      } catch {}
      $('#cp-img').src = src
      $('#cp-img').hidden = false
    } else if (modo === 'propria') nota = 'Escolha a imagem ao lado. Sem ela, vai a amarela.'
    else if (modo === 'pagina') nota = 'Ao postar, vai a imagem da página do link (a amarela, se a página não tiver).'
    box.innerHTML = `<img src="${esc(src)}" alt="">${nota ? `<small>${nota}</small>` : ''}`
  }
  paint(v)
  fillGroups($('#cp-grupo'), inst.name, c.grupo).then(() => {
    const sel = $('#cp-grupo')
    const first = sel.querySelector('option[value=""]')
    if (first) first.textContent = v.grupoDestino ? 'O grupo de destino do número' : 'Escolha… (o número ainda não tem grupo de destino)'
    sel.value = c.grupo || ''
  })

  const save = async names => {
    const body = formValues(form, names.filter(n => n !== 'itens'))
    if (names.includes('itens')) body.itens = cpItens()
    paint(await api(`/afiliados/cupons/${enc(inst.name)}`, { method: 'PUT', body }))
  }
  const run = autoSave(form, save, 'Salvo')
  const dirtyItens = () => {
    // remoção e colagem não disparam "input": marca a lista como mudada pelo primeiro campo dela
    const el = $('#cp-rows input')
    if (el) el.dispatchEvent(new Event('change', { bubbles: true }))
    else save(['itens']).catch(err => toast(err.message))
  }
  const setRows = itens => {
    $('#cp-rows').innerHTML = (itens.length ? itens : [{}]).map(cpRow).join('')
    dirtyItens()
  }

  form.addEventListener('change', e => {
    if (e.target.name === 'autoPostar') $('#cp-horas').hidden = !e.target.checked
  })
  $('#cp-file').addEventListener('change', async e => {
    const f = e.target.files[0]
    e.target.value = ''
    if (!f) return
    try {
      const imagem = await cpReduz(f)
      paint(await api(`/afiliados/cupons/${enc(inst.name)}/imagem`, { method: 'PUT', body: { imagem } }))
      form.elements.imagemModo.value = 'propria'
      toast('Imagem salva')
    } catch (err) {
      toast(err.message)
    }
  })

  $('#cp-body').addEventListener('click', async e => {
    const b = e.target.closest('[data-cp]')
    if (!b) return
    const act = b.dataset.cp
    if (act === 'add') {
      const last = cpItens().at(-1)
      $('#cp-rows').insertAdjacentHTML('beforeend', cpRow({ categoria: '' }))
      $('#cp-rows .cp-row:last-child [data-f=' + (last ? 'codigo' : 'categoria') + ']').focus()
    } else if (act === 'del') {
      b.closest('.cp-row').remove()
      if (!$('#cp-rows .cp-row')) $('#cp-rows').innerHTML = cpRow()
      dirtyItens()
    } else if (act === 'usar') {
      const cap = state.capturado
      setRows(cap.itens)
      if (cap.titulo) {
        form.elements.titulo.value = cap.titulo
        form.elements.titulo.dispatchEvent(new Event('change', { bubbles: true }))
      }
      toast('Lista trocada pela que apareceu nos grupos')
    } else if (act === 'colar') openColar(out => {
      setRows(out.itens)
      for (const k of ['titulo', 'chamada', 'link']) {
        if (!out[k] || (k === 'link' && !out.trocarLink)) continue
        form.elements[k].value = out[k]
        form.elements[k].dispatchEvent(new Event('change', { bubbles: true }))
      }
    })
    else if (act === 'semimg') {
      paint(await api(`/afiliados/cupons/${enc(inst.name)}/imagem`, { method: 'PUT', body: { imagem: null } }))
    } else if (act === 'previa' || act === 'postar') {
      if (act === 'postar' && !confirm('Postar o alerta de cupons agora no grupo?')) return
      flushSaves()
      await run()
      b.disabled = true
      $('#cp-out').innerHTML = `<p class="muted">${act === 'postar' ? 'Gerando o link e postando…' : 'Gerando o seu link…'}</p>`
      try {
        const r = await api(`/afiliados/cupons/${enc(inst.name)}/${act}`, { method: 'POST', body: {} })
        $('#cp-out').innerHTML = act === 'postar'
          ? `<div class="result ok">✓ Postado (${esc(r.via)}).${r.avisos?.length ? ` ${esc(r.avisos.join(' | '))}` : ''}</div>`
          : `<div class="result ok">✓ Seu link: ${esc(r.link || 'sem link')}</div>`
        paint(await api(`/afiliados/cupons/${enc(inst.name)}`))
      } catch (err) {
        $('#cp-out').innerHTML = `<div class="result bad">✕ ${esc(err.message)}</div>`
      }
      b.disabled = false
    }
  })
}

/** Janela para colar o alerta de outro grupo e transformar em lista. */
function openColar(done) {
  openModal('Colar alerta de cupons', `<form id="cp-colar" class="stack">
      ${hint('Copie a mensagem inteira do alerta (segure a mensagem no WhatsApp › Copiar) e cole aqui. O painel separa título, categorias, códigos e regras.')}
      <label class="field"><span>Mensagem</span><textarea name="texto" rows="10" placeholder="NOVOS CUPONS NO ML&#10;&#10;Moda&#10;🎟️🎟️ MODASEMPRE&#10;12% OFF no site em compras a partir de R$79, limitado a R$60.&#10;&#10;👉 Ative aqui: https://meli.la/..." required></textarea></label>
      ${toggleRow('trocarLink', 'Usar o link desta mensagem também', 'Ele vira o seu link de afiliado na hora de postar (se "Trocar pelo meu link" estiver ligado).', false)}
      <div class="row-end"><button type="submit">${icon('check')}Usar esta lista</button></div>
    </form>`)
  $('#cp-colar').addEventListener('submit', async e => {
    e.preventDefault()
    const f = e.target
    try {
      const out = await api('/afiliados/cupons/ler', { method: 'POST', body: { texto: f.elements.texto.value } })
      out.trocarLink = f.elements.trocarLink.checked
      closeModal()
      done(out)
      toast(`${out.itens.length} cupons na lista`)
    } catch (err) {
      toast(err.message)
    }
  })
}

/** Reduz a imagem escolhida para JPEG de até 1200 px (o cartão não precisa de mais), em base64. */
function cpReduz(file) {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => {
      const k = Math.min(1, 1200 / Math.max(img.width, img.height))
      const cv = document.createElement('canvas')
      cv.width = Math.round(img.width * k)
      cv.height = Math.round(img.height * k)
      cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height)
      URL.revokeObjectURL(img.src)
      resolve(cv.toDataURL('image/jpeg', 0.88).split(',')[1])
    }
    img.onerror = () => reject(new Error('não consegui abrir essa imagem'))
    img.src = URL.createObjectURL(file)
  })
}
