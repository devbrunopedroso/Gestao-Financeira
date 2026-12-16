'use client'

import { useCallback, useEffect, useState } from 'react'
import Link from 'next/link'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { AccountSelector } from '@/components/accounts/AccountSelector'
import {
  Smartphone, KeyRound, Copy, Check, Trash2, Loader2, AlertTriangle, ArrowLeft, Send,
  RefreshCw, ScrollText,
} from 'lucide-react'

interface DeviceKey {
  id: string
  name: string
  createdAt: string
  lastUsedAt: string | null
  lastCaptureAt: string | null
  iosVersion: string | null
  shortcutVersion: string | null
  account: { id: string; name: string }
}

interface CaptureAttempt {
  id: string
  deviceKeyId: string
  outcome: 'captured' | 'discarded' | 'duplicate' | 'rejected' | 'rate_limited' | 'error'
  status: number
  reason: string | null
  appName: string | null
  preview: string | null
  userAgent: string | null
  createdAt: string
}

const OUTCOME: Record<CaptureAttempt['outcome'], { label: string; variant: 'success' | 'warning' | 'destructive' | 'secondary' | 'outline' }> = {
  captured: { label: 'Capturada', variant: 'success' },
  duplicate: { label: 'Repetida', variant: 'secondary' },
  discarded: { label: 'Ignorada', variant: 'outline' },
  rejected: { label: 'Recusada', variant: 'destructive' },
  rate_limited: { label: 'Limite', variant: 'warning' },
  error: { label: 'Erro', variant: 'destructive' },
}

const brtTime = (iso: string) => new Date(iso).toLocaleString('pt-BR', {
  timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
})

function AttemptsLog({ keys, refreshKey }: { keys: DeviceKey[]; refreshKey: number }) {
  const [attempts, setAttempts] = useState<CaptureAttempt[]>([])
  const [loading, setLoading] = useState(false)
  const [open, setOpen] = useState<string | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/device-keys/attempts?limit=50', { cache: 'no-store' })
      if (res.ok) setAttempts(await res.json())
    } finally {
      setLoading(false)
    }
  }, [])

  // Atualiza sozinho a cada 15 s com a página visível: ajuda a testar com o iPhone na mão
  useEffect(() => {
    load()
    const id = setInterval(() => { if (document.visibilityState === 'visible') load() }, 15_000)
    return () => clearInterval(id)
  }, [load, refreshKey])

  const names = new Map(keys.map(k => [k.id, k.name]))

  return (
    <Card>
      <CardHeader className="pb-3 flex flex-row items-center justify-between gap-2 space-y-0">
        <div>
          <CardTitle className="text-base sm:text-lg flex items-center gap-2">
            <ScrollText className="h-5 w-5" /> 4. Log de tentativas
          </CardTitle>
          <p className="text-xs text-muted-foreground mt-1">
            Cada vez que o atalho chama o servidor, inclusive as recusadas. Guardado por 7 dias.
          </p>
        </div>
        <Button size="sm" variant="outline" className="gap-1 shrink-0" onClick={load} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} /> Atualizar
        </Button>
      </CardHeader>
      <CardContent className="space-y-2">
        {attempts.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Nenhuma tentativa ainda. Se uma notificação do banco chegou e nada aparece aqui, a automação
            não disparou ou o atalho não tem o cabeçalho Authorization com a chave.
          </p>
        ) : attempts.map(a => {
          const o = OUTCOME[a.outcome] ?? OUTCOME.error
          const expanded = open === a.id
          return (
            <button
              key={a.id}
              type="button"
              onClick={() => setOpen(expanded ? null : a.id)}
              className="w-full text-left rounded-lg border p-2.5 hover:bg-muted/40 transition-colors"
            >
              <div className="flex items-center gap-2 flex-wrap">
                <Badge variant={o.variant} className="text-[10px]">{o.label}</Badge>
                <span className="text-xs tabular-nums text-muted-foreground">{brtTime(a.createdAt)}</span>
                {a.appName && <span className="text-xs font-medium">{a.appName}</span>}
                {keys.length > 1 && (
                  <span className="text-[10px] text-muted-foreground">· {names.get(a.deviceKeyId) ?? 'aparelho'}</span>
                )}
                <span className="text-[10px] text-muted-foreground ml-auto">HTTP {a.status}</span>
              </div>
              {a.reason && <p className="text-xs mt-1">{a.reason}</p>}
              {a.preview && (
                <p className={`text-xs text-muted-foreground mt-1 font-mono break-words ${expanded ? '' : 'line-clamp-1'}`}>
                  {a.preview}
                </p>
              )}
              {expanded && a.userAgent && (
                <p className="text-[10px] text-muted-foreground mt-1 break-all">{a.userAgent}</p>
              )}
            </button>
          )
        })}
      </CardContent>
    </Card>
  )
}

