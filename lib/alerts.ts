import { prisma } from '@/lib/prisma'
import { getMonthRange, getCompetence, getActivePiggyBankContributions, formatCurrency } from '@/lib/helpers'
import { getMonthStartDay } from '@/lib/account-settings'

/**
 * Módulo de alertas: uma única regra de negócio usada pelo modal/sino do app
 * (/api/alerts) e pelo push diário (/api/cron/alerts).
 */

export type AlertSeverity = 'critical' | 'warning' | 'info'
export type AlertKind = 'bill_overdue' | 'bill_due' | 'piggy_bank_pending' | 'budget_over' | 'capture_pending'

export interface FinancialAlert {
  /** Estável por competência: permite marcar como visto e evitar push repetido */
  id: string
  kind: AlertKind
  severity: AlertSeverity
  title: string
  message: string
  href: string
  amount?: number
  dueDate?: string
  /** Para ações rápidas no modal (ex.: marcar conta como paga) */
  ref?: { type: 'fixedExpense' | 'piggyBank'; id: string; month: number; year: number }
}

/** Quantos dias antes do vencimento a conta passa a gerar alerta */
export const DUE_SOON_DAYS = 3

const TIME_ZONE = 'America/Sao_Paulo'

/** "Hoje" no fuso do Brasil, à meia-noite (o servidor da Vercel roda em UTC) */
export function todayInBrazil(now = new Date()): Date {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: TIME_ZONE, year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(now) // YYYY-MM-DD
  const [y, m, d] = parts.split('-').map(Number)
  return new Date(y, m - 1, d)
}

const DAY_MS = 24 * 60 * 60 * 1000
const daysBetween = (from: Date, to: Date) => Math.round((to.getTime() - from.getTime()) / DAY_MS)

const fmtDate = (d: Date) =>
  `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`

/**
 * Data de vencimento de uma conta (dia `dueDay`) dentro do período da
 * competência. Com virada de mês != 1 o período cruza dois meses do
 * calendário, então procura nos dois.
 */
function dueDateInPeriod(dueDay: number, start: Date, end: Date): Date | null {
  for (let offset = 0; offset <= 1; offset++) {
    const y = start.getFullYear()
    const m = start.getMonth() + offset
    const lastDay = new Date(y, m + 1, 0).getDate()
    const candidate = new Date(y, m, Math.min(dueDay, lastDay))
    if (candidate >= start && candidate <= end) return candidate
  }
  return null
}

