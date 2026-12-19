'use client'

import { useState } from 'react'
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { formatBoletoCode, parseBoletoCode } from '@/lib/boletos/code'
import { readMessage, splitEmails, type BoletoItem } from './shared'

interface Props {
  /** null = cadastro manual */
  boleto: BoletoItem | null
  accountId: string
  defaultEmails: string[]
  onClose: () => void
  onSaved: (message: string) => void
}

/** Cadastro pelo código digitado/colado e edição */
export function BoletoFormDialog({ boleto, accountId, defaultEmails, onClose, onSaved }: Props) {
  const [code, setCode] = useState(boleto?.code ? formatBoletoCode(boleto.code) : '')
  const [description, setDescription] = useState(boleto?.description || '')
  const [dueDate, setDueDate] = useState(boleto?.dueDate || '')
  const [amount, setAmount] = useState(boleto?.amount ? String(boleto.amount) : '')
  const [emails, setEmails] = useState(boleto?.emails.join(', ') || '')
  const [applyToAll, setApplyToAll] = useState(false)
  const [file, setFile] = useState<File | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const codeInvalid = code.trim() !== '' && !parseBoletoCode(code)

  const changeCode = (value: string) => {
    setCode(value)
    const parsed = parseBoletoCode(value)
    if (parsed?.dueDate) setDueDate(parsed.dueDate)
    if (parsed?.amount) setAmount(String(parsed.amount))
  }

  const save = async () => {
    setSaving(true)
    setError('')
    try {
      const data = {
        description, dueDate, code: code.trim() || null,
        amount: amount ? Number(amount) : null, emails: splitEmails(emails),
      }
      let res: Response
      if (boleto) {
        res = await fetch(`/api/boletos/${boleto.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...data, applyEmailsToAll: applyToAll }),
        })
      } else {
        const form = new FormData()
        form.append('accountId', accountId)
        form.append('items', JSON.stringify([data]))
        if (file) form.append('file', file)
        res = await fetch('/api/boletos', { method: 'POST', body: form })
      }
      if (!res.ok) { setError(await readMessage(res, 'Erro ao salvar')); return }
      if (!boleto && (await res.json()).duplicates) { setError('Este boleto já está cadastrado nesta conta.'); return }
      onSaved(boleto ? 'Boleto atualizado' : 'Boleto cadastrado')
    } catch {
      setError('Erro de conexão')
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !saving) onClose() }}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{boleto ? 'Editar boleto' : 'Novo boleto'}</DialogTitle>
          <DialogDescription>O vencimento e o valor são preenchidos a partir do código.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="boleto-code">Código do boleto</Label>
            <Textarea
              id="boleto-code" rows={2} inputMode="numeric" placeholder="Cole ou digite os números"
              value={code} onChange={e => changeCode(e.target.value)}
            />
            {codeInvalid && <p className="text-xs text-destructive">Código incompleto ou com número errado.</p>}
          </div>
          <div className="space-y-2">
            <Label htmlFor="boleto-desc">Descrição</Label>
            <Input id="boleto-desc" maxLength={120} value={description} onChange={e => setDescription(e.target.value)} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-2">
              <Label htmlFor="boleto-due">Vencimento</Label>
              <Input id="boleto-due" type="date" value={dueDate} onChange={e => setDueDate(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="boleto-amount">Valor (R$)</Label>
              <Input id="boleto-amount" type="number" step="0.01" min="0" value={amount} onChange={e => setAmount(e.target.value)} />
            </div>
          </div>
          {!boleto && (
            <div className="space-y-2">
              <Label htmlFor="boleto-file">PDF (opcional, vai anexado no e-mail)</Label>
              <Input id="boleto-file" type="file" accept="application/pdf,.pdf" onChange={e => setFile(e.target.files?.[0] || null)} />
            </div>
          )}
          <div className="space-y-2">
            <Label htmlFor="boleto-emails">Enviar avisos para</Label>
            <Input
              id="boleto-emails" placeholder={defaultEmails.join(', ')} value={emails}
              onChange={e => setEmails(e.target.value)} autoCapitalize="none" inputMode="email"
            />
            <p className="text-xs text-muted-foreground">Separe por vírgula. Em branco, usa os e-mails padrão.</p>
            {boleto?.beneficiary && (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-0.5 h-4 w-4" checked={applyToAll} onChange={e => setApplyToAll(e.target.checked)} />
                Usar estes e-mails em todos os boletos em aberto de {boleto.beneficiary}
              </label>
            )}
          </div>
        </div>
        {error && <p className="text-sm text-destructive bg-destructive/10 rounded-md px-3 py-2">{error}</p>}
        <DialogFooter className="gap-2 sm:gap-0">
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancelar</Button>
          <Button onClick={save} disabled={saving || codeInvalid || !description.trim() || !dueDate}>
            {saving ? 'Salvando...' : 'Salvar'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
