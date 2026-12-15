/**
 * Leitura do texto da notificação do banco (função pura, sem banco de dados).
 *
 * Genérico, sem regra por banco: procura um sinal de compra, recusa Pix,
 * transferência, fatura etc., e lê valor, parcelas, final do cartão, tipo e loja.
 * Testado com textos de Itaú, XP e Inter em tests/capture-reader.test.mjs.
 *
 * Sem enums/namespace: o arquivo roda direto no `node --test` (type stripping).
 */

export type CaptureKindValue = 'CREDIT' | 'DEBIT' | 'UNKNOWN'

export interface CaptureInput {
  app: string
  title: string
  subtitle?: string | null
  body: string
}

export interface CaptureReading {
  kind: CaptureKindValue
  /** Total da compra (parcelado: parcelas × valor da parcela) */
  amount: number
  installmentCount: number | null
  /** "" quando não veio */
  cardLast4: string
  /** Como o banco escreveu, até 180 */
  merchantRaw: string | null
  /** Normalizado ("Padaria Real"), até 120 */
  storeName: string | null
}

const MAX_AMOUNT = 999_999_999_999.99

const MESSAGING_APPS = /\b(whats ?app|telegram|instagram|messenger|signal|mail|gmail|outlook|sms|mensagens|messages)\b/i

/** Tira acentos mantendo a caixa */
function fold(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').normalize('NFC')
}

function collapse(text: string): string {
  return text.replace(/[ \t ]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim()
}

/** "Itaú Personnalité" → "itau-personnalite" */
export function appKeyFrom(app: string): string {
  return fold(app).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80) || 'desconhecido'
}

// ===== Valor =====

const AMOUNT_RE = /R\$\s*(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{2}))?/g

function parseBRL(intPart: string, cents?: string): number {
  return Number(intPart.replace(/\./g, '')) + (cents ? Number(cents) / 100 : 0)
}

interface AmountMatch { value: number; index: number; perInstallment: number | null }

function findAmount(folded: string): AmountMatch | null {
  for (const m of Array.from(folded.matchAll(AMOUNT_RE))) {
    const index = m.index ?? 0
    const before = folded.slice(Math.max(0, index - 20), index).toLowerCase()
    // "Limite disponível R$ 2.300,00" não é o valor da compra
    if (/limite|saldo|disponivel|fatura atual/.test(before)) continue
    const value = parseBRL(m[1], m[2])
    // "em 3x de R$ 33,33": o valor é da parcela
    const inst = before.match(/(\d{1,2})\s*x\s*(?:de\s*)?$/)
    return { value, index, perInstallment: inst ? Number(inst[1]) : null }
  }
  return null
}

function findInstallments(plain: string): number | null {
  const m = plain.match(/\bem\s+(\d{1,2})\s*x\b/)
    || plain.match(/\b(\d{1,2})\s*parcelas\b/)
    || plain.match(/\bparcelad[ao] em\s+(\d{1,2})\b/)
    || plain.match(/\b(\d{1,2})\s*x\s*(?:de\s*)?r\$/)
  if (!m) return null
  const n = Number(m[1])
  return n >= 2 && n <= 48 ? n : null
}

// ===== Cartão e tipo =====

function findCardLast4(plain: string): string {
  const m = plain.match(/\bfinal(?:\s+de)?\s*:?\s*(\d{4})\b/)
    || plain.match(/\bterminad[oa]\s+em\s*(\d{4})\b/)
    || plain.match(/\*{2,}\s*(\d{4})\b/)
  return m ? m[1] : ''
}

function findKind(plain: string): CaptureKindValue {
  const debit = /\bdebito\b/.test(plain)
  const credit = /\bcredito\b/.test(plain) || /\bfatura\b/.test(plain)
  if (debit && !credit) return 'DEBIT'
  if (credit) return 'CREDIT'
  return 'UNKNOWN'
}

// ===== Loja =====

// Onde a loja começa
const STORE_START = /(?:\b(?:no estabelecimento|em|na|no)\s+|\b(?:local|loja|estabelecimento)\s*:\s*)/gi
// O que pular logo depois do "em" (data, hora, vírgulas, outro "em")
const STORE_SKIP_PREFIX = /^(?:\d{1,2}\/\d{1,2}(?:\/\d{2,4})?|(?:as|às)\s+\d{1,2}[:h]\d{2}(?:min)?|\d{1,2}[:h]\d{2}|[,;:-]|em\b)\s*/i
// Começos que não são loja
const NOT_A_STORE = /^(?:R\$|\d|seu\b|sua\b|cartao\b|credito\b|debito\b|parcela|valor\b|dia\b|app\b|aplicativo\b|conta\b|fatura\b|limite\b|nome\b|compras?\b|seguranca\b|mais\b|funcao\b|modalidade\b|exterior\b|brasil\b|nacional\b|internacional\b)/i
// Onde a loja termina
const STORE_END = /\s+(?:no|com o|com seu|com sua|com|pelo|do|via|usando o)\s+(?:seu\s+)?cartao\b|,|;|\.\s|\.$|\s+final\b|\s+aprovad|\s+em\s+\d{1,2}\/|\s+(?:as|às)\s+\d|\s+valor\b|\s+no\s+(?:credito|debito)\b|\s+R\$|\n|\s+-\s|\s+foi\b|\s+para mais|\s+(?:na|no)\s+(?:modalidade|funcao)\b|!/i

