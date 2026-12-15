'use client'

import { useCallback, useEffect, useState } from 'react'

type PushState = 'unsupported' | 'needs-install' | 'denied' | 'off' | 'on' | 'not-configured'

function urlBase64ToUint8Array(base64: string) {
  const padding = '='.repeat((4 - (base64.length % 4)) % 4)
  const raw = atob((base64 + padding).replace(/-/g, '+').replace(/_/g, '/'))
  return Uint8Array.from(Array.from(raw, c => c.charCodeAt(0)))
}

/**
 * Estado e ativação do Web Push neste aparelho.
 * No iPhone o push só funciona com o app instalado na Tela de Início (iOS 16.4+).
 */
export function usePushNotifications() {
  const [state, setState] = useState<PushState>('unsupported')
  const [busy, setBusy] = useState(false)
  const publicKey = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY

  const refresh = useCallback(async () => {
    if (typeof window === 'undefined') return
    const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent)
    const standalone = window.matchMedia('(display-mode: standalone)').matches
      || (navigator as any).standalone === true
    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      setState(isIOS && !standalone ? 'needs-install' : 'unsupported')
      return
    }
    if (!publicKey) { setState('not-configured'); return }
    if (Notification.permission === 'denied') { setState('denied'); return }
    const reg = await navigator.serviceWorker.getRegistration()
    const sub = await reg?.pushManager.getSubscription()
    setState(sub ? 'on' : 'off')
  }, [publicKey])

  useEffect(() => { refresh() }, [refresh])

  const enable = useCallback(async () => {
    if (!publicKey) return false
    setBusy(true)
    try {
      const permission = await Notification.requestPermission()
      if (permission !== 'granted') { await refresh(); return false }
      const reg = await navigator.serviceWorker.ready
      const sub = await reg.pushManager.getSubscription()
        || await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(publicKey),
        })
      const res = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(sub.toJSON()),
      })
      if (res.ok) await fetch('/api/push/test', { method: 'POST' })
      await refresh()
      return res.ok
    } catch (error) {
      console.error('Erro ao ativar push:', error)
      return false
    } finally {
      setBusy(false)
    }
  }, [publicKey, refresh])

  const disable = useCallback(async () => {
    setBusy(true)
    try {
      const reg = await navigator.serviceWorker.getRegistration()
      const sub = await reg?.pushManager.getSubscription()
      if (sub) {
        await fetch('/api/push/subscribe', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: sub.endpoint }),
        })
        await sub.unsubscribe()
      }
      await refresh()
    } finally {
      setBusy(false)
    }
  }, [refresh])

  return { state, busy, enable, disable }
}
