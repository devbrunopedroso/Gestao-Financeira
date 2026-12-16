// Leitura tolerante do que o atalho manda (chave colada com sujeira, horário sem fuso)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseDeviceAuthHeader, tokenPrefixHint, generateDeviceToken } from '../lib/captures/device-key.ts'
import { parseNotifiedAt } from '../lib/captures/time.ts'

const { token, tokenPrefix } = generateDeviceToken()

test('chave: formatos aceitos', () => {
  for (const h of [
    `Bearer ${token}`,
    `bearer ${token}`,
    token,
    `Bearer  ${token}\n`,
    `Bearer ${token.slice(0, 20)}\n${token.slice(20)}`,
    `Bearer "${token}"`,
    `Bearer ${token.toUpperCase().replace('GF1', 'gf1')}`,
  ]) assert.equal(parseDeviceAuthHeader(h), token, JSON.stringify(h))
})

test('chave: formatos recusados', () => {
  for (const h of [null, '', 'Bearer', `Bearer ${token.slice(0, -1)}`, `Bearer ${token}0`, 'Basic abc']) {
    assert.equal(parseDeviceAuthHeader(h), null, JSON.stringify(h))
  }
})

test('chave truncada ainda identifica o aparelho pelo prefixo', () => {
  assert.equal(tokenPrefix, token.slice(4, 12))
  assert.equal(tokenPrefixHint(`Bearer ${token.slice(0, 30)}`), tokenPrefix)
  assert.equal(tokenPrefixHint('Bearer xyz'), null)
})

test('notifiedAt', () => {
  const iso = d => d && d.date.toISOString()
  assert.equal(iso(parseNotifiedAt('2026-12-15T17:00:05-03:00')), '2026-12-15T20:00:05.000Z')
  assert.equal(iso(parseNotifiedAt('2026-12-15T17:00:05Z')), '2026-12-15T17:00:05.000Z')
  assert.equal(parseNotifiedAt('2026-12-15T17:00:05-03:00').assumedTz, false)
  const noTz = parseNotifiedAt('2026-12-15 17:00:05')
  assert.equal(iso(noTz), '2026-12-15T20:00:05.000Z')
  assert.equal(noTz.assumedTz, true)
  assert.equal(parseNotifiedAt('15/12/2026 17:00'), null)
  assert.equal(parseNotifiedAt('ontem'), null)
})

import { parseLabeledText } from '../lib/captures/labeled.ts'

test('texto rotulado da automação', () => {
  assert.deepEqual(
    parseLabeledText('App: XP Investimentos\nTítulo: Cartão XP\nCorpo: Compra de R$ 23,00 APROVADA em RESPIRO CAFE via cartão digital.'),
    { app: 'XP Investimentos', title: 'Cartão XP', body: 'Compra de R$ 23,00 APROVADA em RESPIRO CAFE via cartão digital.' },
  )
  // Subtítulo vazio some; corpo com quebra de linha continua
  assert.deepEqual(
    parseLabeledText('Titulo: Compra no crédito\nSubtítulo: \nCorpo: Olá.\nVocê comprou R$ 10,00 em LOJA.'),
    { title: 'Compra no crédito', body: 'Olá.\nVocê comprou R$ 10,00 em LOJA.' },
  )
  // Sem rótulo: nada (o servidor usa o texto inteiro como corpo)
  assert.deepEqual(parseLabeledText('Compra de R$ 5,00 em PADARIA'), {})
})
