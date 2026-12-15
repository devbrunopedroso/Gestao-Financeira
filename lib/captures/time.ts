/** Utilitários de horário da captura (o servidor roda em UTC). */

// ISO 8601 estrito COM fuso: sem ele o servidor leria 3h fora
export const NOTIFIED_AT_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:?\d{2})$/

const MAX_PAST_MS = 24 * 60 * 60 * 1000
const MAX_FUTURE_MS = 5 * 60 * 1000

/**
 * Horário efetivo: fora da janela (mais de 1 dia no passado ou 5 min no futuro,
 * relógio errado) usa o instante da chegada.
 */
export function effectiveNotifiedAt(notified: Date, now = new Date()): Date {
  const diff = notified.getTime() - now.getTime()
  if (Number.isNaN(diff) || diff > MAX_FUTURE_MS || diff < -MAX_PAST_MS) return now
  return notified
}

/** Dia (YYYY-MM-DD) no fuso de Brasília: 21h–24h em UTC já é o dia seguinte */
export function brazilDay(date: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Sao_Paulo', year: 'numeric', month: '2-digit', day: '2-digit',
  }).format(date)
}

/** Truncado no segundo, em UTC ISO: entra no hash de dedupe */
export function toSecondIso(date: Date): string {
  const d = new Date(date)
  d.setUTCMilliseconds(0)
  return d.toISOString()
}
