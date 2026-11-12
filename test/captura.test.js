import { test } from 'node:test'
import assert from 'node:assert/strict'
import { findLinks, storeOf } from '../src/afiliados/links.js'
import { linkCardThumb, messageText } from '../src/utils.js'
import { FlowEngine } from '../src/afiliados/fluxo.js'

test('captura: link curto antigo do Mercado Livre (mercadolivre.com/sec) é da loja', () => {
  assert.equal(storeOf('https://mercadolivre.com/sec/1h2s3Gx'), 'mercadolivre')
  assert.equal(storeOf('https://www.mercadolivre.com.br/p/MLB123'), 'mercadolivre')
  assert.equal(storeOf('https://mercadolivre.com.evil.io/x'), null)
  assert.deepEqual(findLinks('Fone 🔥 https://mercadolivre.com/sec/2AbC').map(l => l.loja), ['mercadolivre'])
})

test('captura: oferta postada com botões (Abrir/Copiar) tem texto e o link do botão', () => {
  const interativa = {
    key: { remoteJid: 'g@g.us', id: 'A1' },
    message: {
      viewOnceMessage: {
        message: {
          interactiveMessage: {
            body: { text: '*Fone Bluetooth*\nPor R$ 59' },
            nativeFlowMessage: {
              buttons: [
                { name: 'cta_url', buttonParamsJson: JSON.stringify({ display_text: 'Abrir', url: 'https://meli.la/abc' }) },
                { name: 'cta_copy', buttonParamsJson: JSON.stringify({ display_text: 'Copiar', copy_code: 'https://meli.la/abc' }) },
                { name: 'quick_reply', buttonParamsJson: 'não é json' }
              ]
            }
          }
        }
      }
    }
  }
  assert.equal(messageText(interativa), '*Fone Bluetooth*\nPor R$ 59\nhttps://meli.la/abc')
  // link já no corpo: não repete
  const noCorpo = { message: { interactiveMessage: { body: { text: 'Fone https://amzn.to/x' }, nativeFlowMessage: { buttons: [{ buttonParamsJson: '{"url":"https://amzn.to/x"}' }] } } } }
  assert.equal(messageText(noCorpo), 'Fone https://amzn.to/x')
  const modelo = { message: { templateMessage: { hydratedTemplate: { hydratedContentText: 'Panela', hydratedButtons: [{ urlButton: { displayText: 'Ver', url: 'https://s.shopee.com.br/x' } }] } } } }
  assert.equal(messageText(modelo), 'Panela\nhttps://s.shopee.com.br/x')
  // texto comum continua igual
  assert.equal(messageText({ message: { conversation: 'oi' } }), 'oi')
  assert.equal(messageText({ message: { protocolMessage: { type: 0 } } }), null)
})

test('captura: cartão do link com foto conta como oferta com foto', () => {
  assert.equal(linkCardThumb({ extendedTextMessage: { text: 'x', thumbnailDirectPath: '/v/t62/abc', mediaKey: 'k' } }), true)
  assert.equal(linkCardThumb({ ephemeralMessage: { message: { extendedTextMessage: { thumbnailDirectPath: '/v', mediaKey: 'k' } } } }), true)
  assert.equal(linkCardThumb({ extendedTextMessage: { text: 'sem cartão' } }), false)
  assert.equal(linkCardThumb(null), false)
})

test('captura: mesma mensagem lida por dois números roda uma vez, e no máximo 3 capturas de uma vez', async () => {
  const engine = new FlowEngine({})
  const a = { name: 'tekvo', flow: { nodes: [{ id: 'captura', type: 'gatilho.mensagem', params: { soComLink: true } }] } }
  let ativos = 0
  let pico = 0
  let feitas = 0
  const soltar = []
  engine.run = () => new Promise(resolve => {
    ativos++
    pico = Math.max(pico, ativos)
    soltar.push(() => {
      ativos--
      feitas++
      resolve()
    })
  })
  const msg = i => ({ id: `M${i}`, chat: 'g@g.us', texto: `oferta https://meli.la/${i}` })
  engine.onMessage(a, msg(1))
  engine.onMessage(a, { ...msg(1), instancia: 'outro' })
  for (let i = 2; i <= 6; i++) engine.onMessage(a, msg(i))
  // sem link não entra
  engine.onMessage(a, { id: 'S', chat: 'g@g.us', texto: 'bom dia' })
  await new Promise(r => setImmediate(r))
  assert.equal(ativos, 3)
  while (soltar.length) {
    soltar.shift()()
    await new Promise(r => setImmediate(r))
  }
  assert.equal(feitas, 6)
  assert.equal(pico, 3)
})