function timeAgo(iso: string | null) {
  if (!iso) return 'nunca'
  const min = Math.round((Date.now() - new Date(iso).getTime()) / 60000)
  if (min < 1) return 'agora'
  if (min < 60) return `há ${min} min`
  const h = Math.round(min / 60)
  if (h < 24) return `há ${h} h`
  return `há ${Math.round(h / 24)} dias`
}

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    await navigator.clipboard.writeText(value)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }
  return (
    <div className="space-y-1">
      <Label className="text-xs">{label}</Label>
      <div className="flex gap-2">
        <Input readOnly value={value} className="font-mono text-xs h-9" onFocus={e => e.target.select()} />
        <Button size="sm" variant="outline" className="h-9 gap-1 shrink-0" onClick={copy}>
          {copied ? <Check className="h-3.5 w-3.5 text-success" /> : <Copy className="h-3.5 w-3.5" />}
          {copied ? 'Copiado' : 'Copiar'}
        </Button>
      </div>
    </div>
  )
}

const STEPS: Array<{ title: string; detail: string }> = [
  { title: 'Receber entrada da automação', detail: 'Primeira ação do atalho. Em "Se não houver entrada" escolha Parar.' },
  { title: 'Texto: "Cole a chave"', detail: 'Ação Texto com a chave. Marque como pergunta de importação. Variável: Chave.' },
  { title: 'Texto: "Endereço"', detail: 'Ação Texto com a URL acima. Pergunta de importação. Variável: URL.' },
  { title: 'Pegar App, Título, Subtítulo e Corpo', detail: 'Da entrada da automação (a notificação).' },
  { title: 'Data Atual → Formatar Data', detail: 'Formato ISO 8601, incluindo hora (com segundos e fuso). Variável: Notificada.' },
  { title: 'Obter Detalhes do Dispositivo', detail: 'Versão do Sistema. Variável: iOS.' },
  { title: 'Texto "1"', detail: 'Variável: VersaoAtalho.' },
  { title: 'Dicionário', detail: 'Chaves: app, title, subtitle, body, notifiedAt, iosVersion, shortcutVersion, com as variáveis acima.' },
  { title: 'Obter Conteúdo do URL', detail: 'URL = variável URL. Método POST. Cabeçalhos: Authorization = "Bearer " + Chave e Content-Type = application/json. Corpo: JSON = Dicionário.' },
  { title: 'Automação "Notificação"', detail: 'No app Atalhos → Automação → Nova → Notificação. Marque os apps Itaú, XP e Inter. Ligue "Executar Imediatamente" e desligue "Notificar ao Executar". Ação: rodar o atalho acima.' },
]

/**
 * Configuração da captura de compras pela notificação do banco (iPhone).
 */
