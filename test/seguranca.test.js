import assert from 'node:assert/strict'
import { test } from 'node:test'
import { IpCounter, securityHeaders } from '../src/security.js'

test('contador por IP: bloqueia depois do teto e libera quando a janela passa', () => {
  const c = new IpCounter({ max: 3, windowMs: 1000 })
  const t = 1_000_000
  assert.equal(c.hit('1.1.1.1', t), false)
  c.hit('1.1.1.1', t)
  assert.equal(c.blocked('1.1.1.1', t), false)
  c.hit('1.1.1.1', t)
  assert.equal(c.blocked('1.1.1.1', t), true)
  assert.equal(c.blocked('2.2.2.2', t), false)
  assert.equal(c.blocked('1.1.1.1', t + 1001), false)
})

test('contador por IP não cresce sem limite (muitos IPs de uma vez)', () => {
  const c = new IpCounter({ max: 5, windowMs: 60_000, maxKeys: 100 })
  for (let i = 0; i < 1000; i++) c.hit(`10.0.${i >> 8}.${i & 255}`)
  assert.ok(c.map.size <= 100)
})

test('cabeçalhos de segurança: sem iframe de outro site, sem sniffing', () => {
  const headers = {}
  securityHeaders({}, { set: h => Object.assign(headers, h) }, () => {})
  assert.equal(headers['X-Frame-Options'], 'DENY')
  assert.equal(headers['X-Content-Type-Options'], 'nosniff')
  assert.match(headers['Content-Security-Policy'], /frame-ancestors 'none'/)
})