function cleanStore(raw: string): string | null {
  const s = raw.replace(/\s+/g, ' ').trim().replace(/[.\-–:]+$/, '').trim()
  if (!/[A-Za-z]{2}/.test(s)) return null
  return s.slice(0, 180)
}

function extractStore(folded: string): string | null {
  const text = folded.replace(/[ \t ]+/g, ' ')
  for (const m of Array.from(text.matchAll(STORE_START))) {
    let rest = text.slice((m.index ?? 0) + m[0].length)
    let prev = ''
    while (prev !== rest) {
      prev = rest
      rest = rest.replace(STORE_SKIP_PREFIX, '')
    }
    if (!rest || NOT_A_STORE.test(rest)) continue
    const end = rest.search(STORE_END)
    const store = cleanStore(end >= 0 ? rest.slice(0, end) : rest.slice(0, 80))
    if (store) return store
  }
  // Banco que põe a loja entre vírgulas logo depois do valor: "R$ 50,00, PADARIA X, ..."
  const comma = text.match(/R\$\s*[\d.]+(?:,\d{2})?\s*,\s*([^,.\n]+?)\s*[,.]/)
  if (comma && !NOT_A_STORE.test(comma[1]) && !/^em\b/i.test(comma[1])) {
    return cleanStore(comma[1])
  }
  return null
}

const LEGAL_SUFFIX = /\s+(?:ltda|me|epp|eireli|s\/?a|sa|cia)\.?$/i
const LOCATION_SUFFIX = /\s+(?:br|bra|brasil)$/i
const SMALL_WORDS = new Set(['de', 'da', 'do', 'das', 'dos', 'e'])

/** "IFD*PADARIA REAL LTDA BR" → "Padaria Real" */
export function normalizeStoreName(raw: string): string {
  let s = raw.trim()
  // Prefixo de subadquirente: "PAG*LOJA", "IFD*RESTAURANTE", "MP *LOJA"
  const star = s.match(/^[A-Za-z0-9]{1,8}\s*\*\s*(.+)$/)
  if (star) s = star[1]
  let prev = ''
  while (prev !== s) {
    prev = s
    s = s.replace(LOCATION_SUFFIX, '').replace(LEGAL_SUFFIX, '').trim()
  }
  const words = s.toLowerCase().split(/\s+/).filter(Boolean)
  return words
    .map((w, i) => (i > 0 && SMALL_WORDS.has(w) ? w : w.charAt(0).toUpperCase() + w.slice(1)))
    .join(' ')
    .slice(0, 120)
}

// ===== Classificação =====

const PURCHASE_SIGNALS = [
  /\bcompr(?:a|as|ar|ou|ei)\b/,
  /\baprovad[ao]\b.{0,60}\b(?:cartao|credito|debito)\b/,
  /\b(?:cartao|credito|debito)\b.{0,60}\baprovad[ao]\b/,
  /\b(?:credito|debito)\b.{0,40}\bfinal\s*\d{4}\b/,
]

const REFUSALS = [
  /\bpix\b/, /transferenc/, /\bted\b/, /\bdoc\b/, /boleto/, /recebid/, /voce recebeu/,
  /deposit/, /estorn/, /cancelad/, /devoluc/, /devolvid/, /recusad/, /negad/,
  /nao (?:foi )?aprovad/, /nao autorizad/, /bloquead/,
  /fatura (?:fechou|vence|venceu|disponivel|esta (?:fechada|disponivel)|foi fechada)/,
  /pagamento (?:da fatura|recebido|efetuado|confirmado)/,
  /\bsaque\b/, /(?:codigo|token|senha) (?:de seguranca|de acesso|de verificacao)/,
  /\bresgate\b/, /\binvestimento\b/, /\baplicacao\b/,
]

export function readCapture(input: CaptureInput): CaptureReading | null {
  if (MESSAGING_APPS.test(input.app || '')) return null

  const joined = [input.title, input.subtitle, input.body].filter(Boolean).join('\n')
  const folded = collapse(fold(joined.normalize('NFC')))
  const merchantRaw = extractStore(folded)

  // Sinais e recusas rodam sem o nome da loja: "PIXEL GAMES" é loja, não Pix
  let plain = folded.toLowerCase().replace(/\s+/g, ' ')
  if (merchantRaw) plain = plain.split(merchantRaw.toLowerCase()).join(' ')

  if (!PURCHASE_SIGNALS.some(re => re.test(plain))) return null
  if (REFUSALS.some(re => re.test(plain))) return null

  const found = findAmount(folded)
  if (!found) return null // sem R$ (ex.: compra internacional em US$)

  const installmentCount = found.perInstallment ?? findInstallments(plain)
  const amount = Math.round((found.perInstallment ? found.value * found.perInstallment : found.value) * 100) / 100
  if (amount <= 0 || amount > MAX_AMOUNT) return null // R$ 0,00 = verificação do cartão

  return {
    kind: findKind(plain),
    amount,
    installmentCount,
    cardLast4: findCardLast4(plain),
    merchantRaw,
    storeName: merchantRaw ? normalizeStoreName(merchantRaw) || null : null,
  }
}
