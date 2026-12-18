'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { Card } from '@/components/ui/Card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { AccountSelector } from '@/components/accounts/AccountSelector'
import { formatCurrency } from '@/lib/helpers'
import { MONTHS } from '@/lib/constants'
import { formatBoletoCode } from '@/lib/boletos/code'
import { daysUntil, dueLabel } from '@/lib/boletos/stages'
import {
  Barcode, Check, Copy, FileText, Keyboard, Loader2, Mail, Pencil, RotateCcw, Send, Trash2, Upload,
} from 'lucide-react'
import { BoletoImportDialog } from './BoletoImportDialog'
import { BoletoFormDialog } from './BoletoFormDialog'
import { fmtDay, readMessage, splitEmails, type BoletoItem } from './shared'

interface PageData {
  boletos: BoletoItem[]
  defaultEmails: string[]
  today: string
  canEdit: boolean
  mailConfigured: boolean
}

const monthTitle = (key: string) => {
  const [year, month] = key.split('-')
  return `${MONTHS[Number(month) - 1]} ${year}`
}

const fmtSent = (iso: string) =>
  new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', timeZone: 'America/Sao_Paulo' })

export function BoletosPage() {
  const [accountId, setAccountId] = useState('')
  const [data, setData] = useState<PageData | null>(null)
  const [showPaid, setShowPaid] = useState(false)
  const [importing, setImporting] = useState<File[] | null>(null)
  // undefined = fechado; null = novo
  const [editing, setEditing] = useState<BoletoItem | null | undefined>(undefined)
  const [busy, setBusy] = useState<string | null>(null)
  const [copied, setCopied] = useState<string | null>(null)
  const [notice, setNotice] = useState<{ text: string; error?: boolean } | null>(null)
  const [emailsText, setEmailsText] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)

  const load = useCallback(async () => {
    if (!accountId) return
    try {
      const res = await fetch(`/api/boletos?accountId=${accountId}`, { cache: 'no-store' })
      if (!res.ok) throw new Error(await readMessage(res, 'Erro ao buscar boletos'))
      const result: PageData = await res.json()
      setData(result)
      setEmailsText(result.defaultEmails.join(', '))
    } catch (e: any) {
      setNotice({ text: e.message || 'Erro de conexão', error: true })
    }
  }, [accountId])

  useEffect(() => { setData(null); load() }, [load])

  /** Chama a API, mostra a mensagem e recarrega */
  const act = async (key: string, url: string, method: string, body: unknown, success: (result: any) => string) => {
    setBusy(key)
    setNotice(null)
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body),
      })
      if (!res.ok) { setNotice({ text: await readMessage(res, 'Não foi possível concluir'), error: true }); return }
      setNotice({ text: success(await res.json()) })
      await load()
    } catch {
      setNotice({ text: 'Erro de conexão', error: true })
    } finally {
      setBusy(null)
    }
  }

  const copy = async (boleto: BoletoItem) => {
    try {
      await navigator.clipboard.writeText(boleto.code!)
      setCopied(boleto.id)
      setTimeout(() => setCopied(null), 2000)
    } catch {
      setNotice({ text: 'Não foi possível copiar. Selecione o código e copie.', error: true })
    }
  }

  const send = (boleto: BoletoItem) => {
    const to = boleto.emails.length ? boleto.emails : data!.defaultEmails
    if (!confirm(`Enviar "${boleto.description}" (${fmtDay(boleto.dueDate)}) para ${to.join(', ')}?`)) return
    act(`send-${boleto.id}`, `/api/boletos/${boleto.id}/send`, 'POST', undefined,
      r => `E-mail enviado para ${r.recipients.join(', ')}`)
  }

  const sendDue = () => {
    if (!confirm('Enviar agora os avisos pendentes dos boletos que vencem em até 10 dias?')) return
    act('send-due', '/api/boletos/send-due', 'POST', { accountId }, r => {
      if (r.failed) return `${r.boletos} boleto(s) avisado(s), ${r.failed} com falha no envio`
      if (!r.boletos) return 'Nenhum aviso pendente agora'
      return `${r.emails} e-mail(s) enviado(s), com ${r.boletos} boleto(s)`
    })
  }

  const closeAndReload = (text: string) => {
    setImporting(null)
    setEditing(undefined)
    setNotice({ text })
    load()
  }

  const visible = (data?.boletos || []).filter(b => !!b.paidAt === showPaid)
  if (showPaid) visible.reverse()
  const months = Array.from(new Set(visible.map(b => b.dueDate.slice(0, 7))))
  const canEdit = !!data?.canEdit

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold flex items-center gap-2">
            <Barcode className="h-6 w-6 sm:h-7 sm:w-7 text-primary" /> Boletos
          </h1>
          <p className="text-sm text-muted-foreground mt-1">Aviso por e-mail 10, 5 e 2 dias antes do vencimento, até ser pago</p>
        </div>
        {canEdit && (
          <div className="flex flex-wrap gap-2">
            <input
              ref={fileInput} type="file" accept="application/pdf,.pdf" multiple className="hidden"
              onChange={e => {
                const files = Array.from(e.target.files || [])
                e.target.value = ''
                if (files.length) setImporting(files)
              }}
            />
            <Button onClick={() => fileInput.current?.click()} className="gap-1"><Upload className="h-4 w-4" /> Enviar PDF</Button>
            <Button variant="outline" onClick={() => setEditing(null)} className="gap-1"><Keyboard className="h-4 w-4" /> Digitar código</Button>
          </div>
        )}
      </div>

      <AccountSelector value={accountId} onChange={setAccountId} />

      {notice && (
        <p role="status" className={`text-sm rounded-md px-3 py-2 ${notice.error ? 'text-destructive bg-destructive/10' : 'text-success bg-success/10'}`}>
          {notice.text}
        </p>
      )}

      {data && canEdit && (
        <Card className="p-4 space-y-3">
          {!data.mailConfigured && (
            <p className="text-sm text-warning bg-warning/10 rounded-md px-3 py-2">
              O envio de e-mail ainda não está configurado no servidor (SMTP_USER e SMTP_PASS). Os avisos não vão sair.
            </p>
          )}
          <div className="flex flex-col sm:flex-row sm:items-end gap-3">
            <div className="flex-1 space-y-2">
              <Label htmlFor="default-emails">E-mails padrão dos avisos</Label>
              <Input
                id="default-emails" value={emailsText} onChange={e => setEmailsText(e.target.value)}
                autoCapitalize="none" inputMode="email"
              />
            </div>
            <Button
              variant="outline" disabled={busy !== null || emailsText === data.defaultEmails.join(', ')}
              onClick={() => act('settings', '/api/boletos/settings', 'PUT', { accountId, emails: splitEmails(emailsText) }, () => 'E-mails padrão salvos')}
            >
              Salvar
            </Button>
            <Button className="gap-1" disabled={busy !== null || !data.mailConfigured} onClick={sendDue}>
              {busy === 'send-due' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Disparar avisos agora
            </Button>
          </div>
          <p className="text-xs text-muted-foreground">Usados nos boletos sem e-mail próprio. Separe por vírgula.</p>
        </Card>
      )}

      <div className="flex gap-2">
        <Button size="sm" variant={showPaid ? 'outline' : 'default'} onClick={() => setShowPaid(false)}>Em aberto</Button>
        <Button size="sm" variant={showPaid ? 'default' : 'outline'} onClick={() => setShowPaid(true)}>Pagos</Button>
      </div>

      {!data ? (
        !notice?.error && <div className="space-y-3">{[1, 2, 3].map(i => <Skeleton key={i} className="h-32" />)}</div>
      ) : visible.length === 0 ? (
        <Card className="p-8 text-center text-sm text-muted-foreground">
          {showPaid ? 'Nenhum boleto pago ainda.' : 'Nenhum boleto em aberto. Envie o PDF para cadastrar, inclusive carnês com várias parcelas.'}
        </Card>
      ) : months.map(month => {
        const items = visible.filter(b => b.dueDate.startsWith(month))
        return (
          <section key={month} className="space-y-2">
            <div className="flex items-baseline justify-between">
              <h2 className="font-semibold">{monthTitle(month)}</h2>
              <span className="text-sm text-muted-foreground">{formatCurrency(items.reduce((s, b) => s + (b.amount || 0), 0))}</span>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {items.map(b => {
                const days = daysUntil(b.dueDate, data.today)
                const last = b.reminders[0]
                return (
                  <Card key={b.id} className="p-4 space-y-3 min-w-0">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-semibold break-words">{b.description}</p>
                        {b.beneficiary && <p className="text-xs text-muted-foreground truncate">{b.beneficiary}</p>}
                      </div>
                      <p className="font-bold shrink-0">{b.amount === null ? 'Sem valor' : formatCurrency(b.amount)}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      <span>{fmtDay(b.dueDate)}</span>
                      {b.paidAt
                        ? <Badge variant="success">Pago</Badge>
                        : <Badge variant={days < 0 ? 'destructive' : days <= 10 ? 'warning' : 'outline'}>{dueLabel(days)}</Badge>}
                    </div>
                    {b.code && !b.paidAt && (
                      <div className="flex items-center gap-2 rounded-md bg-muted p-2">
                        <code className="text-xs break-all flex-1">{formatBoletoCode(b.code)}</code>
                        <Button size="sm" variant="outline" className="h-8 gap-1 shrink-0" onClick={() => copy(b)}>
                          {copied === b.id ? <><Check className="h-3.5 w-3.5" /> Copiado</> : <><Copy className="h-3.5 w-3.5" /> Copiar</>}
                        </Button>
                      </div>
                    )}
                    <p className="text-xs text-muted-foreground flex items-start gap-1 break-all">
                      <Mail className="h-3.5 w-3.5 shrink-0 mt-px" />
                      <span>
                        {(b.emails.length ? b.emails : data.defaultEmails).join(', ')}
                        {last && ` · último envio em ${fmtSent(last.sentAt)}`}
                      </span>
                    </p>
                    <div className="flex flex-wrap items-center gap-1">
                      {canEdit && (
                        <Button
                          size="sm" variant={b.paidAt ? 'outline' : 'default'} className="h-8 gap-1" disabled={busy !== null}
                          onClick={() => act(`pay-${b.id}`, `/api/boletos/${b.id}`, 'PUT', { paid: !b.paidAt },
                            () => (b.paidAt ? 'Boleto reaberto' : 'Boleto marcado como pago'))}
                        >
                          {b.paidAt ? <><RotateCcw className="h-3.5 w-3.5" /> Reabrir</> : <><Check className="h-3.5 w-3.5" /> Pago</>}
                        </Button>
                      )}
                      {canEdit && !b.paidAt && (
                        <Button size="sm" variant="outline" className="h-8 gap-1" disabled={busy !== null || !data.mailConfigured} onClick={() => send(b)}>
                          {busy === `send-${b.id}` ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />} Enviar e-mail
                        </Button>
                      )}
                      {b.hasFile && (
                        <Button asChild size="sm" variant="ghost" className="h-8 gap-1">
                          <a href={`/api/boletos/${b.id}/file`} target="_blank" rel="noreferrer"><FileText className="h-3.5 w-3.5" /> PDF</a>
                        </Button>
                      )}
                      {canEdit && (
                        <div className="ml-auto flex">
                          <Button size="icon" variant="ghost" className="h-8 w-8" aria-label="Editar" onClick={() => setEditing(b)}>
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                          <Button
                            size="icon" variant="ghost" className="h-8 w-8 text-destructive" aria-label="Excluir" disabled={busy !== null}
                            onClick={() => {
                              if (confirm(`Excluir "${b.description}" de ${fmtDay(b.dueDate)}?`)) {
                                act(`del-${b.id}`, `/api/boletos/${b.id}`, 'DELETE', undefined, () => 'Boleto excluído')
                              }
                            }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      )}
                    </div>
                  </Card>
                )
              })}
            </div>
          </section>
        )
      })}

      {importing && data && (
        <BoletoImportDialog
          files={importing} accountId={accountId} defaultEmails={data.defaultEmails}
          onClose={() => setImporting(null)} onSaved={closeAndReload}
        />
      )}
      {editing !== undefined && data && (
        <BoletoFormDialog
          boleto={editing} accountId={accountId} defaultEmails={data.defaultEmails}
          onClose={() => setEditing(undefined)} onSaved={closeAndReload}
        />
      )}
    </div>
  )
}
