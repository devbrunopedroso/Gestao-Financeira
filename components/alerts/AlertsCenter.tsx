'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Badge } from '@/components/ui/badge'
import { usePushNotifications } from '@/hooks/usePushNotifications'
import {
  Bell, BellRing, AlertTriangle, CreditCard, CalendarClock, PiggyBank, Wallet, Check, Loader2, Smartphone,
} from 'lucide-react'

interface FinancialAlert {
  id: string
  kind: 'bill_overdue' | 'bill_due' | 'piggy_bank_pending' | 'budget_over' | 'capture_pending'
  severity: 'critical' | 'warning' | 'info'
  title: string
  message: string
  href: string
  ref?: { type: 'fixedExpense' | 'piggyBank'; id: string; month: number; year: number }
}

const ACCOUNT_KEY = 'selectedAccountId'
const todayKey = () => {
  const d = new Date()
  return `alerts-seen:${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`
}

function readSeen(): Set<string> {
  try {
    return new Set(JSON.parse(localStorage.getItem(todayKey()) || '[]'))
  } catch {
    return new Set()
  }
}

function markSeen(ids: string[]) {
  const seen = readSeen()
  ids.forEach(id => seen.add(id))
  // Limpa chaves de dias anteriores
  Object.keys(localStorage)
    .filter(k => k.startsWith('alerts-seen:') && k !== todayKey())
    .forEach(k => localStorage.removeItem(k))
  localStorage.setItem(todayKey(), JSON.stringify(Array.from(seen)))
}

const severityStyle = {
  critical: 'border-destructive/40 bg-destructive/5',
  warning: 'border-warning/40 bg-warning/5',
  info: 'border-primary/30 bg-primary/5',
}

const kindIcon = {
  bill_overdue: AlertTriangle,
  bill_due: CalendarClock,
  piggy_bank_pending: PiggyBank,
  budget_over: Wallet,
  capture_pending: CreditCard,
}

const iconColor = {
  critical: 'text-destructive',
  warning: 'text-warning',
  info: 'text-primary',
}

/**
 * Central de alertas: sino na barra + modal que abre sozinho ao entrar no app
 * quando há alerta importante ainda não visto hoje.
 */