export async function computeAccountAlerts(accountId: string, now = new Date()): Promise<FinancialAlert[]> {
  const today = todayInBrazil(now)
  const startDay = await getMonthStartDay(accountId)
  const { month, year } = getCompetence(today, startDay)
  const { startDate, endDate } = getMonthRange(year, month, startDay)

  const alerts: FinancialAlert[] = []

  // ===== Contas fixas: vencendo e atrasadas =====
  const fixedExpenses = await prisma.fixedExpense.findMany({
    where: {
      accountId,
      dueDay: { not: null },
      startDate: { lte: endDate },
      OR: [{ endDate: null }, { endDate: { gte: startDate } }],
    },
    include: { payments: { where: { month, year } } },
    orderBy: { dueDay: 'asc' },
  })

  for (const exp of fixedExpenses) {
    if (exp.payments.length > 0) continue
    const due = dueDateInPeriod(exp.dueDay!, startDate, endDate)
    if (!due) continue
    const diff = daysBetween(today, due)
    const amount = Number(exp.amount)
    const ref = { type: 'fixedExpense' as const, id: exp.id, month, year }

    if (diff < 0) {
      const late = Math.abs(diff)
      alerts.push({
        id: `bill_overdue:${exp.id}:${year}-${month}`,
        kind: 'bill_overdue',
        severity: 'critical',
        title: `${exp.description} está atrasada`,
        message: `Venceu em ${fmtDate(due)} (há ${late} dia${late > 1 ? 's' : ''}) · ${formatCurrency(amount)}`,
        href: '/expenses',
        amount,
        dueDate: due.toISOString(),
        ref,
      })
    } else if (diff <= DUE_SOON_DAYS) {
      const when = diff === 0 ? 'vence hoje' : diff === 1 ? 'vence amanhã' : `vence em ${diff} dias`
      alerts.push({
        id: `bill_due:${exp.id}:${year}-${month}`,
        kind: 'bill_due',
        severity: diff === 0 ? 'critical' : 'warning',
        title: `${exp.description} ${when}`,
        message: `Vencimento ${fmtDate(due)} · ${formatCurrency(amount)}`,
        href: '/expenses',
        amount,
        dueDate: due.toISOString(),
        ref,
      })
    }
  }

  // ===== Caixinhas sem aporte perto do fim do mês =====
  const daysToPeriodEnd = daysBetween(today, new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate()))
  if (daysToPeriodEnd <= 7) {
    const piggyBanks = await prisma.piggyBank.findMany({
      where: { accountId, monthlyContribution: { not: null } },
      include: {
        skippedMonths: { where: { month, year } },
        transactions: {
          where: { type: 'DEPOSIT', date: { gte: startDate, lte: endDate } },
          select: { id: true },
        },
      },
    })
    const active = getActivePiggyBankContributions(piggyBanks, startDate, endDate, month, year)
    for (const pb of active) {
      if (pb.transactions.length > 0) continue
      const amount = Number(pb.monthlyContribution)
      alerts.push({
        id: `piggy_bank_pending:${pb.id}:${year}-${month}`,
        kind: 'piggy_bank_pending',
        severity: 'info',
        title: `Aporte da caixinha ${pb.name} pendente`,
        message: `Faltam ${daysToPeriodEnd} dia${daysToPeriodEnd !== 1 ? 's' : ''} para fechar o mês · ${formatCurrency(amount)}`,
        href: '/expenses',
        amount,
        ref: { type: 'piggyBank', id: pb.id, month, year },
      })
    }
  }

  // ===== Orçamento estourado =====
  const budgets = await prisma.categoryBudget.findMany({
    where: { accountId, month, year },
    include: { category: { select: { name: true } } },
  })
  if (budgets.length > 0) {
    const spent = await prisma.variableExpense.groupBy({
      by: ['categoryId'],
      where: { accountId, date: { gte: startDate, lte: endDate } },
      _sum: { amount: true },
    })
    const spentMap = new Map(spent.map(s => [s.categoryId, Number(s._sum.amount || 0)]))
    for (const b of budgets) {
      const limit = Number(b.amount)
      const used = spentMap.get(b.categoryId) || 0
      if (limit <= 0 || used < limit * 0.9) continue
      const pct = Math.round((used / limit) * 100)
      const over = used > limit
      alerts.push({
        id: `budget_over:${b.id}:${year}-${month}:${over ? 'over' : 'near'}`,
        kind: 'budget_over',
        severity: over ? 'warning' : 'info',
        title: over
          ? `Orçamento de ${b.category.name} estourado`
          : `Orçamento de ${b.category.name} quase no limite`,
        message: `${pct}% usado · ${formatCurrency(used)} de ${formatCurrency(limit)}`,
        href: '/expenses',
        amount: used,
      })
    }
  }

  // ===== Compras capturadas pela notificação do banco, a lançar =====
  const pendingCaptures = await prisma.purchaseCapture.aggregate({
    where: { accountId, status: 'PENDING' },
    _count: { _all: true },
    _sum: { amount: true },
  })
  const capCount = pendingCaptures._count._all
  if (capCount > 0) {
    const total = Number(pendingCaptures._sum.amount || 0)
    alerts.push({
      // Muda quando chega compra nova: o modal volta a abrir
      id: `capture_pending:${capCount}:${total.toFixed(2)}`,
      kind: 'capture_pending',
      severity: 'warning',
      title: `${capCount} compra${capCount > 1 ? 's' : ''} a lançar`,
      message: `Capturada${capCount > 1 ? 's' : ''} pela notificação do banco · ${formatCurrency(total)}`,
      href: '/expenses?tab=captures',
      amount: total,
    })
  }

  const order: Record<AlertSeverity, number> = { critical: 0, warning: 1, info: 2 }
  return alerts.sort((a, b) => order[a.severity] - order[b.severity])
}
