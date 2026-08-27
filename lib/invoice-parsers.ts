/**
 * Parsers de fatura de cartão de crédito (CSV e PDF).
 * Mantidos fora do route handler porque route.ts só pode exportar os verbos HTTP.
 */

export interface ParsedTransaction {
  date: string       // YYYY-MM-DD
  description: string
  amount: number
  cardholder: string
  installment: string
  card: string
}

/** Identificação da fatura processada (qual competência foi rodada) */
export interface InvoiceInfo {
  dueDate: string | null   // YYYY-MM-DD
  month: number | null     // mês de competência (mês do vencimento)
  year: number | null
  label: string | null     // ex: "mar/2026"
  totalAmount: number | null
}

const MONTH_LABELS = [
  'jan', 'fev', 'mar', 'abr', 'mai', 'jun',
  'jul', 'ago', 'set', 'out', 'nov', 'dez',
]

/**
 * Remove lixo antes do header %PDF e depois do último %%EOF.
 * Faturas baixadas pelo app do Inter chegam com um bloco de bytes zerados
 * antes do header, o que faz o pdfjs abortar com "Invalid Root reference".
 */
export function sanitizePdfBuffer(buffer: Buffer): Buffer {
  const start = buffer.indexOf('%PDF')
  if (start < 0) return buffer

  let end = buffer.lastIndexOf('%%EOF')
  end = end < 0 ? buffer.length : end + 5

  return start === 0 && end === buffer.length ? buffer : buffer.subarray(start, end)
}

/** Extrai vencimento e total da fatura para identificar a competência processada */
export function extractInvoiceInfo(text: string): InvoiceInfo {
  const empty: InvoiceInfo = { dueDate: null, month: null, year: null, label: null, totalAmount: null }

  // Inter: "Data de Vencimento\n20/03/2026" | Itaú: "Vencimento: 16/02/2026"
  const dueMatch =
    text.match(/Data de Vencimento\s*[\r\n\t ]*(\d{2})\/(\d{2})\/(\d{4})/i) ||
    text.match(/Vencimento:?\s*(\d{2})\/(\d{2})\/(\d{4})/i)

  if (!dueMatch) return empty

  const [, day, month, year] = dueMatch
  const monthNum = parseInt(month, 10)
  const yearNum = parseInt(year, 10)

  // Total: "Total da sua fatura R$ 644,32" (Inter) ou "Total desta fatura R$ ..." (Itaú)
  const totalMatch = text.match(
    /Total (?:da sua|desta|dessa) fatura\s*[\r\n\t ]*R\$\s*([\d.,]+)/i
  )

  return {
    dueDate: `${year}-${month}-${day}`,
    month: monthNum,
    year: yearNum,
    label: monthNum >= 1 && monthNum <= 12 ? `${MONTH_LABELS[monthNum - 1]}/${year}` : null,
    totalAmount: totalMatch ? parseBRL(totalMatch[1]) : null,
  }
}

