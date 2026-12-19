/**
 * Leitura da linha digitável de boletos (FEBRABAN). Sem dependências: usado no
 * servidor (PDF) e no navegador (código colado à mão).
 *  - Boleto bancário: 47 dígitos, com vencimento e valor embutidos
 *  - Arrecadação (água, luz, tributos): 48 dígitos, começa com 8, sem vencimento
 */

export interface BoletoCode {
  /** Linha digitável só com dígitos (47 ou 48) */
  code: string
  /** YYYY-MM-DD, quando o código traz o vencimento */
  dueDate: string | null
  amount: number | null
}

export interface BoletoData extends BoletoCode {
  beneficiary: string | null
}

const DAY_MS = 24 * 60 * 60 * 1000

function mod10(digits: string): number {
  let sum = 0
  for (let i = digits.length - 1, weight = 2; i >= 0; i--, weight = 3 - weight) {
    const n = Number(digits[i]) * weight
    sum += n > 9 ? n - 9 : n
  }
  return (10 - (sum % 10)) % 10
}

/** Soma ponderada com pesos 2..9 da direita para a esquerda, resto por 11 */
function rest11(digits: string): number {
  let sum = 0
  for (let i = digits.length - 1, weight = 2; i >= 0; i--, weight = weight === 9 ? 2 : weight + 1) {
    sum += Number(digits[i]) * weight
  }
  return sum % 11
}

function bankCheckDigit(digits: string): number {
  const d = 11 - rest11(digits)
  return d === 0 || d === 10 || d === 11 ? 1 : d
}

function utilityCheckDigit(digits: string, identifier: string): number {
  if (identifier === '6' || identifier === '7') return mod10(digits)
  const r = rest11(digits)
  return r < 2 ? 0 : 11 - r
}

/**
 * Fator de vencimento (4 dígitos) em data. O fator estourou em 21/02/2025
 * (9999) e recomeçou em 1000 no dia seguinte: cada fator vale para duas datas,
 * separadas por 9000 dias, e a certa é a mais próxima de hoje.
 */
function dueDateFromFactor(factor: number, now: Date): string | null {
  if (factor < 1000) return null
  const first = Date.UTC(1997, 9, 7) + factor * DAY_MS
  const second = first + 9000 * DAY_MS
  const closest = Math.abs(first - now.getTime()) < Math.abs(second - now.getTime()) ? first : second
  return new Date(closest).toISOString().slice(0, 10)
}

function parseBank(code: string, now: Date): BoletoCode | null {
  const fields = [code.slice(0, 10), code.slice(10, 21), code.slice(21, 32)]
  if (fields.some(f => mod10(f.slice(0, -1)) !== Number(f.slice(-1)))) return null

  const free = fields[0].slice(4, 9) + fields[1].slice(0, 10) + fields[2].slice(0, 10)
  const tail = code.slice(33)
  if (bankCheckDigit(code.slice(0, 4) + tail + free) !== Number(code[32])) return null

  const cents = Number(tail.slice(4))
  return {
    code,
    dueDate: dueDateFromFactor(Number(tail.slice(0, 4)), now),
    amount: cents > 0 ? cents / 100 : null,
  }
}

function parseUtility(code: string): BoletoCode | null {
  if (code[0] !== '8' || !'6789'.includes(code[2])) return null
  const blocks = [0, 12, 24, 36].map(i => code.slice(i, i + 12))
  if (blocks.some(b => utilityCheckDigit(b.slice(0, 11), code[2]) !== Number(b[11]))) return null

  const barcode = blocks.map(b => b.slice(0, 11)).join('')
  if (utilityCheckDigit(barcode.slice(0, 3) + barcode.slice(4), code[2]) !== Number(barcode[3])) return null

  // Identificador 6 e 8: valor em reais; 7 e 9: quantidade de moeda/referência
  const cents = code[2] === '6' || code[2] === '8' ? Number(barcode.slice(4, 15)) : 0
  return { code, dueDate: null, amount: cents > 0 ? cents / 100 : null }
}

/** Código de barras (44 dígitos) para linha digitável */
function barcodeToLine(barcode: string): string {
  if (barcode[0] === '8') {
    return [0, 11, 22, 33]
      .map(i => barcode.slice(i, i + 11))
      .map(b => b + utilityCheckDigit(b, barcode[2]))
      .join('')
  }
  const free = barcode.slice(19)
  const fields = [barcode.slice(0, 4) + free.slice(0, 5), free.slice(5, 15), free.slice(15, 25)]
  return fields.map(f => f + mod10(f)).join('') + barcode.slice(4, 19)
}

/** Valida os dígitos verificadores. null = código inválido ou incompleto */
export function parseBoletoCode(raw: string, now = new Date()): BoletoCode | null {
  const digits = raw.replace(/\D/g, '')
  const code = digits.length === 44 ? barcodeToLine(digits) : digits
  if (code.length === 47) return parseBank(code, now)
  if (code.length === 48) return parseUtility(code)
  return null
}

/** Com pontos e espaços, como impresso no boleto */
export function formatBoletoCode(code: string): string {
  if (code.length === 47) {
    return code.replace(/^(\d{5})(\d{5})(\d{5})(\d{6})(\d{5})(\d{6})(\d)(\d{14})$/, '$1.$2 $3.$4 $5.$6 $7 $8')
  }
  return code.replace(/(\d{11})(\d)/g, '$1-$2 ').trim()
}

const LINE_RE = new RegExp(
  '(?<!\\d)(?:' +
  '\\d{5}\\.?\\d{5}\\s*\\d{5}\\.?\\d{6}\\s*\\d{5}\\.?\\d{6}\\s*\\d\\s*\\d{14}' +
  '|8\\d{10}[-\\s]*\\d(?:\\s*\\d{11}[-\\s]*\\d){3}' +
  '|\\d{44}' +
  ')(?!\\d)', 'g')

function brDateToIso(text: string | undefined): string | null {
  const m = text?.match(/(\d{2})\/(\d{2})\/(\d{4})/)
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null
}

function findBeneficiary(text: string): string | null {
  const m = text.match(/(?:^|\n)\s*(?:Benefici[áa]rio|Cedente)[ \t]*:?[ \t]*\n?[ \t]*([^\n]+)/i)
  const name = m?.[1].replace(/\s*-?\s*(?:CNPJ|CPF)\b.*$/i, '').trim()
  return name && /[a-zà-ú]{3}/i.test(name) ? name.slice(0, 120) : null
}

/** Boletos encontrados no texto de uma página (via do pagador e ficha repetem o código) */
export function findBoletos(text: string, now = new Date()): BoletoData[] {
  const found: BoletoData[] = []
  for (const match of text.match(LINE_RE) || []) {
    const parsed = parseBoletoCode(match, now)
    if (!parsed || found.some(f => f.code === parsed.code)) continue
    found.push({ ...parsed, beneficiary: findBeneficiary(text) })
  }
  // Sem vencimento no código, usa o impresso (só se a página tiver um boleto)
  if (found.length === 1 && !found[0].dueDate) {
    found[0].dueDate = brDateToIso(text.match(/Vencimento[^\d]{0,40}\d{2}\/\d{2}\/\d{4}/i)?.[0])
  }
  return found
}
