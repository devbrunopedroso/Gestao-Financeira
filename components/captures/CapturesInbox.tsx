'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { NativeSelect } from '@/components/ui/select-native'
import { formatCurrency } from '@/lib/helpers'
import {
  Smartphone, Check, X, Link2, Loader2, ChevronDown, ChevronUp, RotateCcw, Settings, Inbox,
} from 'lucide-react'

interface Candidate {
  id: string; description: string | null; amount: number; date: string
  category?: { name: string } | null
}

interface Capture {
  id: string
  appName: string
  kind: 'CREDIT' | 'DEBIT' | 'UNKNOWN'
  amount: number
  installmentCount: number | null
  cardLast4: string
  storeName: string | null
  merchantRaw: string | null
  notifiedAt: string
  occurredOn: string
  rawText: string | null
  status: 'PENDING' | 'POSTED' | 'LINKED' | 'DISMISSED'
  dismissReason: string | null
  suggestedCategoryId?: string | null
  candidates?: Candidate[]
  expense?: Candidate | null
}

interface CategoryOption { id: string; name: string; icon: string | null; isDefault?: boolean }

interface Props {
  accountId: string
  categories: CategoryOption[]
  /** Categoria padrão ("default-N") vira registro real antes de usar */
  resolveCategoryId: (id: string) => Promise<string | undefined>
  /** Avisa a página para recarregar despesas e contadores */
  onChanged?: () => void
  onCountChange?: (count: number) => void
}

const kindLabel = { CREDIT: 'Crédito', DEBIT: 'Débito', UNKNOWN: 'Cartão' }
const statusLabel = { POSTED: 'Lançada', LINKED: 'Ligada', DISMISSED: 'Não é gasto', PENDING: 'A lançar' }

const fmtDay = (day: string) => {
  const [y, m, d] = day.split('-')
  return `${d}/${m}/${y}`
}
const fmtTime = (iso: string) =>
  new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Sao_Paulo' })

