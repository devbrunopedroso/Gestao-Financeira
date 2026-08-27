'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { getCompetence, normalizeMonthStartDay } from '@/lib/helpers'

/** Cache por conta para não refazer o fetch a cada página */
const startDayCache = new Map<string, number>()

/**
 * Dia de virada do mês da conta e a competência corrente correspondente.
 *
 * Com virada configurada (ex.: dia 20), 27/08 já pertence a set/2026 - abrir a
 * página em "agosto" mostraria um período que o usuário já fechou.
 */
export function useAccountPeriod(accountId: string) {
  const [monthStartDay, setMonthStartDay] = useState<number>(
    () => (accountId && startDayCache.get(accountId)) || 1
  )

  useEffect(() => {
    if (!accountId) return

    const cached = startDayCache.get(accountId)
    if (cached !== undefined) {
      setMonthStartDay(cached)
      return
    }

    let active = true
    fetch('/api/accounts')
      .then(res => (res.ok ? res.json() : null))
      .then((accounts: Array<{ id: string; monthStartDay?: number }> | null) => {
        if (!accounts) return
        for (const acc of accounts) {
          startDayCache.set(acc.id, normalizeMonthStartDay(acc.monthStartDay))
        }
        if (active) setMonthStartDay(startDayCache.get(accountId) ?? 1)
      })
      .catch(() => {})

    return () => { active = false }
  }, [accountId])

  const currentCompetence = useCallback(
    () => getCompetence(new Date(), monthStartDay),
    [monthStartDay]
  )

  return { monthStartDay, currentCompetence }
}

/**
 * Mantém o mês selecionado na competência corrente enquanto o usuário não
 * navegar manualmente. Reaplica ao trocar de conta, já que cada conta tem seu
 * próprio dia de virada.
 */
export function useSyncCompetence(
  accountId: string,
  monthStartDay: number,
  onChange: (month: number, year: number) => void
) {
  const syncedFor = useRef<string | null>(null)

  useEffect(() => {
    if (!accountId) return

    const key = `${accountId}:${monthStartDay}`
    if (syncedFor.current === key) return
    syncedFor.current = key

    const { month, year } = getCompetence(new Date(), monthStartDay)
    onChange(month, year)
    // onChange vem dos setters de estado das páginas, estáveis entre renders
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [accountId, monthStartDay])
}
