'use client'

import { RefreshCw } from 'lucide-react'
import { usePullToRefresh } from '@/hooks/usePullToRefresh'

/**
 * Indicador de puxar-para-atualizar.
 *
 * Fica fixo no topo e só aparece durante o gesto. O conteúdo da página não é
 * empurrado junto: mexer no layout durante o toque causa reflow a 60fps e
 * atrapalha o próprio scroll.
 */
export function PullToRefresh() {
  const { phase, distance, threshold } = usePullToRefresh()

  if (phase === 'idle') return null

  const progress = Math.min(distance / threshold, 1)
  const spinning = phase === 'refreshing'

  return (
    <div
      className="fixed inset-x-0 top-0 z-[60] flex justify-center pointer-events-none md:hidden"
      style={{ transform: `translateY(${Math.max(distance - 40, 8)}px)` }}
      aria-live="polite"
    >
      <div
        className="flex h-10 w-10 items-center justify-center rounded-full border bg-background shadow-lg"
        style={{ opacity: spinning ? 1 : Math.max(progress, 0.35) }}
      >
        <RefreshCw
          className={`h-5 w-5 text-primary ${spinning ? 'animate-spin' : ''}`}
          style={spinning ? undefined : { transform: `rotate(${progress * 270}deg)` }}
        />
      </div>
      <span className="sr-only">
        {spinning
          ? 'Atualizando'
          : phase === 'ready'
            ? 'Solte para atualizar'
            : 'Puxe para atualizar'}
      </span>
    </div>
  )
}
