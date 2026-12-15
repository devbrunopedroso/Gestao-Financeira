'use client'

import { useCallback, useEffect, useState } from 'react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Progress } from '@/components/ui/progress'
import { Skeleton } from '@/components/ui/skeleton'
import { formatCurrency } from '@/lib/helpers'
import { Activity, Pencil, Check, X, Lightbulb } from 'lucide-react'

interface ScoreResponse {
  score: number
  maxScore: number
  level: string
  metrics: {
    costOfLiving: number
    savingsRate: number
    reserveMonths: number
    invested: { total: number; manual: number; piggyBanks: number; assets: number }
  }
  pillars: Array<{ key: string; name: string; score: number; max: number; detail: string }>
  tips: string[]
}

interface Props {
  accountId: string
  month: number
  year: number
  hideValues?: boolean
}

// Faixas do medidor: cor acompanha o nivel do score
function scoreColor(score: number) {
  if (score >= 801) return '#10b981'
  if (score >= 601) return '#22c55e'
  if (score >= 401) return '#f59e0b'
  if (score >= 201) return '#f97316'
  return '#ef4444'
}

function pillarColor(ratio: number) {
  if (ratio >= 0.75) return 'bg-success'
  if (ratio >= 0.4) return 'bg-warning'
  return 'bg-destructive'
}

/** Semicirculo de 0 a 1000 */
function Gauge({ score, max }: { score: number; max: number }) {
  const ratio = Math.max(0, Math.min(1, score / max))
  const r = 80
  const circumference = Math.PI * r
  const color = scoreColor(score)
  return (
    <svg viewBox="0 0 200 115" className="w-full max-w-[240px]" role="img" aria-label={`Score ${score} de ${max}`}>
      <path d="M 20 100 A 80 80 0 0 1 180 100" fill="none" stroke="currentColor" strokeOpacity={0.12} strokeWidth={16} strokeLinecap="round" />
      <path
        d="M 20 100 A 80 80 0 0 1 180 100"
        fill="none"
        stroke={color}
        strokeWidth={16}
        strokeLinecap="round"
        strokeDasharray={circumference}
        strokeDashoffset={circumference * (1 - ratio)}
        style={{ transition: 'stroke-dashoffset 0.6s ease' }}
      />
      <text x="100" y="88" textAnchor="middle" className="fill-foreground" fontSize="34" fontWeight="700">{score}</text>
      <text x="100" y="108" textAnchor="middle" className="fill-muted-foreground" fontSize="11">de {max}</text>
    </svg>
  )
}