export function CaptureSetupPage() {
  const [accountId, setAccountId] = useState('')
  const [name, setName] = useState('iPhone')
  const [keys, setKeys] = useState<DeviceKey[]>([])
  const [creating, setCreating] = useState(false)
  const [newToken, setNewToken] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [testResult, setTestResult] = useState<string | null>(null)
  const [origin, setOrigin] = useState('')
  const [logVersion, setLogVersion] = useState(0)

  useEffect(() => { setOrigin(window.location.origin) }, [])
  const inboundUrl = `${origin}/api/captures/inbound`

  const load = useCallback(async () => {
    const res = await fetch('/api/device-keys', { cache: 'no-store' })
    if (res.ok) setKeys(await res.json())
  }, [])

  useEffect(() => { load() }, [load])

  const create = async () => {
    setCreating(true)
    setError(null)
    setTestResult(null)
    try {
      const res = await fetch('/api/device-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accountId, name }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) { setError(data.message || 'Erro ao gerar chave'); return }
      setNewToken(data.token)
      await load()
    } finally {
      setCreating(false)
    }
  }

  const revoke = async (key: DeviceKey) => {
    if (!window.confirm(`Revogar "${key.name}"? O atalho desse aparelho para de funcionar.`)) return
    await fetch(`/api/device-keys/${key.id}`, { method: 'DELETE' })
    await load()
  }

  // Simula o que o atalho manda, usando a chave recém-criada
  const sendTest = async () => {
    if (!newToken) return
    setTestResult('Enviando…')
    const res = await fetch('/api/captures/inbound', {
      method: 'POST',
      headers: { Authorization: `Bearer ${newToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        app: 'Teste',
        title: 'Compra aprovada',
        subtitle: '',
        body: 'Compra aprovada de R$ 1,00 em LOJA TESTE no cartão de crédito final 0000.',
        notifiedAt: new Date().toISOString(),
        iosVersion: 'web',
        shortcutVersion: '1',
      }),
    })
    const data = await res.json().catch(() => ({}))
    setTestResult(res.ok
      ? `Resposta: ${data.outcome}. ${data.outcome === 'captured' ? 'Veja em Despesas → A lançar (pode descartar).' : ''}`
      : `Erro ${res.status}: ${data.message || ''}`)
    await load()
    setLogVersion(v => v + 1)
  }

  return (
    <div className="space-y-4 sm:space-y-6 max-w-3xl">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold flex items-center gap-2">
            <Smartphone className="h-6 w-6 sm:h-7 sm:w-7 text-primary" /> Captura pelo iPhone
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            A notificação de compra do Itaú, XP ou Inter vira um lançamento em Despesas → A lançar.
          </p>
        </div>
        <Button asChild variant="outline" size="sm" className="gap-1">
          <Link href="/expenses?tab=captures"><ArrowLeft className="h-3.5 w-3.5" /> A lançar</Link>
        </Button>
      </div>

      {/* 1. Gerar chave */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base sm:text-lg flex items-center gap-2">
            <KeyRound className="h-5 w-5" /> 1. Gerar a chave do aparelho
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs">Conta que recebe as compras</Label>
              <AccountSelector value={accountId} onChange={setAccountId} />
            </div>
            <div className="space-y-1">
              <Label className="text-xs">Nome do aparelho</Label>
              <Input value={name} onChange={e => setName(e.target.value)} maxLength={60} />
            </div>
          </div>
          <Button onClick={create} disabled={creating || !accountId} className="gap-1">
            {creating ? <Loader2 className="h-4 w-4 animate-spin" /> : <KeyRound className="h-4 w-4" />} Gerar chave
          </Button>
          {error && <p className="text-xs text-destructive">{error}</p>}

          {newToken && (
            <div className="rounded-lg border border-warning/50 bg-warning/5 p-3 space-y-3">
              <p className="text-xs font-medium flex items-center gap-1 text-warning">
                <AlertTriangle className="h-3.5 w-3.5" /> Copie agora: a chave não aparece de novo.
              </p>
              <CopyField label="Chave (cole no atalho)" value={newToken} />
              <CopyField label="Endereço (URL)" value={inboundUrl} />
              <div className="flex items-center gap-2 flex-wrap">
                <Button size="sm" variant="outline" className="gap-1" onClick={sendTest}>
                  <Send className="h-3.5 w-3.5" /> Enviar compra de teste
                </Button>
                {testResult && <span className="text-xs text-muted-foreground">{testResult}</span>}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2. Montar o atalho */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base sm:text-lg">2. Montar o atalho no iPhone</CardTitle>
          <p className="text-xs text-muted-foreground">
            No app Atalhos, crie um atalho &quot;Capturar compra&quot; com as ações abaixo, nesta ordem.
          </p>
        </CardHeader>
        <CardContent>
          <ol className="space-y-2">
            {STEPS.map((s, i) => (
              <li key={i} className="flex gap-3">
                <span className="h-6 w-6 shrink-0 rounded-full bg-primary/10 text-primary text-xs font-bold flex items-center justify-center">{i + 1}</span>
                <div>
                  <p className="text-sm font-medium">{s.title}</p>
                  <p className="text-xs text-muted-foreground">{s.detail}</p>
                </div>
              </li>
            ))}
          </ol>
          <div className="mt-4 rounded-lg bg-muted/50 p-3 space-y-1 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">Importante</p>
            <p>• Nos Ajustes do iPhone → Notificações → Itaú/XP/Inter, deixe &quot;Mostrar Pré-visualizações&quot; em <b>Sempre</b>. Senão, com o celular bloqueado, o texto chega vazio.</p>
            <p>• O gatilho &quot;Notificação&quot; só aparece em versões recentes do iOS. Se não aparecer em Automação, atualize o iPhone.</p>
            <p>• Pix, transferências, faturas e estornos são ignorados automaticamente: só compras no cartão viram lançamento.</p>
          </div>
        </CardContent>
      </Card>

      {/* 3. Aparelhos */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base sm:text-lg">3. Aparelhos conectados</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {keys.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nenhum aparelho ainda.</p>
          ) : keys.map(k => (
            <div key={k.id} className="flex items-center justify-between gap-2 rounded-lg border p-3">
              <div className="min-w-0">
                <p className="text-sm font-medium flex items-center gap-2">
                  {k.name}
                  {k.lastCaptureAt
                    ? <Badge variant="success" className="text-[10px]">Funcionando</Badge>
                    : <Badge variant="outline" className="text-[10px]">Aguardando 1ª compra</Badge>}
                </p>
                <p className="text-xs text-muted-foreground">
                  Conta {k.account.name} · última compra {timeAgo(k.lastCaptureAt)} · último contato {timeAgo(k.lastUsedAt)}
                  {k.iosVersion && ` · iOS ${k.iosVersion}`}
                </p>
              </div>
              <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive shrink-0" title="Revogar" onClick={() => revoke(k)}>
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
        </CardContent>
      </Card>

      <AttemptsLog keys={keys} refreshKey={logVersion} />
    </div>
  )
}
