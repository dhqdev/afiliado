import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Instance } from '../src/instance-manager.js'

const selfIn = (meta, user) => Instance.prototype.selfIn.call({}, meta, { user })

test('selfIn acha o próprio número pelo telefone', () => {
  const meta = { participants: [{ id: '5511888880000@s.whatsapp.net' }, { id: '5511999990000@s.whatsapp.net', admin: 'admin' }] }
  assert.equal(selfIn(meta, { id: '5511999990000:12@s.whatsapp.net' })?.admin, 'admin')
})

test('selfIn acha o próprio número em grupo que identifica por LID', () => {
  const meta = { participants: [{ id: '111@lid', phoneNumber: '5511888880000@s.whatsapp.net' }, { id: '222@lid', admin: 'superadmin' }] }
  assert.equal(selfIn(meta, { id: '5511999990000:3@s.whatsapp.net', lid: '222:3@lid' })?.admin, 'superadmin')
})

test('selfIn devolve undefined quando o número não está no grupo', () => {
  assert.equal(selfIn({ participants: [{ id: '5511888880000@s.whatsapp.net' }] }, { id: '5511999990000@s.whatsapp.net' }), undefined)
})
