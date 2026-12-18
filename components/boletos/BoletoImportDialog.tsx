'use client'

import { useEffect, useState } from 'react'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatCurrency } from '@/lib/helpers'
import type { BoletoData } from '@/lib/boletos/code'
import { Loader2 } from 'lucide-react'
import { fmtDay, readMessage, splitEmails } from './shared'

interface ParsedFile {
  file: File
  description: string
  error?: string
  boletos: (BoletoData & { page: number; selected: boolean })[]
}

interface Props {
  files: File[]
  accountId: string
  defaultEmails: string[]
  onClose: () => void
  onSaved: (message: string) => void
}

/** Confere os boletos lidos dos PDFs antes de salvar */
export function BoletoImportDialog({ files, accountId, defaultEmails, onClose, onSaved }: Props) {
  const [parsed, setParsed] = useState<ParsedFile[]>([])
  const [reading, setReading] = useState(true)
  const [emails, setEmails] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let cancelled = false
    const read = async () => {
      setReading(true)
      const result: ParsedFile[] = []
      for (const file of files) {
        const entry: ParsedFile = { file, description: file.name.replace(/\.pdf$/i, '').replace(/_/g, ' '), boletos: [] }
        try {
          const form = new FormData()
          form.append('file', file)
          const res = await fetch('/api/boletos/parse', { method: 'POST', body: form })
          if (res.ok) {
            const data = await res.json()
            entry.boletos = data.boletos.map((b: BoletoData & { page: number }) => ({ ...b, selected: true }))
          } else {
            entry.error = await readMessage(res, 'Não foi possível ler o PDF')
          }
        } catch {
          entry.error = 'Erro de conexão'
        }
        if (cancelled) return
        result.push(entry)
      }
      setParsed(result)
      setReading(false)
    }
    read()
    return () => { cancelled = true }
  }, [files])

  const updateFile = (index: number, change: Partial<ParsedFile>) =>
    setParsed(list => list.map((f, i) => (i === index ? { ...f, ...change } : f)))

  const updateBoleto = (index: number, code: string, change: Partial<ParsedFile['boletos'][number]>) =>
    setParsed(list => list.map((f, i) => (i !== index ? f : {
      ...f, boletos: f.boletos.map(b => (b.code === code ? { ...b, ...change } : b)),
    })))

  const selected = parsed.flatMap(f => f.boletos.filter(b => b.selected))
  const incomplete = selected.some(b => !b.dueDate)
    || parsed.some(f => !f.description.trim() && f.boletos.some(b => b.selected))

  const save = async () => {
    setSaving(true)
    setError('')
    let created = 0
    let duplicates = 0
    try {
      // Um arquivo por vez: o corpo da requisição tem limite na Vercel
      for (const { file, description, boletos } of parsed) {
        const items = boletos.filter(b => b.selected).map(({ selected: _selected, ...b }) => ({
          ...b, description, emails: splitEmails(emails),
        }))
        if (items.length === 0) continue
        const form = new FormData()
        form.append('accountId', accountId)
        form.append('items', JSON.stringify(items))
        form.append('file', file)
        const res = await fetch('/api/boletos', { method: 'POST', body: form })
        if (!res.ok) throw new Error(`${file.name}: ${await readMessage(res, 'erro ao salvar')}`)
        const data = await res.json()
        created += data.created
        duplicates += data.duplicates
      }
      onSaved(`${created} boleto${created === 1 ? '' : 's'} cadastrado${created === 1 ? '' : 's'}`
        + (duplicates ? ` · ${duplicates} já existia${duplicates === 1 ? '' : 'm'}` : ''))
    } catch (e: any) {
      setError(e.message || 'Erro de conexão')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !saving) onClose() }}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Conferir boletos</DialogTitle>
          <DialogDescription>Código, vencimento e valor lidos do PDF. Desmarque o que não quiser salvar.</DialogDescription>
        </DialogHeader>

        {reading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> Lendo {files.length > 1 ? `${files.length} arquivos` : 'o arquivo'}...
          </div>
        ) : (
          <div className="space-y-4 min-w-0">
            {parsed.map((f, index) => (
              <div key={`${f.file.name}-${index}`} className="rounded-lg border p-3 space-y-2">
                {f.error ? (
                  <>
                    <p className="text-sm font-medium break-words">{f.file.name}</p>
                    <p className="text-sm text-destructive">{f.error}</p>
                  </>
                ) : (
                  <>
                    <Label htmlFor={`desc-${index}`}>Descrição</Label>
                    <Input
                      id={`desc-${index}`} maxLength={120} value={f.description}
                      onChange={e => updateFile(index, { description: e.target.value })}
                    />
                    {f.boletos[0]?.beneficiary && (
                      <p className="text-xs text-muted-foreground">{f.boletos[0].beneficiary}</p>
                    )}
                    <div className="max-h-52 overflow-y-auto divide-y">
                      {f.boletos.map(b => (
                        <div key={b.code} className="flex items-center gap-3 py-2 text-sm">
                          <input
                            type="checkbox" className="h-4 w-4 shrink-0" checked={b.selected}
                            aria-label={`Salvar boleto da página ${b.page}`}
                            onChange={e => updateBoleto(index, b.code, { selected: e.target.checked })}
                          />
                          {/* Contas de consumo não trazem o vencimento no código */}
                          {b.code.length === 48 || !b.dueDate ? (
                            <Input
                              type="date" className="h-8 w-40" value={b.dueDate || ''} aria-label="Vencimento"
                              onChange={e => updateBoleto(index, b.code, { dueDate: e.target.value || null })}
                            />
                          ) : <span>{fmtDay(b.dueDate)}</span>}
                          <span className="ml-auto font-semibold">{b.amount === null ? 'Sem valor' : formatCurrency(b.amount)}</span>
                        </div>
                      ))}
                    </div>
                  </>
                )}
              </div>
            ))}
            {parsed.some(f => f.boletos.length > 0) && (
              <div className="space-y-2">
                <Label htmlFor="import-emails">Enviar avisos para</Label>
                <Input
                  id="import-emails" placeholder={defaultEmails.join(', ')} value={emails}
                  onChange={e => setEmails(e.target.value)} autoCapitalize="none" inputMode="email"
                />
                <p className="text-xs text-muted-foreground">
                  Separe por vírgula. Vale para todos desta lista; em branco, usa os e-mails padrão.
                </p>
              </div>
            )}
          </div>
        )}

        {error && <p className="text-sm text-destructive bg-destructive/10 rounded-md px-3 py-2">{error}</p>}
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button onClick={save} disabled={reading || saving || selected.length === 0 || incomplete}>
            {saving ? 'Salvando...' : `Salvar ${selected.length || ''}`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
