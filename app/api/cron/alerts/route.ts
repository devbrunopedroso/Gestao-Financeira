import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { computeAccountAlerts, todayInBrazil, type FinancialAlert } from '@/lib/alerts'
import { isPushConfigured, sendPushToUser } from '@/lib/push'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * GET /api/cron/alerts
 * Chamado pelo Vercel Cron (vercel.json) 1x por dia. Envia push com as contas
 * vencendo/atrasadas para cada membro que ativou notificações.
 * Protegido por CRON_SECRET (a Vercel manda "Authorization: Bearer <CRON_SECRET>").
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ message: 'Não autorizado' }, { status: 401 })
  }
  if (!isPushConfigured()) {
    return NextResponse.json({ message: 'Push não configurado (VAPID)' }, { status: 503 })
  }

  const today = todayInBrazil()
  const day = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`

  // Só contas que têm alguém com push ativo
  const memberships = await prisma.accountMember.findMany({
    where: { user: { pushSubscriptions: { some: {} }, blocked: false } },
    select: { userId: true, accountId: true, account: { select: { name: true } } },
  })

  const byAccount = new Map<string, { name: string; userIds: string[] }>()
  for (const m of memberships) {
    const entry = byAccount.get(m.accountId) || { name: m.account.name, userIds: [] }
    entry.userIds.push(m.userId)
    byAccount.set(m.accountId, entry)
  }

  let notifications = 0
  for (const [accountId, { name, userIds }] of Array.from(byAccount.entries())) {
    // Push só para contas a pagar (o resto fica no modal do app)
    const alerts = (await computeAccountAlerts(accountId))
      .filter(a => a.kind === 'bill_due' || a.kind === 'bill_overdue')
    if (alerts.length === 0) continue

    for (const userId of userIds) {
      const already = await prisma.alertDelivery.findMany({
        where: { userId, day, alertId: { in: alerts.map(a => a.id) } },
        select: { alertId: true },
      })
      const sentIds = new Set(already.map(a => a.alertId))
      const fresh = alerts.filter(a => !sentIds.has(a.id))
      if (fresh.length === 0) continue

      const payload = buildPayload(fresh, name, byAccount.size > 1)
      const result = await sendPushToUser(userId, payload)
      if (result.sent > 0) {
        notifications++
        await prisma.alertDelivery.createMany({
          data: fresh.map(a => ({ userId, alertId: a.id, day })),
          skipDuplicates: true,
        })
      }
    }
  }

  return NextResponse.json({ ok: true, accounts: byAccount.size, notifications })
}

function buildPayload(alerts: FinancialAlert[], accountName: string, showAccount: boolean) {
  const suffix = showAccount ? ` (${accountName})` : ''
  if (alerts.length === 1) {
    return { title: alerts[0].title + suffix, body: alerts[0].message, url: '/expenses', tag: `alerts-${accountName}` }
  }
  const overdue = alerts.filter(a => a.kind === 'bill_overdue').length
  const due = alerts.length - overdue
  const parts = []
  if (overdue) parts.push(`${overdue} atrasada${overdue > 1 ? 's' : ''}`)
  if (due) parts.push(`${due} a vencer`)
  const total = alerts.reduce((s, a) => s + (a.amount || 0), 0)
  return {
    title: `Contas: ${parts.join(' e ')}${suffix}`,
    body: `${alerts.map(a => a.title).slice(0, 3).join(' · ')} · Total ${total.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' })}`,
    url: '/expenses',
    tag: `alerts-${accountName}`,
  }
}
