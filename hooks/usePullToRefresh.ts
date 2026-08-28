'use client'

import { useCallback, useEffect, useRef, useState } from 'react'

/** Distância (px) que o usuário precisa puxar para disparar o refresh */
const THRESHOLD = 70
/** Limite do quanto o indicador desce, mesmo puxando mais */
const MAX_PULL = 110
/** Fator de resistência: o dedo anda mais do que o indicador */
const RESISTANCE = 0.5
/** Abaixo disso o gesto é ruído/tap, não um puxão */
const MIN_DELTA = 6
/** Breakpoint `md` do Tailwind: acima disso o indicador fica oculto */
const MOBILE_MAX_WIDTH = 768

type PullPhase = 'idle' | 'pulling' | 'ready' | 'refreshing'

/**
 * Um ancestral do alvo do toque tem scroll próprio e não está no topo?
 * Sem isso, puxar dentro de uma lista rolável (ex.: os itens da fatura
 * importada) dispararia o reload da página em vez de rolar a lista.
 */
function hasScrolledScrollableAncestor(target: EventTarget | null): boolean {
  let node = target as HTMLElement | null

  while (node && node !== document.body && node !== document.documentElement) {
    if (node.scrollTop > 0) {
      const overflowY = window.getComputedStyle(node).overflowY
      if (overflowY === 'auto' || overflowY === 'scroll') return true
    }
    node = node.parentElement
  }

  return false
}

/** Modal aberto trava o scroll do body - o gesto ali é do modal, não da página */
function isScrollLocked(): boolean {
  return (
    document.body.hasAttribute('data-scroll-locked') ||
    window.getComputedStyle(document.body).overflow === 'hidden' ||
    !!document.querySelector('[role="dialog"][data-state="open"]')
  )
}

/**
 * Puxar-para-atualizar no mobile.
 *
 * Em PWA instalado (standalone) o navegador não oferece o pull-to-refresh
 * nativo nem a barra de endereço com botão de recarregar, então sem isto não
 * há como atualizar a tela pelo gesto.
 */
export function usePullToRefresh(onRefresh?: () => void | Promise<void>) {
  const [phase, setPhase] = useState<PullPhase>('idle')
  const [distance, setDistance] = useState(0)

  const startY = useRef(0)
  const startX = useRef(0)
  const tracking = useRef(false)
  const phaseRef = useRef<PullPhase>('idle')

  const setPhaseSafe = useCallback((next: PullPhase) => {
    phaseRef.current = next
    setPhase(next)
  }, [])

  const runRefresh = useCallback(async () => {
    setPhaseSafe('refreshing')
    setDistance(THRESHOLD)

    try {
      if (onRefresh) {
        await onRefresh()
        // Recolhe o indicador quando o refresh é local (sem reload da página)
        setPhaseSafe('idle')
        setDistance(0)
      } else {
        window.location.reload()
      }
    } catch {
      setPhaseSafe('idle')
      setDistance(0)
    }
  }, [onRefresh, setPhaseSafe])

  useEffect(() => {
    // Só faz sentido onde existe toque
    if (typeof window === 'undefined' || !('ontouchstart' in window)) return

    const onTouchStart = (e: TouchEvent) => {
      if (phaseRef.current === 'refreshing') return
      if (e.touches.length !== 1) return
      // Notebook com tela de toque: o indicador é md:hidden, então recarregar
      // ali seria um reload sem nenhum retorno visual
      if (window.innerWidth >= MOBILE_MAX_WIDTH) return
      if (window.scrollY > 0) return
      if (isScrollLocked()) return
      if (hasScrolledScrollableAncestor(e.target)) return

      startY.current = e.touches[0].clientY
      startX.current = e.touches[0].clientX
      tracking.current = true
    }

    const onTouchMove = (e: TouchEvent) => {
      if (!tracking.current || phaseRef.current === 'refreshing') return

      const deltaY = e.touches[0].clientY - startY.current
      const deltaX = e.touches[0].clientX - startX.current

      // Puxão para cima ou gesto horizontal: devolve o controle ao scroll normal
      if (deltaY <= 0 || Math.abs(deltaX) > Math.abs(deltaY)) {
        tracking.current = false
        if (phaseRef.current !== 'idle') {
          setPhaseSafe('idle')
          setDistance(0)
        }
        return
      }

      if (deltaY < MIN_DELTA) return

      // A partir daqui o gesto é nosso: segura o overscroll nativo
      if (e.cancelable) e.preventDefault()

      const pulled = Math.min(deltaY * RESISTANCE, MAX_PULL)
      setDistance(pulled)
      setPhaseSafe(pulled >= THRESHOLD ? 'ready' : 'pulling')
    }

    const onTouchEnd = () => {
      if (!tracking.current) return
      tracking.current = false

      if (phaseRef.current === 'ready') {
        runRefresh()
      } else if (phaseRef.current !== 'refreshing') {
        setPhaseSafe('idle')
        setDistance(0)
      }
    }

    // passive:false em touchmove é obrigatório para poder chamar preventDefault
    document.addEventListener('touchstart', onTouchStart, { passive: true })
    document.addEventListener('touchmove', onTouchMove, { passive: false })
    document.addEventListener('touchend', onTouchEnd, { passive: true })
    document.addEventListener('touchcancel', onTouchEnd, { passive: true })

    return () => {
      document.removeEventListener('touchstart', onTouchStart)
      document.removeEventListener('touchmove', onTouchMove)
      document.removeEventListener('touchend', onTouchEnd)
      document.removeEventListener('touchcancel', onTouchEnd)
    }
  }, [runRefresh, setPhaseSafe])

  return { phase, distance, threshold: THRESHOLD }
}