function CaptureCard({
  capture, categories, busy, onPost, onLink, onDismiss,
}: {
  capture: Capture
  categories: CategoryOption[]
  busy: boolean
  onPost: (c: Capture, data: { categoryId: string; description: string }) => void
  onLink: (c: Capture, expenseId: string) => void
  onDismiss: (c: Capture) => void
}) {
  const [categoryId, setCategoryId] = useState(capture.suggestedCategoryId || '')
  const [description, setDescription] = useState(capture.storeName || capture.merchantRaw || '')
  const [showRaw, setShowRaw] = useState(false)
  const candidates = capture.candidates || []

  return (
    <div className="rounded-lg border p-3 space-y-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-lg font-bold text-destructive">
            {formatCurrency(capture.amount)}
            {capture.installmentCount && (
              <span className="text-xs font-normal text-muted-foreground ml-1">
                em {capture.installmentCount}x de {formatCurrency(capture.amount / capture.installmentCount)}
              </span>
            )}
          </p>
          <p className="text-sm font-medium truncate">{capture.storeName || capture.merchantRaw || 'Loja não identificada'}</p>
          <div className="flex items-center gap-1 flex-wrap mt-1">
            <Badge variant="secondary" className="text-[10px]">{capture.appName}</Badge>
            <Badge variant="outline" className="text-[10px]">
              {kindLabel[capture.kind]}{capture.cardLast4 && ` final ${capture.cardLast4}`}
            </Badge>
            <span className="text-[11px] text-muted-foreground">
              {fmtDay(capture.occurredOn)} às {fmtTime(capture.notifiedAt)}
            </span>
          </div>
        </div>
        {capture.rawText && (
          <Button variant="ghost" size="sm" className="h-7 text-xs shrink-0" onClick={() => setShowRaw(v => !v)}>
            Texto {showRaw ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </Button>
        )}
      </div>

      {showRaw && capture.rawText && (
        <p className="text-xs text-muted-foreground whitespace-pre-line rounded bg-muted/50 p-2">{capture.rawText}</p>
      )}

      {candidates.length > 0 && (
        <div className="rounded-md border border-warning/40 bg-warning/5 p-2 space-y-1">
          <p className="text-xs font-medium">Parece já lançada:</p>
          {candidates.map(c => (
            <div key={c.id} className="flex items-center justify-between gap-2">
              <span className="text-xs truncate">
                {c.description || 'Sem descrição'} · {new Date(c.date).toLocaleDateString('pt-BR')}
                {c.category?.name && ` · ${c.category.name}`}
              </span>
              <Button size="sm" variant="outline" className="h-7 text-xs gap-1 shrink-0" disabled={busy} onClick={() => onLink(capture, c.id)}>
                <Link2 className="h-3 w-3" /> Ligar
              </Button>
            </div>
          ))}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <Input value={description} onChange={e => setDescription(e.target.value)} placeholder="Descrição" className="h-9" />
        <NativeSelect value={categoryId} onChange={e => setCategoryId(e.target.value)} className="h-9 py-1">
          <option value="">Sem categoria</option>
          {categories.map(c => (
            <option key={c.id} value={c.id}>{c.icon ? `${c.icon} ` : ''}{c.name}</option>
          ))}
        </NativeSelect>
      </div>

      <div className="flex gap-2">
        <Button size="sm" className="gap-1 flex-1 sm:flex-initial" disabled={busy} onClick={() => onPost(capture, { categoryId, description })}>
          {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Lançar
        </Button>
        <Button size="sm" variant="ghost" className="gap-1 text-muted-foreground" disabled={busy} onClick={() => onDismiss(capture)}>
          <X className="h-3.5 w-3.5" /> Não é gasto
        </Button>
      </div>
    </div>
  )
}

/**
 * Aba "A lançar": compras capturadas pela notificação do banco (atalho do iPhone).
 */
export function CapturesInbox({ accountId, categories, resolveCategoryId, onChanged, onCountChange }: Props) {
  const [pending, setPending] = useState<Capture[]>([])
  const [resolved, setResolved] = useState<Capture[]>([])
  const [showResolved, setShowResolved] = useState(false)
  const [loading, setLoading] = useState(true)
  const [busyId, setBusyId] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    if (!accountId) return
    try {
      const [p, r] = await Promise.all([
        fetch(`/api/captures?accountId=${accountId}&status=pending`, { cache: 'no-store' }),
        fetch(`/api/captures?accountId=${accountId}&status=resolved`, { cache: 'no-store' }),
      ])
      if (p.ok) {
        const list = (await p.json()).captures || []
        setPending(list)
        onCountChange?.(list.length)
      }
      if (r.ok) setResolved((await r.json()).captures || [])
    } finally {
      setLoading(false)
    }
  }, [accountId, onCountChange])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    const onVisible = () => { if (document.visibilityState === 'visible') load() }
    document.addEventListener('visibilitychange', onVisible)
    return () => document.removeEventListener('visibilitychange', onVisible)
  }, [load])

  const act = async (capture: Capture, payload: Record<string, unknown>) => {
    setBusyId(capture.id)
    setError(null)
    try {
      const res = await fetch(`/api/captures/${capture.id}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        setError(data.message || 'Não foi possível concluir')
      }
      await load()
      onChanged?.()
      window.dispatchEvent(new CustomEvent('finance:data-changed'))
    } finally {
      setBusyId(null)
    }
  }

  const handlePost = async (capture: Capture, data: { categoryId: string; description: string }) => {
    setBusyId(capture.id)
    const categoryId = data.categoryId ? await resolveCategoryId(data.categoryId) : undefined
    await act(capture, { action: 'post', categoryId, description: data.description })
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="text-base sm:text-lg flex items-center gap-2">
            <Smartphone className="h-5 w-5 text-primary" /> Compras a lançar
          </CardTitle>
          <Button asChild variant="ghost" size="sm" className="gap-1 text-xs">
            <Link href="/captura"><Settings className="h-3 w-3" /> Configurar</Link>
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Compras lidas da notificação do banco no seu iPhone. Confira e lance com um toque.
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {error && <p className="text-xs text-destructive">{error}</p>}

        {loading ? (
          <div className="space-y-2">{[1, 2].map(i => <Skeleton key={i} className="h-36" />)}</div>
        ) : pending.length === 0 ? (
          <div className="flex flex-col items-center py-8 text-muted-foreground text-center">
            <Inbox className="h-10 w-10 mb-2 opacity-50" />
            <p className="text-sm">Nenhuma compra esperando.</p>
            <p className="text-xs mt-1">
              Ainda não configurou? <Link href="/captura" className="underline text-primary">Configure o atalho do iPhone</Link>
            </p>
          </div>
        ) : (
          pending.map(c => (
            <CaptureCard
              key={c.id}
              capture={c}
              categories={categories}
              busy={busyId === c.id}
              onPost={handlePost}
              onLink={(cap, expenseId) => act(cap, { action: 'link', expenseId })}
              onDismiss={cap => act(cap, { action: 'dismiss' })}
            />
          ))
        )}

        {resolved.length > 0 && (
          <div className="pt-2">
            <Button variant="ghost" size="sm" className="text-xs gap-1 text-muted-foreground" onClick={() => setShowResolved(v => !v)}>
              {showResolved ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              Resolvidas recentemente ({resolved.length})
            </Button>
            {showResolved && (
              <div className="space-y-1 mt-2">
                {resolved.map(c => (
                  <div key={c.id} className="flex items-center justify-between gap-2 rounded-md border p-2 text-xs">
                    <div className="min-w-0">
                      <span className="font-semibold">{formatCurrency(c.amount)}</span>
                      <span className="text-muted-foreground"> · {c.storeName || c.merchantRaw || c.appName} · {fmtDay(c.occurredOn)}</span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <Badge variant={c.status === 'DISMISSED' ? 'outline' : 'success'} className="text-[10px]">{statusLabel[c.status]}</Badge>
                      {c.status === 'DISMISSED' && (
                        <Button size="icon" variant="ghost" className="h-6 w-6" title="Voltar para a lançar" disabled={busyId === c.id} onClick={() => act(c, { action: 'reopen' })}>
                          <RotateCcw className="h-3 w-3" />
                        </Button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
