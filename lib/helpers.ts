import { Prisma } from '@prisma/client'

/**
 * Formata um valor decimal para moeda brasileira
 */
export function formatCurrency(value: number | Prisma.Decimal | string): string {
  const numValue = typeof value === 'string' ? parseFloat(value) : Number(value)
  return new Intl.NumberFormat('pt-BR', {
    style: 'currency',
    currency: 'BRL',
  }).format(numValue)
}

/**
 * Calcula o progresso percentual de uma caixinha
 */
export function calculateProgress(current: number, target: number): number {
  if (target === 0) return 0
  return Math.min(Math.round((current / target) * 100), 100)
}

/**
 * Calcula o valor mensal sugerido para uma caixinha
 */
export function calculateMonthlyAmount(
  target: number,
  current: number,
  monthsRemaining: number
): number {
  if (monthsRemaining <= 0) return 0
  const remaining = target - current
  return remaining / monthsRemaining
}

/**
 * Calcula meses entre duas datas
 */
export function monthsBetween(startDate: Date, endDate: Date): number {
  const months =
    (endDate.getFullYear() - startDate.getFullYear()) * 12 +
    (endDate.getMonth() - startDate.getMonth())
  return Math.max(0, months)
}

/** Dia de virada válido: 1 a 28 (28 evita buracos em fevereiro) */
export function normalizeMonthStartDay(day: number | null | undefined): number {
  const parsed = Number(day)
  if (!Number.isFinite(parsed)) return 1
  return Math.min(28, Math.max(1, Math.trunc(parsed)))
}

/**
 * Intervalo de uma competência (mês financeiro).
 *
 * Com `startDay = 1` é o mês de calendário. Com `startDay > 1` o período é
 * deslocado para acompanhar o fechamento do cartão e recebe o nome do mês em
 * que TERMINA - ex.: com startDay 20, "março/2026" vai de 20/02 a 19/03, que é
 * a fatura paga em março.
 */
export function getMonthRange(year: number, month: number, startDay: number = 1) {
  const day = normalizeMonthStartDay(startDay)

  if (day === 1) {
    return {
      startDate: new Date(year, month - 1, 1),
      endDate: new Date(year, month, 0, 23, 59, 59, 999),
    }
  }

  // Começa no dia `day` do mês anterior e termina na véspera do dia `day` deste mês
  return {
    startDate: new Date(year, month - 2, day),
    endDate: new Date(year, month - 1, day, 0, 0, 0, -1),
  }
}

/**
 * Competência a que uma data pertence, dado o dia de virada.
 * Inverso de getMonthRange.
 */
export function getCompetence(date: Date, startDay: number = 1) {
  const day = normalizeMonthStartDay(startDay)
  let month = date.getMonth() + 1
  let year = date.getFullYear()

  // A partir do dia de virada a data já pertence à competência seguinte.
  // Avança mês/ano na mão: Date.setMonth transborda quando o dia não existe
  // no mês seguinte (29/01 -> 01/03).
  if (day > 1 && date.getDate() >= day) {
    month += 1
    if (month > 12) {
      month = 1
      year += 1
    }
  }

  return { month, year }
}

/**
 * Verifica se uma data está dentro de um período
 */
export function isDateInRange(
  date: Date,
  startDate: Date,
  endDate: Date | null
): boolean {
  if (!endDate) return date >= startDate
  return date >= startDate && date <= endDate
}

/**
 * Filtra caixinhas ativas com contribuicao mensal para um mes/ano especifico.
 * Exclui caixinhas puladas, completas ou fora do periodo.
 */
export function getActivePiggyBankContributions<T extends {
  startDate: Date | string
  endDate: Date | string | null
  months: number | null
  currentAmount: any
  targetAmount: any
  monthlyContribution: any
  skippedMonths: Array<{ month: number; year: number }>
}>(
  piggyBanks: T[],
  monthStart: Date,
  monthEnd: Date,
  month: number,
  year: number,
  // Caixinhas que já receberam aporte no período: continuam listadas mesmo se
  // o aporte do mês completou a meta (senão a "baixa" sumiria da despesa).
  paidInPeriod?: Set<string>,
): T[] {
  return piggyBanks.filter((pb) => {
    const contribution = Number(pb.monthlyContribution)
    if (!contribution || contribution <= 0) return false

    const pbStart = new Date(pb.startDate)
    let pbEnd: Date | null = null
    if (pb.endDate) {
      pbEnd = new Date(pb.endDate)
    } else if (pb.months) {
      pbEnd = new Date(pbStart)
      pbEnd.setMonth(pbEnd.getMonth() + pb.months)
    }

    const isActive = pbStart <= monthEnd && (!pbEnd || pbEnd >= monthStart)
    const isSkipped = pb.skippedMonths.some(s => s.month === month && s.year === year)
    const isCompleted = Number(pb.currentAmount) >= Number(pb.targetAmount)
    const paidThisPeriod = !!paidInPeriod && 'id' in pb && paidInPeriod.has((pb as any).id)

    return isActive && !isSkipped && (!isCompleted || paidThisPeriod)
  })
}



/** Marcador na descrição do aporte gerado pela baixa da caixinha em Despesas. */
export function piggyBankMonthlyDepositLabel(month: number, year: number) {
  return `Aporte mensal ${String(month).padStart(2, '0')}/${year}`
}
