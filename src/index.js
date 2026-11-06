import { randomBytes } from 'node:crypto'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import express from 'express'
import { config } from './config.js'
import { ensureDatabase, migrate, pool, pruneMessages, query, waitForDb } from './db.js'
import { afiliadosRouter } from './afiliados/routes.js'
import { Afiliados } from './afiliados/service.js'
import { authenticate, login, useClientes } from './auth.js'
import { asaasRouter, clientesRouter, contaRouter, plataformaRouter, publicoRouter } from './clientes/routes.js'
import { Clientes } from './clientes/service.js'
import { handleIncoming as chatbotIncoming } from './chatbots/engine.js'
import { emitEvent } from './events.js'
import { InstanceManager } from './instance-manager.js'
import { logger } from './logger.js'
import { bodyParsers, gate, loginFails, securityHeaders } from './security.js'
import { apiRouter } from './routes/api.js'
import { evolutionRouter } from './routes/evolution.js'
import { attachWebSocket } from './transports/websocket.js'

const publicDir = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public')

if (!config.apiKey) {
  config.apiKey = randomBytes(24).toString('hex')
  logger.warn({ apiKey: config.apiKey }, 'API_KEY não definida: gerei uma temporária (defina API_KEY na stack para fixar)')
} else if (/^TROQUE/i.test(config.apiKey) || config.apiKey.length < 16) {
  logger.fatal('API_KEY fraca ou ainda com o valor de exemplo; gere uma com "openssl rand -hex 32"')
  process.exit(1)
}

await waitForDb()
await migrate()
// stack completa: o n8n usa um banco próprio no mesmo Postgres, criado aqui no primeiro boot
if (config.afiliados.n8nDatabase) {
  try {
    if (await ensureDatabase(config.afiliados.n8nDatabase)) logger.info({ db: config.afiliados.n8nDatabase }, 'banco do n8n criado')
  } catch (err) {
    logger.error({ err: err.message, db: config.afiliados.n8nDatabase }, 'não consegui criar o banco do n8n')
  }
}

const manager = new InstanceManager()
// white label: clientes que compram acesso, marca e cobrança pelo Asaas
const clientes = new Clientes()
await clientes.init(manager)
useClientes(clientes)
// integrações que reagem a cada mensagem recebida
manager.messageHooks.push(chatbotIncoming)
// plataforma de afiliados: métricas por número, captura de ofertas e ritmo de postagem
const afiliados = new Afiliados(manager, clientes)
await afiliados.init()
await manager.init()

// limpeza das mensagens antigas (MESSAGES_RETENTION_DAYS): no boot e a cada 6 horas
async function prune() {
  try {
    const removed = await pruneMessages(config.messagesRetentionDays)
    if (removed) logger.info({ removed, days: config.messagesRetentionDays }, 'mensagens antigas apagadas')
  } catch (err) {
    logger.warn({ err: err.message }, 'falha ao apagar mensagens antigas')
  }
}
let pruneTimer = null
if (config.messagesRetentionDays > 0) {
  prune()
  pruneTimer = setInterval(prune, 6 * 3600_000)
  pruneTimer.unref()
}

const app = express()
app.disable('x-powered-by')
// só confia no X-Forwarded-For que vem do Traefik (rede interna): ninguém de fora inventa o próprio IP
app.set('trust proxy', 'loopback, linklocal, uniquelocal')
const validKey = key => !!key && !!authenticate(manager, key)
app.use(securityHeaders)
app.use(gate())
app.use(bodyParsers(express, validKey))

// muda a cada reinício: o painel usa para saber que a atualização terminou
const STARTED = new Date().toISOString()
app.get('/health', async (req, res) => {
  try {
    await query('SELECT 1')
    const list = manager.list()
    res.json({ status: 'ok', instances: list.length, open: list.filter(i => i.status === 'open').length, revision: process.env.APP_REVISION || '', started: STARTED })
  } catch (err) {
    res.status(503).json({ status: 'error', error: err.message })
  }
})

// login do painel: o dono entra com PANEL_USER / PANEL_PASSWORD; cada cliente com o e-mail e a senha dele.
// 10 tentativas erradas por IP a cada 15 min
app.get('/api/login', (req, res) => res.json({ senha: !!config.panelPassword || clientes.cache.size > 0, marca: clientes.marca() }))
app.post('/api/login', async (req, res, next) => {
  try {
    const ip = req.ip || 'x'
    if (loginFails.blocked(ip)) return res.status(429).json({ error: 'muitas tentativas: espere 15 minutos' })
    const usuario = String(req.body?.usuario || '').trim()
    let s = config.panelPassword ? login(usuario, req.body?.senha) : null
    if (!s && usuario.includes('@')) s = await clientes.login(usuario, req.body?.senha)
    if (!s) {
      loginFails.hit(ip)
      return res.status(401).json({ error: 'usuário ou senha errados' })
    }
    loginFails.reset(ip)
    res.json(s)
  } catch (err) {
    next(err)
  }
})

app.use('/api/publico', publicoRouter(clientes))
app.use('/api/asaas', asaasRouter(clientes))
app.use('/api/conta', contaRouter(manager, clientes))
app.use('/api/clientes', clientesRouter(manager, clientes, afiliados))
app.use('/api/plataforma', plataformaRouter(manager, clientes))

app.use('/api/afiliados', afiliadosRouter(manager, afiliados))
app.use('/api', apiRouter(manager, clientes))
// mesmas rotas da Evolution API v2 (/instance/create, /message/sendText/:instance, ...)
app.use(evolutionRouter(manager))
app.use(express.static(publicDir))

app.use((err, req, res, next) => {
  const status = err.status || err.output?.statusCode || 500
  if (status >= 500) logger.error({ err, path: req.path }, 'erro na requisição')
  res.status(status).json({ error: err.message || 'erro interno' })
})

const server = app.listen(config.port, () => {
  logger.info({ port: config.port }, 'Ballys no ar')
  emitEvent(null, 'APPLICATION_STARTUP', { version: process.env.npm_package_version || null })
})
// WebSocket de eventos: só o dono e o token de um número (o cliente usa o painel)
attachWebSocket(server, key => {
  const a = authenticate(manager, key)
  return a?.cliente ? null : a
})

let shuttingDown = false
async function shutdown(signal) {
  if (shuttingDown) return
  shuttingDown = true
  logger.info({ signal }, 'desligando: fechando conexões sem deslogar')
  server.close()
  clearInterval(pruneTimer)
  await afiliados.stop()
  await manager.shutdown()
  await pool.end().catch(() => {})
  process.exit(0)
}
process.on('SIGTERM', () => shutdown('SIGTERM'))
process.on('SIGINT', () => shutdown('SIGINT'))
process.on('unhandledRejection', err => logger.error({ err }, 'promise rejeitada sem tratamento'))
