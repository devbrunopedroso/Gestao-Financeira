import { formatCurrency } from '@/lib/helpers'
import type { MailMessage } from '@/lib/mailer'
import { formatBoletoCode } from './code'
import { daysUntil, dueLabel } from './stages'

export interface EmailBoleto {
  description: string
  beneficiary: string | null
  amount: number | null
  dueDate: string
  code: string | null
  file: Buffer | null
}

const fmtDay = (day: string) => day.split('-').reverse().join('/')
const fmtAmount = (amount: number | null) => (amount === null ? 'valor não informado' : formatCurrency(amount))

const escapeHtml = (s: string) =>
  s.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!)

const fileName = (b: EmailBoleto) =>
  `${b.description.replace(/[^\wÀ-ÿºª .-]/g, '').trim() || 'boleto'} - ${b.dueDate}.pdf`

/** Um e-mail para um ou mais boletos, com os PDFs anexados */
export function buildBoletoEmail(boletos: EmailBoleto[], today: string): Omit<MailMessage, 'to'> {
  const sorted = [...boletos].sort((a, b) => a.dueDate.localeCompare(b.dueDate))
  const items = sorted.map(b => ({ ...b, when: dueLabel(daysUntil(b.dueDate, today)) }))

  const first = items[0]
  const total = items.reduce((sum, b) => sum + (b.amount || 0), 0)
  const subject = items.length === 1
    ? `Boleto ${first.when}: ${first.description} (${fmtAmount(first.amount)})`
    : `${items.length} boletos a pagar: ${formatCurrency(total)}, o primeiro ${first.when}`

  const text = items.map(b => [
    `${b.description} - ${b.when}`,
    b.beneficiary && `Beneficiário: ${b.beneficiary}`,
    `Vencimento: ${fmtDay(b.dueDate)}`,
    `Valor: ${fmtAmount(b.amount)}`,
    b.code && `Código para copiar:\n${b.code}`,
  ].filter(Boolean).join('\n')).join('\n\n')

  // O código vai só com dígitos: um toque longo no celular seleciona tudo
  const cards = items.map(b => `
    <div style="border:1px solid #e2e8f0;border-radius:12px;padding:16px;margin:0 0 16px">
      <p style="margin:0;font-size:16px;font-weight:bold">${escapeHtml(b.description)}</p>
      ${b.beneficiary ? `<p style="margin:2px 0 0;color:#64748b;font-size:13px">${escapeHtml(b.beneficiary)}</p>` : ''}
      <p style="margin:12px 0 0;font-size:22px;font-weight:bold">${escapeHtml(fmtAmount(b.amount))}</p>
      <p style="margin:2px 0 0;font-size:14px">Vencimento: <strong>${fmtDay(b.dueDate)}</strong> (${b.when})</p>
      ${b.code ? `
      <p style="margin:12px 0 4px;color:#64748b;font-size:12px">Código para copiar e colar no app do banco</p>
      <p style="margin:0;padding:10px;background:#f1f5f9;border-radius:8px;font-family:monospace;font-size:14px;word-break:break-all">${b.code}</p>
      <p style="margin:4px 0 0;color:#94a3b8;font-size:11px">${formatBoletoCode(b.code)}</p>` : ''}
    </div>`).join('')

  const attached = items.some(b => b.file)
  const html = `<div style="font-family:Arial,sans-serif;max-width:560px;margin:0 auto;color:#0f172a">
    <h1 style="font-size:18px;margin:0 0 16px">${items.length === 1 ? 'Boleto a pagar' : `${items.length} boletos a pagar`}</h1>
    ${cards}
    <p style="color:#64748b;font-size:12px">${attached ? 'O PDF está em anexo. ' : ''}Se já foi pago, desconsidere este aviso.</p>
  </div>`

  return {
    subject: subject.replace(/[\r\n]+/g, ' '),
    text,
    html,
    attachments: items.filter(b => b.file).map(b => ({
      filename: fileName(b), content: b.file!, contentType: 'application/pdf',
    })),
  }
}
