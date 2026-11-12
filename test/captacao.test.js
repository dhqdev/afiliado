import assert from 'node:assert/strict'
import { test } from 'node:test'
import { csvContatos, digitos } from '../src/afiliados/captacao.js'

test('captação: número do JID', () => {
  assert.equal(digitos('5511999990000@s.whatsapp.net'), '5511999990000')
  assert.equal(digitos('5511999990000:3@s.whatsapp.net'), '5511999990000')
  assert.equal(digitos('123@lid'), null)
})

test('captação: planilha escapa aspas, ponto e vírgula e fórmulas', () => {
  const csv = csvContatos([
    { phone: '5511999990000', nome: 'Ana; "Promo"', grupo_nome: '=HYPERLINK("x")', admin: true, captado_em: '2026-11-12T10:00:00Z' },
    { phone: null, nome: 'Tati', grupo_nome: 'Achados', admin: false, captado_em: null }
  ]).split('\n')
  assert.equal(csv[0], 'numero;nome;grupo;admin;captado_em')
  assert.equal(csv[1], `5511999990000;"Ana; ""Promo""";"'=HYPERLINK(""x"")";sim;2026-11-12T10:00:00.000Z`)
  assert.equal(csv[2], ';Tati;Achados;;')
})
