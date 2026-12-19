import { prisma } from '@/lib/prisma'
import { brazilDay } from '@/lib/captures/time'
import { sendMail } from '@/lib/mailer'
import { buildBoletoEmail, type EmailBoleto } from './email'
import { REMINDER_STAGES, pendingStage } from './stages'
import type { Boleto, BoletoFile } from '@prisma/client'

/** E-mails padrão da conta; sem configuração, o do dono da conta */
export async function getDefaultEmails(accountId: string): Promise<string[]> {
  const account = await prisma.financialAccount.findUnique({
    where: { id: accountId },
    select: { boletoSettings: true, creator: { select: { email: true } } },
  })
  if (account?.boletoSettings?.emails.length) return account.boletoSettings.emails
  return account ? [account.creator.email] : []
}

type BoletoWithFile = Boleto & { file: BoletoFile | null }

const toEmail = (b: BoletoWithFile): EmailBoleto => ({
  description: b.description,
  beneficiary: b.beneficiary,
  amount: b.amount === null ? null : Number(b.amount),
  dueDate: b.dueDate,
  code: b.code,
  file: b.file ? Buffer.from(b.file.data) : null,
})

/** Envio manual de um boleto, em qualquer data */
export async function sendBoletoNow(boleto: BoletoWithFile): Promise<string[]> {
  const to = boleto.emails.length ? boleto.emails : await getDefaultEmails(boleto.accountId)
  await sendMail({ to, ...buildBoletoEmail([toEmail(boleto)], brazilDay(new Date())) })
  await prisma.boletoReminder.create({ data: { boletoId: boleto.id, recipients: to } })
  return to
}

/**
 * Envia os avisos de 10, 5 e 2 dias que estão pendentes. Usado pelo cron (todas
 * as contas) e pelo botão da tela (uma conta). Boletos com os mesmos
 * destinatários vão juntos num e-mail só.
 */
export async function sendDueReminders(accountId?: string) {
  const today = brazilDay(new Date())
  const limit = new Date(Date.parse(`${today}T00:00:00Z`) + REMINDER_STAGES[0] * 24 * 60 * 60 * 1000)
    .toISOString().slice(0, 10)

  const candidates = await prisma.boleto.findMany({
    where: { accountId, paidAt: null, dueDate: { gte: today, lte: limit } },
    include: { reminders: { select: { stage: true } } },
  })
  const due = candidates
    .map(b => ({ ...b, stage: pendingStage(b.dueDate, today, b.reminders.map(r => r.stage)) }))
    .filter(b => b.stage !== null)

  const defaults = new Map<string, string[]>()
  const groups = new Map<string, { to: string[]; items: typeof due }>()
  for (const b of due) {
    if (!b.emails.length && !defaults.has(b.accountId)) {
      defaults.set(b.accountId, await getDefaultEmails(b.accountId))
    }
    const to = [...(b.emails.length ? b.emails : defaults.get(b.accountId)!)].sort()
    const key = `${b.accountId}|${to.join(',')}`
    const group = groups.get(key) || { to, items: [] }
    group.items.push(b)
    groups.set(key, group)
  }

  let emails = 0
  let boletos = 0
  let failed = 0
  for (const { to, items } of Array.from(groups.values())) {
    try {
      const files = await prisma.boletoFile.findMany({ where: { boletoId: { in: items.map(b => b.id) } } })
      const withFiles = items.map(b => toEmail({ ...b, file: files.find(f => f.boletoId === b.id) || null }))
      await sendMail({ to, ...buildBoletoEmail(withFiles, today) })
      emails++
      boletos += items.length
      // Só depois do envio: se o SMTP falhar, a próxima execução tenta de novo
      await prisma.boletoReminder.createMany({
        data: items.map(b => ({ boletoId: b.id, stage: b.stage, recipients: to })),
        skipDuplicates: true,
      })
    } catch (error) {
      failed += items.length
      console.error('Erro ao enviar aviso de boleto:', error)
    }
  }
  return { emails, boletos, failed }
}
