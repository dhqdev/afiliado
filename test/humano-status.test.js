import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PACE_PRESETS, effectiveTiming, normalizeTiming, readingDuration, typingPlan } from '../src/humanizer.js'
import { Instance, normalizeSettings } from '../src/instance-manager.js'

const base = { enabled: true, reactionMinMs: 1500, reactionMaxMs: 4000, typingCharsPerSec: 12, typingMinMs: 1500, typingMaxMs: 12000, autoReadMinMs: 2000, autoReadMaxMs: 10000, offlineAfterMs: 45000 }

test('ritmo: ambiente < preset < ajuste à mão', () => {
  assert.equal(effectiveTiming(base, {}).reactionMinMs, 1500)
  assert.equal(effectiveTiming(base, { pace: 'calmo' }).reactionMinMs, PACE_PRESETS.calmo.values.reactionMinMs)
  assert.equal(effectiveTiming(base, { pace: 'calmo', timing: { reactionMinMs: 2000 } }).reactionMinMs, 2000)
  // mínimo acima do máximo é corrigido
  const t = effectiveTiming(base, { timing: { reactionMinMs: 9000 } })
  assert.ok(t.reactionMaxMs >= t.reactionMinMs)
})

test('ajustes de tempo: só chaves conhecidas e dentro dos limites', () => {
  assert.deepEqual(normalizeTiming({ typingCharsPerSec: 500, reactionMinMs: '2500', hacker: 1, typingMaxMs: '' }), { typingCharsPerSec: 60, reactionMinMs: 2500 })
  const s = normalizeSettings({ pace: 'turbo', statusEnabled: 1, timing: { readingCharsPerSec: 1 } })
  assert.equal(s.pace, 'natural')
  assert.equal(s.statusEnabled, true)
  assert.equal(s.timing.readingCharsPerSec, 5)
})

test('tempo de leitura cresce com o texto e tem teto', () => {
  const r = () => 0.5
  assert.equal(readingDuration(0, 25, r), 0)
  assert.ok(readingDuration(50, 25, r) < readingDuration(150, 25, r))
  assert.equal(readingDuration(100000, 25, r), 8000)
})

test('digitando com pausa só em texto longo', () => {
  const r = () => 0.5
  assert.equal(typingPlan(3000, {}, r).length, 1)
  const plan = typingPlan(10000, {}, r)
  assert.deepEqual(plan.map(p => p.state), ['composing', 'paused', 'composing'])
  assert.equal(typingPlan(10000, { pauses: false }, r).length, 1)
  assert.equal(typingPlan(10000, { state: 'recording' }, r).length, 1)
})

test('status: precisa estar ligado e manda para a lista com cor e fonte', async () => {
  const sent = []
  const sock = { user: { id: '5511900000000:3@s.whatsapp.net' }, sendMessage: async (jid, msg, opts) => (sent.push({ jid, msg, opts }), { key: { id: 'ST1' } }), sendPresenceUpdate: async () => {} }
  const inst = new Instance({}, { name: 'teste', settings: { statusEnabled: false, timing: {} } })
  inst.sock = sock
  inst.status = 'open'
  inst.lastRecvAt = Date.now() // tráfego recente: envia sem ping antes
  await assert.rejects(inst.sendStatus({ type: 'text', content: 'oi', statusJidList: ['5511988887777'] }), /desligado/)
  inst.settings = normalizeSettings({ statusEnabled: true })
  inst.settings.timing = {}
  Object.defineProperty(inst, 'timing', { value: { ...base, enabled: false } })
  await assert.rejects(inst.sendStatus({ type: 'gif', content: 'x', statusJidList: ['1'] }), /type/)
  const out = await inst.sendStatus({ type: 'text', content: 'Promoção hoje', backgroundColor: '#ff0000', font: 2, statusJidList: ['5511988887777', '5511988887777'] })
  assert.equal(out.recipients, 1)
  assert.equal(sent[0].jid, 'status@broadcast')
  assert.deepEqual(sent[0].opts.statusJidList, ['5511988887777@s.whatsapp.net', '5511900000000@s.whatsapp.net'])
  assert.equal(sent[0].opts.backgroundColor, '#ff0000')
  assert.equal(sent[0].opts.font, 2)
  await inst.sendStatus({ type: 'image', content: 'https://x/promo.jpg', caption: 'oferta', statusJidList: ['5511988887777'] })
  assert.deepEqual(sent[1].msg, { image: { url: 'https://x/promo.jpg' }, caption: 'oferta' })
})
