import assert from 'node:assert/strict'
import { test } from 'node:test'
import { hasUpdate, maskUrl, pickPlatform, readAnnotations, splitImage } from '../src/system.js'

test('splitImage separa registro e repositório', () => {
  assert.deepEqual(splitImage('ghcr.io/dhqdev/afiliado'), { host: 'ghcr.io', repo: 'dhqdev/afiliado' })
  assert.deepEqual(splitImage('ghcr.io/dhqdev/afiliado:latest'), { host: 'ghcr.io', repo: 'dhqdev/afiliado' })
})

test('pickPlatform escolhe a arquitetura da máquina e ignora a atestação', () => {
  const index = {
    manifests: [
      { digest: 'a', platform: { os: 'linux', architecture: 'amd64' } },
      { digest: 'b', platform: { os: 'linux', architecture: 'arm64' } },
      { digest: 'c', platform: { os: 'unknown', architecture: 'unknown' } }
    ]
  }
  assert.equal(pickPlatform(index, 'x64').digest, 'a')
  assert.equal(pickPlatform(index, 'arm64').digest, 'b')
  assert.equal(pickPlatform({ manifests: [] }, 'x64'), null)
})

test('hasUpdate só responde quando sabe as duas versões', () => {
  assert.equal(hasUpdate({ revision: 'abc' }, { revision: 'abc' }), false)
  assert.equal(hasUpdate({ revision: 'abc' }, { revision: 'def' }), true)
  assert.equal(hasUpdate({ revision: '' }, { revision: 'def' }), null)
  assert.equal(hasUpdate({ revision: 'abc' }, null), null)
})

test('maskUrl esconde o segredo do webhook', () => {
  assert.equal(maskUrl('https://portainer.exemplo.com/api/webhooks/0f1e2d3c-aaaa-bbbb'), 'https://portainer.exemplo.com/api/webhooks/0f1e…')
  assert.equal(maskUrl(''), '')
})

test('readAnnotations lê a revisão gravada pelo CI no índice', () => {
  assert.equal(readAnnotations({ annotations: { 'org.opencontainers.image.revision': 'abc' } })['org.opencontainers.image.revision'], 'abc')
  assert.equal(readAnnotations({ annotations: {} }), null)
  assert.equal(readAnnotations({}), null)
})
