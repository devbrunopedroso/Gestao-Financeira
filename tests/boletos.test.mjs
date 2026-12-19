// Roda com: npm test. Códigos montados para o teste (beneficiário fictício).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseBoletoCode, formatBoletoCode, findBoletos } from '../lib/boletos/code.ts'
import { pendingStage, daysUntil, dueLabel } from '../lib/boletos/stages.ts'

const now = new Date('2026-12-18T12:00:00Z')

// Dígitos verificadores calculados aqui, à parte do código testado
const dv10 = s => {
  const sum = [...s].reverse().reduce((t, c, i) => t + [...String(c * (i % 2 ? 1 : 2))].reduce((a, b) => a + +b, 0), 0)
  return String((10 - (sum % 10)) % 10)
}
const weighted = s => [...s].reverse().reduce((t, c, i) => t + c * (2 + (i % 8)), 0) % 11
const bankBarcode = (factor, cents, free = '1234567890123456789012345') => {
  const tail = String(factor).padStart(4, '0') + String(cents).padStart(10, '0')
  const d = 11 - weighted('3419' + tail + free)
  return '3419' + (d >= 10 ? 1 : d) + tail + free
}
const bankLine = barcode => {
  const free = barcode.slice(19)
  return [barcode.slice(0, 4) + free.slice(0, 5), free.slice(5, 15), free.slice(15)]
    .map(f => f + dv10(f)).join('') + barcode.slice(4, 19)
}
const utilityLine = cents => {
  const rest = '826' + String(cents).padStart(11, '0') + '1234' + '5'.repeat(25)
  const barcode = '826' + dv10(rest) + rest.slice(3)
  return barcode.match(/.{11}/g).map(b => b + dv10(b)).join('')
}

test('boleto bancário: lê vencimento e valor', () => {
  const code = bankLine(bankBarcode(1676, 19019))
  assert.deepEqual(parseBoletoCode(code, now), { code, dueDate: '2026-12-30', amount: 190.19 })
  assert.deepEqual(parseBoletoCode(formatBoletoCode(code), now)?.code, code)
})

test('fator de vencimento: antes e depois da virada de 2025', () => {
  const due = (factor, at) => parseBoletoCode(bankLine(bankBarcode(factor, 100)), new Date(at)).dueDate
  assert.equal(due(9999, '2025-02-01'), '2025-02-21')
  assert.equal(due(1000, '2025-02-01'), '2025-02-22')
  assert.equal(due(0, '2025-02-01'), null)
})

test('código de barras de 44 dígitos vira linha digitável', () => {
  const barcode = bankBarcode(1676, 19019)
  assert.equal(parseBoletoCode(barcode, now).code, bankLine(barcode))
})

test('dígito trocado ou faltando é recusado', () => {
  const code = bankLine(bankBarcode(1676, 19019))
  for (const i of [3, 15, 28, 32, 35, 46]) {
    const wrong = code.slice(0, i) + ((+code[i] + 1) % 10) + code.slice(i + 1)
    assert.equal(parseBoletoCode(wrong, now), null, `posição ${i}`)
  }
  assert.equal(parseBoletoCode(code.slice(1), now), null)
  assert.equal(parseBoletoCode('', now), null)
})

test('conta de concessionária: valor do código, vencimento do texto', () => {
  const code = utilityLine(8745)
  assert.deepEqual(parseBoletoCode(code, now), { code, dueDate: null, amount: 87.45 })
  const [found] = findBoletos(`Vencimento: 05/01/2027\n${formatBoletoCode(code)}\n`, now)
  assert.equal(found.code, code)
  assert.equal(found.dueDate, '2027-01-05')
})

test('página de boleto: as duas vias contam como um só', () => {
  const code = bankLine(bankBarcode(1676, 19019))
  const copy = `341-7 ${formatBoletoCode(code)}\nVencimento\n30/12/2026\nBeneficiário\nLOJA TESTE CNPJ/CPF: 00\nRUA X\n`
  assert.deepEqual(findBoletos(copy + copy, now), [
    { code, dueDate: '2026-12-30', amount: 190.19, beneficiary: 'LOJA TESTE' },
  ])
})

test('avisos: 10, 5 e 2 dias, uma vez cada', () => {
  const due = '2026-12-30'
  assert.equal(pendingStage(due, '2026-12-19', []), null) // 11 dias
  assert.equal(pendingStage(due, '2026-12-20', []), 10)
  assert.equal(pendingStage(due, '2026-12-21', [10]), null)
  assert.equal(pendingStage(due, '2026-12-25', [10]), 5)
  assert.equal(pendingStage(due, '2026-12-28', [5, 10]), 2)
  assert.equal(pendingStage(due, '2026-12-29', [2, 5, 10]), null)
})

test('avisos: cron perdido recupera, manual não conta, vencido não avisa', () => {
  assert.equal(pendingStage('2026-12-30', '2026-12-23', []), 10)
  assert.equal(pendingStage('2026-12-30', '2026-12-30', [10, 5]), 2)
  assert.equal(pendingStage('2026-12-30', '2026-12-20', [null]), 10)
  assert.equal(pendingStage('2026-12-30', '2026-12-31', []), null)
})

test('contagem de dias', () => {
  assert.equal(daysUntil('2027-01-02', '2026-12-30'), 3)
  assert.equal(dueLabel(1), 'vence amanhã')
  assert.equal(dueLabel(-3), 'venceu há 3 dias')
})
