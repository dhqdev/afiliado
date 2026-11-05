import { test } from 'node:test'
import assert from 'node:assert/strict'
import { proto } from 'baileys'
import { generateRegistrationNode } from 'baileys/lib/Utils/validate-connection.js'
import { MACOS_DESKTOP } from '../src/instance-manager.js'

// com o sub-tipo DARWIN/WIN32 o WhatsApp fecha com 428 antes do QR; tem que ficar WEB_BROWSER
test('aparelho macOS desktop com histórico completo, sem o sub-tipo DARWIN', () => {
  const creds = {
    registrationId: 1,
    signedPreKey: { keyId: 1, keyPair: { public: Buffer.alloc(32) }, signature: Buffer.alloc(64) },
    signedIdentityKey: { public: Buffer.alloc(32) }
  }
  const node = generateRegistrationNode(creds, { version: [2, 3000, 1], browser: MACOS_DESKTOP, syncFullHistory: true, countryCode: 'BR' })
  assert.equal(node.webInfo.webSubPlatform, proto.ClientPayload.WebInfo.WebSubPlatform.WEB_BROWSER)
  const companion = proto.DeviceProps.decode(node.devicePairingData.deviceProps)
  assert.equal(companion.os, 'macOS')
  assert.equal(companion.platformType, proto.DeviceProps.PlatformType.DESKTOP)
  assert.equal(companion.requireFullSync, true)
})