export function FinancialHealthMeter({ accountId, month, year, hideValues }: Props) {
  const [data, setData] = useState<ScoreResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(false)
  const [investedInput, setInvestedInput] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const mask = (v: number) => (hideValues ? '••••••' : formatCurrency(v))

  const load = useCallback(async () => {
    if (!accountId) return
    setLoading(true)
    try {
      const res = await fetch(`/api/financial-score?accountId=${accountId}&month=${month}&year=${year}`)
      if (res.ok) setData(await res.json())
    } finally {
      setLoading(false)
    }
  }, [accountId, month, year])

  useEffect(() => { load() }, [load])

  useEffect(() => {
    window.addEventListener('finance:data-changed', load)
    return () => window.removeEventListener('finance:data-changed', load)
  }, [load])

  const startEdit = () => {
    setInvestedInput(data ? String(data.metrics.invested.manual || '') : '')
    setError(null)
    setEditing(true)
  }

  const saveInvested = async () => {
    // Aceita "10.000,50" e "10000.50"
    const raw = investedInput.trim()
    const normalized = raw.includes(',') ? raw.replace(/\./g, '').replace(',', '.') : raw
    const value = Number(normalized || 0)
    if (!Number.isFinite(value) || value < 0) {
      setError('Valor inválido')
      return
    }
    setSaving(true)
    setError(null)
    try {
      const res = await fetch(`/api/accounts/${accountId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ investedAmount: value }),
      })
      if (!res.ok) {
        const body = await res.json().catch(() => ({}))
        setError(body.message || 'Erro ao salvar')
        return
      }
      setEditing(false)
      await load()
    } finally {
      setSaving(false)
    }
  }

  if (loading && !data) {
    return <Skeleton className="h-[320px]" />
  }
  if (!data) return null

  const { metrics } = data
  const reserveLabel = metrics.reserveMonths >= 99 ? '+99' : metrics.reserveMonths.toFixed(1)

  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base sm:text-lg flex items-center gap-2">
          <Activity className="h-5 w-5 text-primary" />
          Medidor de Saúde Financeira
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-[260px_1fr] gap-6 items-center">
          {/* Gauge + nivel */}
          <div className="flex flex-col items-center">
            <Gauge score={data.score} max={data.maxScore} />
            <p className="text-lg font-bold" style={{ color: scoreColor(data.score) }}>{data.level}</p>
          </div>

          {/* Pilares */}
          <div className="space-y-3">
            {data.pillars.map(p => (
              <div key={p.key} className="space-y-1">
                <div className="flex items-center justify-between text-xs sm:text-sm">
                  <span className="font-medium">{p.name}</span>
                  <span className="text-muted-foreground">{p.score}/{p.max}</span>
                </div>
                <Progress value={(p.score / p.max) * 100} className="h-2" indicatorClassName={pillarColor(p.score / p.max)} />
                <p className="text-xs text-muted-foreground">{p.detail}</p>
              </div>
            ))}
          </div>
        </div>

        {/* Investido / reserva */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="rounded-lg border p-3">
            <p className="text-xs text-muted-foreground">Total investido</p>
            <p className="text-lg font-bold text-success">{mask(metrics.invested.total)}</p>
            <p className="text-[11px] text-muted-foreground">
              Informado {mask(metrics.invested.manual)} · Caixinhas {mask(metrics.invested.piggyBanks)}
              {metrics.invested.assets > 0 && <> · Patrimônios {mask(metrics.invested.assets)}</>}
            </p>
          </div>
          <div className="rounded-lg border p-3">
            <p className="text-xs text-muted-foreground">Reserva cobre</p>
            <p className="text-lg font-bold">{reserveLabel} meses</p>
            <p className="text-[11px] text-muted-foreground">Custo de vida {mask(metrics.costOfLiving)}/mês</p>
          </div>
          <div className="rounded-lg border p-3">
            <p className="text-xs text-muted-foreground">Investido fora do app</p>
            {editing ? (
              <div className="flex items-center gap-1 mt-1">
                <Input
                  autoFocus
                  inputMode="decimal"
                  placeholder="Ex: 15.000,00"
                  value={investedInput}
                  onChange={e => setInvestedInput(e.target.value)}
                  onKeyDown={e => { if (e.key === 'Enter') saveInvested(); if (e.key === 'Escape') setEditing(false) }}
                  className="h-8"
                />
                <Button size="icon" className="h-8 w-8 shrink-0" onClick={saveInvested} disabled={saving} aria-label="Salvar">
                  <Check className="h-4 w-4" />
                </Button>
                <Button size="icon" variant="ghost" className="h-8 w-8 shrink-0" onClick={() => setEditing(false)} aria-label="Cancelar">
                  <X className="h-4 w-4" />
                </Button>
              </div>
            ) : (
              <button type="button" onClick={startEdit} className="flex items-center gap-2 mt-1 text-left group">
                <span className="text-lg font-bold">{mask(metrics.invested.manual)}</span>
                <Pencil className="h-3.5 w-3.5 text-muted-foreground group-hover:text-primary" />
              </button>
            )}
            <p className="text-[11px] text-muted-foreground">
              {error ? <span className="text-destructive">{error}</span> : 'Corretora, banco, etc. (não cadastrado aqui)'}
            </p>
          </div>
        </div>

        {data.tips.length > 0 && (
          <div className="rounded-lg bg-primary/5 border border-primary/20 p-3 space-y-1">
            <p className="text-xs font-semibold flex items-center gap-1 text-primary">
              <Lightbulb className="h-3.5 w-3.5" /> Como melhorar
            </p>
            {data.tips.map((t, i) => (
              <p key={i} className="text-xs sm:text-sm text-muted-foreground">• {hideValues ? t.replace(/R\$\s?[\d.,]+/g, '••••••') : t}</p>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  )
}
