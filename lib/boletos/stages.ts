/** Avisos automáticos: quantos dias antes do vencimento o e-mail sai */
export const REMINDER_STAGES = [10, 5, 2] as const

const toUtc = (day: string) => Date.parse(`${day}T00:00:00Z`)

/** Dias de calendário entre dois YYYY-MM-DD (negativo = já passou) */
export function daysUntil(dueDate: string, today: string): number {
  return Math.round((toUtc(dueDate) - toUtc(today)) / (24 * 60 * 60 * 1000))
}

/**
 * Aviso que deve sair hoje, ou null. Usa a faixa, e não o dia exato: se o cron
 * falhar num dia, ou o boleto for cadastrado faltando 7 dias, o aviso sai na
 * execução seguinte, uma vez só.
 */
export function pendingStage(dueDate: string, today: string, sent: (number | null)[]): number | null {
  const days = daysUntil(dueDate, today)
  if (days < 0) return null
  const current = REMINDER_STAGES.filter(s => days <= s).pop()
  return current === undefined || sent.includes(current) ? null : current
}

export function dueLabel(days: number): string {
  if (days < -1) return `venceu há ${-days} dias`
  if (days === -1) return 'venceu ontem'
  if (days === 0) return 'vence hoje'
  if (days === 1) return 'vence amanhã'
  return `vence em ${days} dias`
}