export function AlertsCenter() {
  const pathname = usePathname()
  const [accountId, setAccountId] = useState<string | null>(null)
  const [alerts, setAlerts] = useState<FinancialAlert[]>([])
  const [open, setOpen] = useState(false)
  const [acting, setActing] = useState<string | null>(null)
  const autoOpened = useRef(false)
  const push = usePushNotifications()

  // Conta selecionada (a mesma do AccountSelector)
  const resolveAccount = useCallback(async () => {
    const saved = localStorage.getItem(ACCOUNT_KEY)
    if (saved) { setAccountId(saved); return }
    const res = await fetch('/api/accounts')
    if (res.ok) {
      const accounts = await res.json()
      if (accounts[0]?.id) setAccountId(accounts[0].id)
    }
  }, [])

  useEffect(() => { resolveAccount() }, [resolveAccount, pathname])

  const load = useCallback(async () => {
    if (!accountId) return
    const res = await fetch(`/api/alerts?accountId=${accountId}`, { cache: 'no-store' })
    if (!res.ok) return
    const data = await res.json()
    const list: FinancialAlert[] = data.alerts || []
    setAlerts(list)

    // Abre sozinho uma vez por sessão se houver alerta importante não visto hoje
    if (!autoOpened.current) {
      const seen = readSeen()
      const unseenImportant = list.some(a => a.severity !== 'info' && !seen.has(a.id))
      if (unseenImportant) {
        autoOpened.current = true
        setOpen(true)
      }
    }
  }, [accountId])

  useEffect(() => { load() }, [load])

  // Recarrega ao voltar para o app (PWA retomado do segundo plano)
  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [load])

  const close = () => {
    markSeen(alerts.map(a => a.id))
    setOpen(false)
  }

  const quickPay = async (alert: FinancialAlert) => {
    if (!alert.ref) return
    setActing(alert.id)
    try {
      const { type, id, month, year } = alert.ref
      const url = type === 'fixedExpense' ? `/api/expenses/fixed/${id}/pay` : `/api/piggy-banks/${id}/pay`
      await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ month, year }),
      })
      // Avisa as telas abertas para recarregarem os dados
      window.dispatchEvent(new CustomEvent('finance:data-changed'))
      await load()
    } finally {
      setActing(null)
    }
  }

  const importantCount = alerts.filter(a => a.severity !== 'info').length
  const count = alerts.length

  return (
    <>
      <Button
        variant="ghost"
        size="icon"
        className="relative h-9 w-9"
        onClick={() => setOpen(true)}
        aria-label={`Alertas${count ? ` (${count})` : ''}`}
        title="Alertas"
      >
        {importantCount > 0 ? <BellRing className="h-5 w-5 text-warning" /> : <Bell className="h-5 w-5" />}
        {count > 0 && (
          <span className={`absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full text-[10px] font-bold flex items-center justify-center text-white ${importantCount > 0 ? 'bg-destructive' : 'bg-primary'}`}>
            {count > 9 ? '9+' : count}
          </span>
        )}
      </Button>

      <Dialog open={open} onOpenChange={o => (o ? setOpen(true) : close())}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <BellRing className="h-5 w-5 text-warning" /> Alertas
            </DialogTitle>
            <DialogDescription>
              {count === 0 ? 'Tudo em dia por aqui.' : `${count} ${count === 1 ? 'item precisa' : 'itens precisam'} da sua atenção`}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-2">
            {count === 0 && (
              <div className="flex flex-col items-center py-6 text-muted-foreground">
                <Check className="h-10 w-10 text-success mb-2" />
                <p className="text-sm">Nenhuma conta vencendo ou atrasada.</p>
              </div>
            )}
            {alerts.map(alert => {
              const Icon = kindIcon[alert.kind]
              return (
                <div key={alert.id} className={`rounded-lg border p-3 ${severityStyle[alert.severity]}`}>
                  <div className="flex items-start gap-3">
                    <Icon className={`h-5 w-5 mt-0.5 shrink-0 ${iconColor[alert.severity]}`} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold">{alert.title}</p>
                      <p className="text-xs text-muted-foreground">{alert.message}</p>
                      <div className="flex gap-2 mt-2">
                        {alert.ref && (
                          <Button size="sm" className="h-7 text-xs gap-1" disabled={acting === alert.id} onClick={() => quickPay(alert)}>
                            {acting === alert.id ? <Loader2 className="h-3 w-3 animate-spin" /> : <Check className="h-3 w-3" />}
                            {alert.ref.type === 'fixedExpense' ? 'Marcar como paga' : 'Lançar aporte'}
                          </Button>
                        )}
                        <Button asChild size="sm" variant="outline" className="h-7 text-xs">
                          <Link href={alert.href} onClick={close}>Ver</Link>
                        </Button>
                      </div>
                    </div>
                    {alert.severity === 'critical' && <Badge variant="destructive" className="text-[10px]">Urgente</Badge>}
                  </div>
                </div>
              )
            })}
          </div>

          {/* Ativar push neste aparelho */}
          {push.state === 'off' && (
            <div className="rounded-lg border border-dashed p-3 flex items-center gap-3">
              <Smartphone className="h-5 w-5 text-primary shrink-0" />
              <p className="text-xs text-muted-foreground flex-1">Receba estes avisos no celular, mesmo com o app fechado.</p>
              <Button size="sm" className="h-7 text-xs" disabled={push.busy} onClick={push.enable}>
                {push.busy ? <Loader2 className="h-3 w-3 animate-spin" /> : 'Ativar'}
              </Button>
            </div>
          )}
          {push.state === 'needs-install' && (
            <p className="text-xs text-muted-foreground rounded-lg border border-dashed p-3">
              Para receber notificações no iPhone, adicione o app à Tela de Início (Compartilhar → Adicionar à Tela de Início) e abra por lá.
            </p>
          )}
          {push.state === 'denied' && (
            <p className="text-xs text-muted-foreground rounded-lg border border-dashed p-3">
              As notificações estão bloqueadas para este app. Libere nas configurações do aparelho para receber os avisos.
            </p>
          )}
          {push.state === 'on' && (
            <p className="text-xs text-muted-foreground flex items-center gap-1">
              <Check className="h-3 w-3 text-success" /> Notificações ativas neste aparelho ·
              <button type="button" className="underline" onClick={push.disable} disabled={push.busy}>desativar</button>
            </p>
          )}

          <DialogFooter>
            <Button onClick={close} className="w-full sm:w-auto">Ok, entendi</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
