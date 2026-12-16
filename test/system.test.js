import assert from 'node:assert/strict'
import { test } from 'node:test'
import { parseRef, sameRepo } from '../src/docker.js'
import { cleanVersion, hasUpdate, pickPlatform, readAnnotations, splitImage } from '../src/system.js'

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

test('cleanVersion só aceita versão semântica', () => {
  assert.equal(cleanVersion('v1.4.2'), '1.4.2')
  assert.equal(cleanVersion('1.10.0'), '1.10.0')
  assert.equal(cleanVersion('latest'), '')
  assert.equal(cleanVersion(''), '')
  assert.equal(cleanVersion(undefined), '')
})

test('parseRef separa repositório, tag e digest', () => {
  assert.deepEqual(parseRef('ghcr.io/dhqdev/afiliado:latest@sha256:abc'), { repo: 'ghcr.io/dhqdev/afiliado', tag: 'latest', digest: 'sha256:abc' })
  assert.deepEqual(parseRef('ghcr.io/dhqdev/afiliado'), { repo: 'ghcr.io/dhqdev/afiliado', tag: '', digest: '' })
  assert.deepEqual(parseRef('registro:5000/x/y:1.2.3'), { repo: 'registro:5000/x/y', tag: '1.2.3', digest: '' })
  assert.ok(sameRepo('ghcr.io/DHQdev/afiliado:latest@sha256:abc', 'ghcr.io/dhqdev/afiliado'))
  assert.ok(!sameRepo('afiliado-local:dev', 'ghcr.io/dhqdev/afiliado'))
})

test('readAnnotations lê a revisão gravada pelo CI no índice', () => {
  assert.equal(readAnnotations({ annotations: { 'org.opencontainers.image.revision': 'abc' } })['org.opencontainers.image.revision'], 'abc')
  assert.equal(readAnnotations({ annotations: {} }), null)
  assert.equal(readAnnotations({}), null)
})
