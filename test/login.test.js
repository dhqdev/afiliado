import assert from 'node:assert/strict'
import { test } from 'node:test'
import { config } from '../src/config.js'
import { authenticate, checkSession, login } from '../src/auth.js'

const manager = { findByToken: () => null }

test('login por usuário e senha gera sessão que abre o painel', () => {
  Object.assign(config, { apiKey: 'k'.repeat(32), panelUser: 'david', panelPassword: 'senha-forte-123' })
  assert.equal(login('david', 'errada'), null)
  assert.equal(login('outro', 'senha-forte-123'), null)
  const s = login('David ', 'senha-forte-123')
  assert.ok(s.token.startsWith('s1.'))
  assert.deepEqual(authenticate(manager, s.token), { global: true, session: true })
  assert.equal(checkSession(s.token.slice(0, -2) + 'xx'), false)
  // trocar a senha derruba as sessões abertas
  config.panelPassword = 'outra-senha-456'
  assert.equal(checkSession(s.token), false)
})

test('sem PANEL_PASSWORD o login por senha fica desligado', () => {
  Object.assign(config, { panelPassword: '' })
  assert.equal(login('admin', ''), null)
})
