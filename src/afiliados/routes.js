// Rotas /api/afiliados: as do painel (inclusive o editor de fluxo de cada número) e as que o fluxo do n8n chama. Todas pedem a API_KEY global.
import { Router } from 'express'
import { authMiddleware, requireGlobal } from '../auth.js'
import { config } from '../config.js'
import { LOJAS } from './cookies.js'
import { CATEGORIAS, NODE_TYPES } from './fluxo.js'
import { BUSCA_DEFAULT } from './busca.js'
import { MODELOS_SUGERIDOS, legendaModelo } from './ia.js'
import { PICOS, PRESETS } from './ritmo.js'
import { AUTO_DEFAULT, CONFIG_DEFAULT, GLOBAL_KEYS, METRICS, STATUS, offerView, publicConfig } from './service.js'

export function afiliadosRouter(manager, af) {
  const r = Router()
  r.use(authMiddleware(manager))
  r.use((req, res, next) => {
    requireGlobal(req)
    next()
  })

  // --- painel ---

  r.get('/info', (req, res) => {
    res.json({
      status: STATUS,
      metricas: METRICS,
      lojas: LOJAS,
      ritmos: PRESETS,
      picos: PICOS,
      padrao: publicConfig(CONFIG_DEFAULT),
      padraoNumero: AUTO_DEFAULT,
      padraoBusca: BUSCA_DEFAULT,
      fluxo: { tipos: NODE_TYPES, categorias: CATEGORIAS },
      n8n: { editor: config.afiliados.n8nPublicUrl || null, captura: af.captureUrl() || null, sync: af.syncInfo() },
      fuso: config.tz
    })
  })

  r.get('/visao', async (req, res) => {
    const dias = req.query.dias
    // ?numero=: tudo do número escolhido no topo do painel
    const numero = req.query.numero || null
    const [resumo, numeros, grupo, saude] = await Promise.all([af.summary(dias, numero), af.numbers(dias), af.targetGroup(dias, af.pick(numero)), af.health(numero)])
    res.json({ ...resumo, numeros, grupo, saude })
  })

  r.get('/saude', async (req, res) => res.json(await af.health(req.query.numero || null)))
  r.get('/sync', (req, res) => res.json(af.syncInfo()))

  r.get('/numeros', async (req, res) => res.json(await af.numbers(req.query.dias)))
  r.get('/numeros/:name', async (req, res) => {
    const [num] = await af.numbers(req.query.dias || 30, req.params.name)
    if (!num) throw Object.assign(new Error(`conexão "${req.params.name}" não encontrada`), { status: 404 })
    const [grupos, ofertas] = await Promise.all([
      af.groupActivity(req.params.name, req.query.dias || 30),
      af.listOffers({ limit: 10, numero: req.params.name })
    ])
    res.json({ ...num, grupos, ofertas })
  })

  r.get('/config', async (req, res) => {
    // ?segredos=1: o fluxo do n8n precisa das chaves e cookies para gerar os links
    if (req.query.segredos === '1' || req.query.segredos === 'true') return res.json(await af.automationConfig())
    res.json({ ...publicConfig(af.config), cookies: await af.cookiesStatus() })
  })
  r.put('/config', async (req, res) => {
    const body = req.body || {}
    // painel antigo (cache) mandava tudo junto: o que é de um número vai para a automação dele
    const proprio = Object.fromEntries(Object.entries(body).filter(([k]) => k in AUTO_DEFAULT && !GLOBAL_KEYS.includes(k)))
    const dono = body.numero || body.instanciaEnvio || af.pick(null)?.name
    if (Object.keys(proprio).length && dono) await af.saveAutomation(dono, { config: proprio })
    const cfg = await af.saveConfig(Object.fromEntries(Object.entries(body).filter(([k]) => !(k in proprio))))
    res.json({ ...publicConfig(cfg), cookies: await af.cookiesStatus() })
  })
  // pausa um número (numero) ou todos
  r.post('/pausa', async (req, res) => {
    const envioPausado = req.body?.pausado !== false
    const nomes = req.body?.numero ? [String(req.body.numero)] : af.automations().map(a => a.name)
    for (const n of nomes) await af.saveAutomation(n, { config: { envioPausado } })
    res.json({ envioPausado, numeros: nomes })
  })

  // --- automação de cada número (config, motor e fluxo) ---

  r.get('/automacoes', (req, res) => res.json(af.automations().map(a => ({ numero: a.name, motor: a.engine, grupoDestino: a.cfg.grupoDestino, pausado: a.cfg.envioPausado, leitores: af.readersOf(a) }))))
  r.get('/automacoes/:name', async (req, res) => res.json(await af.automationView(req.params.name)))
  // corpo: { config: {...parcial}, motor: 'interno'|'n8n', fluxo: { nodes, links } }
  r.put('/automacoes/:name', async (req, res) => res.json(await af.saveAutomation(req.params.name, req.body || {})))
  r.delete('/automacoes/:name', async (req, res) => {
    await af.deleteAutomation(req.params.name)
    res.json({ ok: true })
  })
  r.post('/automacoes/:name/fluxo/padrao', async (req, res) => res.json(await af.resetFlow(req.params.name)))
  // roda o fluxo sem gravar nem postar: { gatilho, texto, fluxo? }
  r.post('/automacoes/:name/fluxo/testar', async (req, res) => res.json(await af.testFlow(req.params.name, req.body || {})))
  r.get('/automacoes/:name/execucoes', async (req, res) => res.json(await af.listRuns(req.params.name, req.query)))

  // --- busca própria (opcional): o painel procura ofertas nas lojas para o número ---

  r.get('/busca/:name', (req, res) => res.json(af.busca.view(req.params.name)))
  r.put('/busca/:name', async (req, res) => res.json(await af.busca.save(req.params.name, req.body || {})))
  r.delete('/busca/:name', async (req, res) => {
    await af.busca.remove(req.params.name)
    res.json({ ok: true })
  })
  // testar: procura e monta a primeira oferta sem gravar nada (aceita a config da tela, ainda não salva)
  r.post('/busca/:name/testar', async (req, res) => res.json(await af.busca.rodar(req.params.name, { teste: true, cfg: req.body?.config })))
  // rodar agora: uma rodada de verdade (as ofertas entram na fila)
  r.post('/busca/:name/rodar', async (req, res) => res.json(await af.busca.rodar(req.params.name)))

  // --- textos por IA (OpenRouter) ---

  r.get('/ia', (req, res) => res.json({ chave: !!af.config.openrouterKey, modelo: af.config.openrouterModelo, sugeridos: MODELOS_SUGERIDOS }))
  // confere a chave e escreve uma legenda de exemplo
  r.post('/ia/testar', async (req, res) => {
    const exemplo = { loja: 'mercadolivre', titulo: 'Fone de Ouvido Bluetooth Sem Fio com Cancelamento de Ruído', preco: 129.9, precoAntigo: 249.9, desconto: 48, freteGratis: true }
    const ia = af.busca.ia()
    const conta = await ia.conta()
    const out = await ia.legenda(exemplo, 'https://seu.link/exemplo', req.body?.instrucoes || '')
    res.json({ ok: true, conta, modelo: ia.modelo, exemplo: out.legenda, semIa: legendaModelo(exemplo, 'https://seu.link/exemplo') })
  })

  r.post('/cookies', async (req, res) => {
    const { loja, cookie } = req.body || {}
    const out = await af.saveCookie(loja, cookie)
    res.status(201).json({ ...out, cookies: await af.cookiesStatus() })
  })
  r.delete('/cookies/:loja', async (req, res) => {
    await af.deleteCookie(req.params.loja)
    res.json({ cookies: await af.cookiesStatus() })
  })

  // --- ofertas ---

  r.get('/ofertas', async (req, res) => res.json(await af.listOffers(req.query)))
  r.get('/ofertas/:id', async (req, res) => res.json(offerView(await af.getOffer(req.params.id))))
  // o n8n grava aqui cada oferta montada (a mesma chaveDedupe só entra uma vez)
  r.post('/ofertas', async (req, res) => {
    const out = await af.addOffer(req.body || {})
    res.status(out.criada ? 201 : 200).json(out)
  })
  r.post('/ofertas/:id/postar', async (req, res) => {
    // manual=true: botão "Postar agora" do painel (sem esperar o ritmo)
    const manual = req.body?.manual === true || req.query.manual === '1'
    res.json(await af.postOffer(req.params.id, { manual }))
  })
  // status do WhatsApp: prévia do agendamento e "postar no status agora"
  r.get('/status', async (req, res) => res.json(await af.statusPreview(af.pick(req.query.numero))))
  r.post('/ofertas/:id/status', async (req, res) => {
    const row = await af.getOffer(req.params.id)
    const a = af.pick(req.body?.numero || row.sent_instance || row.automation)
    const bloqueio = af.sendBlocker(a)
    if (bloqueio) throw Object.assign(new Error(bloqueio), { status: 409 })
    const out = await af.statusFor(a, row.id)
    res.status(out.ok ? 200 : 502).json(out)
  })
  r.post('/ofertas/:id/descartar', async (req, res) => res.json(await af.setOfferStatus(req.params.id, 'descartada')))
  r.post('/ofertas/:id/reenfileirar', async (req, res) => res.json(await af.setOfferStatus(req.params.id, 'pronta')))

  // --- automação (n8n) ---

  // sonda a cada 2 min: devolve { postar: false, motivo } ou { postar: true, oferta, esperarSegundos }
  r.post('/tick', async (req, res) => res.json(await af.tick()))
  r.get('/ritmo', async (req, res) => res.json(await af.preview(af.pick(req.query.numero))))
  // checagem diária: texto do alerta (ou null se está tudo bem)
  r.get('/relatorio', async (req, res) => res.json(await af.report(req.query.numero || null)))

  return r
}
