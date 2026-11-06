import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Asaas } from '../src/clientes/asaas.js'
import { confereSenha, hashSenha, situacao } from '../src/clientes/service.js'

test('senha: confere a certa e recusa a errada', async () => {
  const h = await hashSenha('senha-forte-123')
  assert.match(h, /^scrypt\$/)
  assert.equal(await confereSenha('senha-forte-123', h), true)
  assert.equal(await confereSenha('outra', h), false)
  assert.equal(await confereSenha('x', 'lixo'), false)
})

test('situação do cliente: pendente, ativo, vencido e bloqueado', () => {
  const agora = Date.now()
  assert.equal(situacao({ status: 'ativo', pago_ate: null }), 'pendente')
  assert.equal(situacao({ status: 'ativo', pago_ate: new Date(agora + 86_400_000) }), 'ativo')
  assert.equal(situacao({ status: 'ativo', pago_ate: new Date(agora - 1000) }), 'vencido')
  assert.equal(situacao({ status: 'bloqueado', pago_ate: new Date(agora + 86_400_000) }), 'bloqueado')
  assert.equal(situacao(null), 'bloqueado')
})

test('Asaas: cobrança vai para o sandbox com a chave no cabeçalho', async () => {
  const calls = []
  const fake = async (url, opts) => {
    calls.push({ url, opts })
    return { ok: true, status: 200, json: async () => ({ id: 'pay_1', invoiceUrl: 'https://x' }) }
  }
  const a = new Asaas({ apiKey: '$aact_teste', ambiente: 'sandbox' }, fake)
  const p = await a.createPayment({ customer: 'cus_1', valor: 49.9, forma: 'PIX', vencimento: '2026-11-09', descricao: 'Plano', ref: 'pagamento:1' })
  assert.equal(p.id, 'pay_1')
  assert.equal(calls[0].url, 'https://api-sandbox.asaas.com/v3/payments')
  assert.equal(calls[0].opts.headers.access_token, '$aact_teste')
  const body = JSON.parse(calls[0].opts.body)
  assert.equal(body.billingType, 'PIX')
  assert.equal(body.value, 49.9)
  assert.equal(body.externalReference, 'pagamento:1')
})

test('Asaas: erro da API vira mensagem legível', async () => {
  const fake = async () => ({ ok: false, status: 400, json: async () => ({ errors: [{ description: 'CPF inválido' }] }) })
  const a = new Asaas({ apiKey: 'k', ambiente: 'producao' }, fake)
  await assert.rejects(a.createCustomer({ nome: 'A', cpfCnpj: '1' }), /Asaas: CPF inválido/)
  await assert.rejects(new Asaas({ apiKey: '' }).check(), /chave da API do Asaas/)
})
