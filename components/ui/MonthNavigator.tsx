'use client'

import { MONTHS } from '@/lib/constants'
import { getCompetence, getMonthRange } from '@/lib/helpers'
import { Button } from '@/components/ui/button'
import { ChevronLeft, ChevronRight, CalendarDays } from 'lucide-react'

interface MonthNavigatorProps {
  month: number
  year: number
  onMonthChange: (month: number, year: number) => void
  /** Dia de virada do mês da conta (1 = mês de calendário) */
  monthStartDay?: number
}

export function MonthNavigator({ month, year, onMonthChange, monthStartDay = 1 }: MonthNavigatorProps) {
  const goToPreviousMonth = () => {
    if (month === 1) {
      onMonthChange(12, year - 1)
    } else {
      onMonthChange(month - 1, year)
    }
  }

  const goToNextMonth = () => {
    if (month === 12) {
      onMonthChange(1, year + 1)
    } else {
      onMonthChange(month + 1, year)
    }
  }

  const goToCurrentMonth = () => {
    const current = getCompetence(new Date(), monthStartDay)
    onMonthChange(current.month, current.year)
  }

  const isCurrentMonth = () => {
    const current = getCompetence(new Date(), monthStartDay)
    return month === current.month && year === current.year
  }

  // Com virada diferente do dia 1, o nome do mês sozinho não diz o período coberto
  const periodLabel = () => {
    if (monthStartDay <= 1) return null
    const { startDate, endDate } = getMonthRange(year, month, monthStartDay)
    const fmt = (d: Date) => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
    return `${fmt(startDate)} a ${fmt(endDate)}`
  }

  return (
    <div className="flex items-center gap-2 sm:gap-3">
      <Button variant="outline" size="icon" onClick={goToPreviousMonth} className="h-8 w-8 sm:h-9 sm:w-9">
        <ChevronLeft className="h-4 w-4" />
      </Button>
      <div className="text-center min-w-[140px] sm:min-w-[180px]">
        <h2 className="text-sm sm:text-lg font-semibold">
          {MONTHS[month - 1]} {year}
        </h2>
        {periodLabel() && (
          <p className="text-[10px] sm:text-xs text-muted-foreground leading-tight">{periodLabel()}</p>
        )}
      </div>
      <Button variant="outline" size="icon" onClick={goToNextMonth} className="h-8 w-8 sm:h-9 sm:w-9">
        <ChevronRight className="h-4 w-4" />
      </Button>
      {!isCurrentMonth() && (
        <Button variant="ghost" size="sm" onClick={goToCurrentMonth} className="text-xs sm:text-sm gap-1">
          <CalendarDays className="h-3 w-3 sm:h-4 sm:w-4" />
          <span className="hidden sm:inline">Mês atual</span>
          <span className="sm:hidden">Hoje</span>
        </Button>
      )}
    </div>
  )
}