// ===== CSV PARSER (XP, Nubank, etc.) =====
export function parseCSV(text: string): { bank: string; transactions: ParsedTransaction[] } {
  const lines = text.split('\n').filter(l => l.trim())
  if (lines.length < 2) return { bank: 'CSV', transactions: [] }

  const header = lines[0].toLowerCase()
  const transactions: ParsedTransaction[] = []

  // XP format: Data;Estabelecimento;Portador;Valor;Parcela
  if (header.includes('estabelecimento') && header.includes(';')) {
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(';').map(c => c.trim())
      if (cols.length < 4) continue

      const amount = parseBRL(cols[3])
      if (amount <= 0) continue // skip payments

      const dateParts = cols[0].split('/')
      const isoDate = dateParts.length === 3
        ? `${dateParts[2]}-${dateParts[1].padStart(2, '0')}-${dateParts[0].padStart(2, '0')}`
        : ''

      transactions.push({
        date: isoDate,
        description: cols[1],
        amount,
        cardholder: cols[2]?.trim() || '',
        installment: cols[4] || '-',
        card: '',
      })
    }
    return { bank: 'XP', transactions }
  }

  // Nubank format: date,title,amount (comma separated)
  if (header.includes('title') || header.includes('amount')) {
    const sep = header.includes('\t') ? '\t' : ','
    for (let i = 1; i < lines.length; i++) {
      const cols = lines[i].split(sep).map(c => c.trim())
      if (cols.length < 3) continue

      const amount = parseFloat(cols[2]?.replace(',', '.') || '0')
      if (amount <= 0) continue

      transactions.push({
        date: cols[0] || '',
        description: cols[1] || '',
        amount,
        cardholder: '',
        installment: '-',
        card: '',
      })
    }
    return { bank: 'Nubank', transactions }
  }

  // Generic CSV: try semicolon then comma
  const sep = lines[0].includes(';') ? ';' : ','
  for (let i = 1; i < lines.length; i++) {
    const cols = lines[i].split(sep).map(c => c.trim())
    if (cols.length < 2) continue

    // Try to find amount in last column
    const lastCol = cols[cols.length - 1]
    const amount = parseBRL(lastCol)
    if (amount <= 0) continue

    const description = cols.slice(1, -1).join(' ').trim() || cols[0]
    const dateParts = cols[0].split('/')
    const isoDate = dateParts.length === 3
      ? `${dateParts[2]}-${dateParts[1].padStart(2, '0')}-${dateParts[0].padStart(2, '0')}`
      : cols[0]

    transactions.push({
      date: isoDate,
      description,
      amount,
      cardholder: '',
      installment: '-',
      card: '',
    })
  }
  return { bank: 'CSV', transactions }
}

