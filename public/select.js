// Select no celular: em vez da roda do iOS (ou do diálogo do Android), uma lista que desce logo abaixo
// do campo, de cima para baixo, com rolagem. No computador (mouse) o select continua o do navegador.
;(() => {
  const toque = matchMedia('(pointer: coarse)')
  let aberto = null
  let inicio = null

  const usaLista = sel => toque.matches && !sel.disabled && !sel.multiple && !(sel.size > 1) && !sel.closest('[data-select-nativo]')

  function fecha() {
    if (!aberto) return
    aberto.camada.remove()
    aberto.sel.classList.remove('sel-aberto')
    window.removeEventListener('resize', fecha)
    aberto = null
  }

  function escolhe(sel, i) {
    fecha()
    if (sel.selectedIndex === i) return
    sel.selectedIndex = i
    sel.dispatchEvent(new Event('input', { bubbles: true }))
    sel.dispatchEvent(new Event('change', { bubbles: true }))
  }

  function monta(sel) {
    const lista = document.createElement('div')
    lista.className = 'sel-lista'
    lista.setAttribute('role', 'listbox')
    let grupo = null
    ;[...sel.options].forEach((o, i) => {
      const g = o.parentElement.tagName === 'OPTGROUP' ? o.parentElement : null
      if (g && g !== grupo) {
        const t = document.createElement('div')
        t.className = 'sel-grupo'
        t.textContent = g.label
        lista.append(t)
      }
      grupo = g
      if (o.hidden) return
      const b = document.createElement('button')
      b.type = 'button'
      b.className = 'sel-op'
      b.setAttribute('role', 'option')
      b.setAttribute('aria-selected', String(i === sel.selectedIndex))
      b.disabled = o.disabled || !!g?.disabled
      b.textContent = o.textContent
      b.addEventListener('click', () => escolhe(sel, i))
      lista.append(b)
    })
    return lista
  }

  function posiciona(sel, lista) {
    const r = sel.getBoundingClientRect()
    const largura = Math.min(Math.max(r.width, 220), innerWidth - 16)
    lista.style.left = `${Math.max(8, Math.min(r.left, innerWidth - largura - 8))}px`
    lista.style.top = `${r.bottom + 4}px`
    lista.style.width = `${largura}px`
    lista.style.maxHeight = `${Math.max(160, innerHeight - r.bottom - 16)}px`
  }

  function abre(sel) {
    fecha()
    // pouco espaço embaixo: sobe o campo para o topo da tela antes de abrir
    const r = sel.getBoundingClientRect()
    if (innerHeight - r.bottom < Math.min(320, innerHeight * 0.45)) sel.scrollIntoView({ block: 'start' })
    const camada = document.createElement('div')
    camada.className = 'sel-camada'
    camada.addEventListener('click', e => e.target === camada && fecha())
    const lista = monta(sel)
    camada.append(lista)
    // popover fica na camada do topo, acima até do modal (<dialog>); navegador antigo: dentro do modal aberto
    if (camada.showPopover) {
      camada.popover = 'manual'
      document.body.append(camada)
      camada.showPopover()
    } else (sel.closest('dialog[open]') || document.body).append(camada)
    posiciona(sel, lista)
    sel.classList.add('sel-aberto')
    const atual = lista.querySelector('[aria-selected="true"]')
    if (atual && atual.offsetTop + atual.offsetHeight > lista.clientHeight) lista.scrollTop = atual.offsetTop - lista.clientHeight / 3
    aberto = { sel, camada }
    window.addEventListener('resize', fecha)
  }

  document.addEventListener('touchstart', e => {
    const t = e.touches[0]
    inicio = t ? { x: t.clientX, y: t.clientY } : null
  }, { passive: true })

  // touchend com preventDefault: o navegador não foca o select, então a roda nativa não abre
  document.addEventListener('touchend', e => {
    const sel = e.target.closest?.('select')
    if (!sel || !usaLista(sel)) return
    const t = e.changedTouches[0]
    // foi rolagem da página, não um toque
    if (inicio && t && Math.hypot(t.clientX - inicio.x, t.clientY - inicio.y) > 10) return
    e.preventDefault()
    abre(sel)
  }, { passive: false })

  // caneta, mouse em tela de toque e afins: o mesmo, pelo mousedown
  document.addEventListener('mousedown', e => {
    const sel = e.target.closest?.('select')
    if (!sel || !usaLista(sel)) return
    e.preventDefault()
    abre(sel)
  })

  document.addEventListener('keydown', e => e.key === 'Escape' && fecha())
  window.addEventListener('hashchange', fecha)
})()
