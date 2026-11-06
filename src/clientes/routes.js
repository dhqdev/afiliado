// Rotas do white label:
//   /api/publico      marca e cadastro pela página de venda (sem login)
//   /api/asaas        aviso de pagamento do Asaas (token no cabeçalho)
//   /api/conta        o cliente vê a assinatura dele e gera o pagamento
//   /api/clientes     o dono da plataforma gerencia os clientes
//   /api/plataforma   o dono ajusta a marca, o plano e o Asaas
import { Router } from 'express'
import { authMiddleware, requireGlobal } from '../auth.js'
import { logger } from '../logger.js'
import { IpCounter } from '../security.js'
import { clienteView, confereSenha } from './service.js'

const httpError = (status, message) => Object.assign(new Error(message), { status })
// cadastros pela página de venda: 5 por IP a cada hora
const signups = new IpCounter({ max: 5, windowMs: 3600_000 })

export function publicoRouter(clientes) {
  const r = Router()
  r.get('/marca', (req, res) => res.json(clientes.marca()))
  r.post('/assinar', async (req, res) => {
    const ip = req.ip || 'x'
    if (signups.blocked(ip)) throw httpError(429, 'muitos cadastros deste endereço: tente de novo mais tarde')
    signups.hit(ip)
    res.status(201).json(await clientes.signup(req.body || {}))
  })
  return r
}

export function asaasRouter(clientes) {
  const r = Router()
  r.post('/webhook', async (req, res) => {
    try {
      res.json(await clientes.webhook(req.get('asaas-access-token'), req.body || {}))
    } catch (err) {
      if (err.status === 401) return res.status(401).json({ error: err.message })
      // erro do nosso lado: responde 500 para o Asaas tentar de novo depois
      logger.error({ err: err.message }, 'falha ao tratar o aviso do Asaas')
      res.status(500).json({ error: 'falha ao processar' })
    }
  })
  return r
}

export function contaRouter(manager, clientes) {
  const r = Router()
  r.use(authMiddleware(manager))
  r.use((req, res, next) => {
    if (!req.auth.cliente) throw httpError(403, 'só para contas de cliente')
    next()
  })
  const me = req => clientes.get(req.auth.cliente)

  r.get('/', async (req, res) => {
    const c = me(req)
    res.json({
      ...clienteView(c),
      limite: clientes.limiteDe(c),
      numeros: clientes.numerosDe(c.id).length,
      pagamentos: await clientes.pagamentos(c.id),
      marca: clientes.marca(),
      podePagar: !!clientes.plataforma.asaasApiKey
    })
  })
  // nome, telefone, CPF/CNPJ e troca de senha (pede a senha atual)
  r.put('/', async (req, res) => {
    const b = req.body || {}
    const patch = { nome: b.nome, telefone: b.telefone, cpfCnpj: b.cpfCnpj }
    if (b.senha) {
      if (!(await confereSenha(b.senhaAtual, me(req).senha_hash))) throw httpError(400, 'a senha atual não confere')
      patch.senha = b.senha
    }
    const c = await clientes.update(req.auth.cliente, patch)
    // trocou a senha: devolve uma sessão nova (a antiga deixa de valer)
    res.json({ ...clienteView(c), ...(b.senha ? { sessao: clientes.session(c) } : {}) })
  })
  r.post('/pagar', async (req, res) => res.json(await clientes.cobrar(req.auth.cliente)))
  return r
}

export function clientesRouter(manager, clientes, afiliados) {
  const r = Router()
  r.use(authMiddleware(manager))
  r.use((req, res, next) => {
    requireGlobal(req)
    next()
  })
  const id = req => Number(req.params.id)

  r.get('/', async (req, res) => res.json(await clientes.list()))
  // { nome, email, senha, telefone, cpfCnpj, dias, limiteNumeros, obs }
  r.post('/', async (req, res) => res.status(201).json(clienteView(await clientes.create(req.body || {}))))
  r.put('/:id', async (req, res) => res.json(clienteView(await clientes.update(id(req), req.body || {}))))
  r.delete('/:id', async (req, res) => {
    await clientes.remove(id(req), afiliados)
    res.json({ ok: true })
  })
  // { dias } (pode ser negativo para tirar)
  r.post('/:id/dias', async (req, res) => res.json(clienteView(await clientes.addDias(id(req), Number(req.body?.dias) || 0))))
  // pagamento recebido por fora: { valor, dias }
  r.post('/:id/pagamento', async (req, res) => res.json(clienteView(await clientes.pagamentoManual(id(req), req.body || {}))))
  r.get('/:id/pagamentos', async (req, res) => res.json(await clientes.pagamentos(id(req), 50)))
  // gera o link de pagamento para mandar ao cliente
  r.post('/:id/cobrar', async (req, res) => res.json(await clientes.cobrar(id(req))))
  // suporte: abre o painel como se fosse o cliente
  r.post('/:id/entrar', (req, res) => {
    const c = clientes.get(id(req))
    if (!c) throw httpError(404, 'cliente não encontrado')
    res.json(clientes.session(c))
  })
  return r
}

export function plataformaRouter(manager, clientes) {
  const r = Router()
  r.use(authMiddleware(manager))
  r.use((req, res, next) => {
    requireGlobal(req)
    next()
  })
  r.get('/', (req, res) => res.json(clientes.plataformaView()))
  r.put('/', async (req, res) => res.json(await clientes.savePlataforma(req.body || {})))
  r.post('/asaas/testar', async (req, res) => res.json(await clientes.asaas().check()))
  return r
}