// ===== ITAÚ PDF PARSER =====
export function parseItauPDF(text: string): ParsedTransaction[] {
  const transactions: ParsedTransaction[] = []

  // Extract year from the document (look for "Vencimento: DD/MM/YYYY")
  const yearMatch = text.match(/Vencimento:\s*\d{2}\/\d{2}\/(\d{4})/)
  const invoiceYear = yearMatch ? yearMatch[1] : new Date().getFullYear().toString()

  // Find the cardholder section
  const cardholderMatch = text.match(/Titular\s+(.+?)(?:\n|Cartão)/)
  const cardholder = cardholderMatch ? cardholderMatch[1].trim() : ''

  // Pattern for Itaú transactions: DD/MM DESCRIPTION VALUE
  // The text extraction gives us lines like:
  // "08/01 AUTO POSTO S-CT PRIMOS 206,60"
  // followed by category lines like "VEÍCULOS .PONTA GROSSA"
  const txRegex = /(\d{2}\/\d{2})\s+(.+?)\s+(\d{1,3}(?:\.\d{3})*,\d{2})/g
  let match

  while ((match = txRegex.exec(text)) !== null) {
    const [, dateStr, rawDesc, amountStr] = match
    const amount = parseBRL(amountStr)
    if (amount <= 0) continue

    // Clean description: remove "-CT" artifacts from Itaú two-column text extraction
    const description = rawDesc
      .replace(/-CT\s*/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()

    // Skip summary lines
    if (description.match(/^(Total|Lançamentos|Saldo|Pagamento|Limite|Juros|IOF|CET|Encargos|Multa|Valor)/i)) continue
    if (description.match(/fatura/i)) continue

    // Build date: DD/MM + year from invoice
    const [day, month] = dateStr.split('/')
    const isoDate = `${invoiceYear}-${month}-${day}`

    transactions.push({
      date: isoDate,
      description,
      amount,
      cardholder,
      installment: '-',
      card: '',
    })
  }

  return transactions
}

// ===== INTER PDF PARSER =====
export function parseInterPDF(text: string): ParsedTransaction[] {
  const transactions: ParsedTransaction[] = []

  // Inter format has sections like:
  // CARTÃO 5364****3145
  // Data Movimentação Beneficiário Valor
  // 14 de jan. 2026 PAGAMENTO ON LINE - + R$ 955,51
  // 16 de jan. 2026 ABAST SHELL BOX - R$ 133,02

  const monthMap: Record<string, string> = {
    'jan': '01', 'fev': '02', 'mar': '03', 'abr': '04',
    'mai': '05', 'jun': '06', 'jul': '07', 'ago': '08',
    'set': '09', 'out': '10', 'nov': '11', 'dez': '12',
  }

  let currentCard = ''

  const lines = text.split('\n')

  for (const line of lines) {
    const trimmed = line.trim()

    // Detect card section
    const cardMatch = trimmed.match(/CARTÃO\s+([\d*]+)/)
    if (cardMatch) {
      currentCard = cardMatch[1]
      continue
    }

    // Skip header and summary lines
    if (trimmed.startsWith('Data') && trimmed.includes('Movimentação')) continue
    if (trimmed.startsWith('Total ')) continue

    // Parse transaction line: "DD de MMM. YYYY DESCRIPTION - R$ VALUE"
    // or "DD de MMM. YYYY DESCRIPTION (Parcela XX de YY) - R$ VALUE"
    const txMatch = trimmed.match(
      /^(\d{1,2})\s+de\s+(\w{3})\.?\s+(\d{4})\s+(.+?)\s+-\s+([+-]?\s*R\$\s*[\d.,]+)/
    )

    if (txMatch) {
      const [, day, monthAbbr, year, rawDesc, amountStr] = txMatch
      const month = monthMap[monthAbbr.toLowerCase()] || '01'
      const amount = parseBRL(amountStr)

      // Skip payments (positive amounts with + sign, or "PAGAMENTO")
      if (amountStr.includes('+')) continue
      if (rawDesc.toUpperCase().includes('PAGAMENTO')) continue
      if (amount <= 0) continue

      // Extract installment info
      const installMatch = rawDesc.match(/\(Parcela\s+(\d+)\s+de\s+(\d+)\)/)
      const installment = installMatch ? `${installMatch[1]} de ${installMatch[2]}` : '-'
      const description = rawDesc.replace(/\(Parcela\s+\d+\s+de\s+\d+\)/, '').trim()

      const isoDate = `${year}-${month}-${day.padStart(2, '0')}`

      transactions.push({
        date: isoDate,
        description,
        amount,
        cardholder: '',
        installment,
        card: currentCard,
      })
    }
  }

  return transactions
}

// ===== GENERIC PDF PARSER =====
export function parseGenericPDF(text: string): ParsedTransaction[] {
  const transactions: ParsedTransaction[] = []

  // Try to find lines with dates and amounts
  const txRegex = /(\d{2}\/\d{2}(?:\/\d{2,4})?)\s+(.+?)\s+R?\$?\s*(\d{1,3}(?:[.,]\d{3})*[.,]\d{2})/g
  let match

  while ((match = txRegex.exec(text)) !== null) {
    const [, dateStr, rawDesc, amountStr] = match
    const amount = parseBRL(amountStr)
    if (amount <= 0) continue

    const description = rawDesc.replace(/\s+/g, ' ').trim()
    if (description.match(/^(Total|Saldo|Pagamento|Limite)/i)) continue

    // Try to build ISO date
    const parts = dateStr.split('/')
    let isoDate = ''
    if (parts.length === 3) {
      const yr = parts[2].length === 2 ? `20${parts[2]}` : parts[2]
      isoDate = `${yr}-${parts[1]}-${parts[0]}`
    } else if (parts.length === 2) {
      isoDate = `${new Date().getFullYear()}-${parts[1]}-${parts[0]}`
    }

    transactions.push({
      date: isoDate,
      description,
      amount,
      cardholder: '',
      installment: '-',
      card: '',
    })
  }

  return transactions
}

// ===== HELPERS =====
export function parseBRL(raw: string): number {
  const cleaned = raw.replace(/R\$/, '').replace(/\+/, '').trim()
  // Handle "6.004,34" -> 6004.34 and "123,45" -> 123.45
  const normalized = cleaned.replace(/\./g, '').replace(',', '.')
  return parseFloat(normalized) || 0
}
