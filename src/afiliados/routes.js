// Rotas /api/afiliados: as do painel e as que o fluxo do n8n chama. Todas pedem a API_KEY global.
import { Router } from 'express'
import { authMiddleware, requireGlobal } from '../auth.js'
import { config } from '../config.js'
import { LOJAS } from './cookies.js'
import { PICOS, PRESETS } from './ritmo.js'
import { CONFIG_DEFAULT, METRICS, STATUS, offerView, publicConfig } from './service.js'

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
      n8n: { editor: config.afiliados.n8nPublicUrl || null, captura: af.captureUrl() || null, sync: af.syncInfo() },
      fuso: config.tz
    })
  })

  r.get('/visao', async (req, res) => {
    const dias = req.query.dias
    const [resumo, numeros, grupo, saude] = await Promise.all([af.summary(dias), af.numbers(dias), af.targetGroup(dias), af.health()])
    res.json({ ...resumo, numeros, grupo, saude })
  })

  r.get('/saude', async (req, res) => res.json(await af.health()))
  r.get('/sync', (req, res) => res.json(af.syncInfo()))

  r.get('/numeros', async (req, res) => res.json(await af.numbers(req.query.dias)))
  r.get('/numeros/:name', async (req, res) => {
    const [num] = await af.numbers(req.query.dias || 30, req.params.name)
    if (!num) throw Object.assign(new Error(`conexão "${req.params.name}" não encontrada`), { status: 404 })
    const [grupos, ofertas] = await Promise.all([
      af.groupActivity(req.params.name, req.query.dias || 30),
      af.listOffers({ limit: 10 }).then(list => list.filter(o => o.instanciaEnvio === req.params.name || o.instanciaOrigem === req.params.name))
    ])
    res.json({ ...num, grupos, ofertas })
  })

  r.get('/config', async (req, res) => {
    // ?segredos=1: o fluxo do n8n precisa das chaves e cookies para gerar os links
    if (req.query.segredos === '1' || req.query.segredos === 'true') return res.json(await af.automationConfig())
    res.json({ ...publicConfig(af.config), cookies: await af.cookiesStatus() })
  })
  r.put('/config', async (req, res) => {
    const cfg = await af.saveConfig(req.body || {})
    res.json({ ...publicConfig(cfg), cookies: await af.cookiesStatus() })
  })
  r.post('/pausa', async (req, res) => {
    const cfg = await af.saveConfig({ envioPausado: req.body?.pausado !== false })
    res.json({ envioPausado: cfg.envioPausado })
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
  r.get('/status', async (req, res) => res.json(await af.statusPreview()))
  r.post('/ofertas/:id/status', async (req, res) => {
    const row = await af.getOffer(req.params.id)
    const bloqueio = af.sendBlocker()
    if (bloqueio) throw Object.assign(new Error(bloqueio), { status: 409 })
    await af.markStatusClaim(row.id)
    const out = await af.postStatus(row)
    res.status(out.ok ? 200 : 502).json(out)
  })
  r.post('/ofertas/:id/descartar', async (req, res) => res.json(await af.setOfferStatus(req.params.id, 'descartada')))
  r.post('/ofertas/:id/reenfileirar', async (req, res) => res.json(await af.setOfferStatus(req.params.id, 'pronta')))

  // --- automação (n8n) ---

  // sonda a cada 2 min: devolve { postar: false, motivo } ou { postar: true, oferta, esperarSegundos }
  r.post('/tick', async (req, res) => res.json(await af.tick()))
  r.get('/ritmo', async (req, res) => res.json(await af.preview()))
  // checagem diária: texto do alerta (ou null se está tudo bem)
  r.get('/relatorio', async (req, res) => res.json(await af.report()))

  return r
}
