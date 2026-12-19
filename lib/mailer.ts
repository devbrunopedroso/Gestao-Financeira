import nodemailer, { type Transporter } from 'nodemailer'

/**
 * Envio de e-mail por SMTP. Variáveis:
 *  - SMTP_USER / SMTP_PASS: no Gmail, SMTP_PASS é uma "senha de app"
 *  - SMTP_HOST / SMTP_PORT: opcionais (padrão smtp.gmail.com:465)
 *  - MAIL_FROM: opcional (padrão: SMTP_USER)
 */
let transporter: Transporter | null = null

export function isMailConfigured() {
  return !!(process.env.SMTP_USER && process.env.SMTP_PASS)
}

export interface MailMessage {
  to: string[]
  subject: string
  text: string
  html: string
  attachments?: { filename: string; content: Buffer; contentType: string }[]
}

export async function sendMail(message: MailMessage) {
  if (!isMailConfigured()) throw new Error('E-mail não configurado (SMTP)')
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT) || 465
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST || 'smtp.gmail.com',
      port,
      secure: port === 465,
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS },
      connectionTimeout: 10_000,
      socketTimeout: 20_000,
    })
  }
  await transporter.sendMail({
    ...message,
    from: process.env.MAIL_FROM || { name: 'Gestão Financeira', address: process.env.SMTP_USER! },
  })
}
