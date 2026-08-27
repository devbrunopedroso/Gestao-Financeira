'use client'

import { useState, useEffect } from 'react'
import { useSession } from 'next-auth/react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Badge } from '@/components/ui/badge'
import { Skeleton } from '@/components/ui/skeleton'
import { NativeSelect } from '@/components/ui/select-native'
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog'
import { formatCurrency } from '@/lib/helpers'
import { useRouter } from 'next/navigation'
import { Plus, Users, Wallet, UserPlus, LogOut, CalendarCog } from 'lucide-react'

interface Account {
  id: string
  name: string
  creatorId: string
  createdAt: string
  myRole: string
  /** Dia em que o mes financeiro vira (1 = mes de calendario) */
  monthStartDay?: number
  members: Array<{ role: string; user: { id: string; name: string; email: string } }>
}

const MONTH_SHORT = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez']

/** Exemplo do periodo coberto por uma competencia, dado o dia de virada */
function describePeriod(startDay: number, month: number, year: number) {
  if (startDay <= 1) {
    const last = new Date(year, month, 0).getDate()
    return `01/${String(month).padStart(2, '0')} a ${last}/${String(month).padStart(2, '0')}`
  }
  const start = new Date(year, month - 2, startDay)
  const end = new Date(year, month - 1, startDay - 1)
  const fmt = (d: Date) => d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })
  return `${fmt(start)} a ${fmt(end)}`
}

export function AccountsList() {
  const { data: session } = useSession()
  const router = useRouter()
  const [accounts, setAccounts] = useState<Account[]>([])
  const [loading, setLoading] = useState(true)
  const [selectedId, setSelectedId] = useState('')

  useEffect(() => {
    setSelectedId(localStorage.getItem('selectedAccountId') || '')
  }, [])

  // Create account modal
  const [createOpen, setCreateOpen] = useState(false)
  const [newName, setNewName] = useState('')
  const [saving, setSaving] = useState(false)

  // Invite modal
  const [inviteOpen, setInviteOpen] = useState(false)
  const [inviteAccountId, setInviteAccountId] = useState('')
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteRole, setInviteRole] = useState('VIEWER')
  const [inviting, setInviting] = useState(false)

  // Settings modal (dia de virada do mes)
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsAccount, setSettingsAccount] = useState<Account | null>(null)
  const [settingsStartDay, setSettingsStartDay] = useState('1')
  const [settingsSaving, setSettingsSaving] = useState(false)
  const [settingsError, setSettingsError] = useState('')

  // Leave modal
  const [leaveOpen, setLeaveOpen] = useState(false)
  const [leaveAccount, setLeaveAccount] = useState<Account | null>(null)
  const [leaving, setLeaving] = useState(false)

  useEffect(() => { fetchAccounts() }, [])

  const fetchAccounts = async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/accounts')
      if (res.ok) setAccounts(await res.json())
    } catch (error) {
      console.error('Erro:', error)
    } finally {
      setLoading(false)
    }
  }

  const handleCreate = async () => {
    if (!newName || newName.length < 3) return
    setSaving(true)
    try {
      const res = await fetch('/api/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: newName }),
      })
      if (res.ok) {
        setCreateOpen(false)
        setNewName('')
        fetchAccounts()
      }
    } catch (error) {
      console.error('Erro:', error)
    } finally {
      setSaving(false)
    }
  }

  const handleInvite = async () => {
    if (!inviteEmail || !inviteAccountId) return
    setInviting(true)
    try {
      const res = await fetch(`/api/accounts/${inviteAccountId}/invitations`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: inviteEmail, role: inviteRole }),
      })
      if (res.ok) {
        setInviteOpen(false)
        setInviteEmail('')
        alert('Convite enviado com sucesso!')
      }
    } catch (error) {
      console.error('Erro:', error)
    } finally {
      setInviting(false)
    }
  }

  const openInvite = (accountId: string) => {
    setInviteAccountId(accountId)
    setInviteEmail('')
    setInviteRole('VIEWER')
    setInviteOpen(true)
  }

  const openSettings = (account: Account) => {
    setSettingsAccount(account)
    setSettingsStartDay(String(account.monthStartDay ?? 1))
    setSettingsError('')
    setSettingsOpen(true)
  }

  const handleSaveSettings = async () => {
    if (!settingsAccount) return
    const day = Number(settingsStartDay)
    if (!Number.isInteger(day) || day < 1 || day > 28) {
      setSettingsError('Informe um dia entre 1 e 28.')
      return
    }

    setSettingsSaving(true)
    setSettingsError('')
    try {
      const res = await fetch(`/api/accounts/${settingsAccount.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ monthStartDay: day }),
      })
      if (res.ok) {
        setSettingsOpen(false)
        fetchAccounts()
      } else {
        const err = await res.json().catch(() => ({}))
        setSettingsError(err.message || 'Nao foi possivel salvar.')
      }
    } catch {
      setSettingsError('Nao foi possivel salvar.')
    } finally {
      setSettingsSaving(false)
    }
  }

  const openLeave = (account: Account) => {
    setLeaveAccount(account)
    setLeaveOpen(true)
  }

  const handleLeave = async () => {
    if (!leaveAccount) return
    setLeaving(true)
    try {
      const res = await fetch(`/api/accounts/${leaveAccount.id}/leave`, {
        method: 'POST',
      })
      if (res.ok) {
        setLeaveOpen(false)
        setLeaveAccount(null)
        fetchAccounts()
      } else {
        const data = await res.json()
        alert(data.message || 'Erro ao sair da conta')
      }
    } catch (error) {
      console.error('Erro:', error)
    } finally {
      setLeaving(false)
    }
  }

  const roleLabels: Record<string, string> = {
    ADMIN: 'Admin',
    EDITOR: 'Editor',
    VIEWER: 'Leitor',
  }

  return (
    <div className="space-y-4 sm:space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold flex items-center gap-2">
            <Wallet className="h-6 w-6 sm:h-7 sm:w-7 text-primary" />
            Contas Financeiras
          </h1>
          <p className="text-sm text-muted-foreground mt-1">Gerencie suas contas pessoais e compartilhadas</p>
        </div>
        <Button onClick={() => setCreateOpen(true)} className="gap-1">
          <Plus className="h-4 w-4" /> Nova Conta
        </Button>
      </div>

      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map(i => <Skeleton key={i} className="h-[160px]" />)}
        </div>
      ) : accounts.length === 0 ? (
        <Card className="p-8">
          <div className="text-center space-y-4">
            <div className="mx-auto w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center">
              <Wallet className="h-6 w-6 text-primary" />
            </div>
            <h3 className="text-lg font-semibold">Nenhuma conta encontrada</h3>
            <p className="text-sm text-muted-foreground">Crie sua primeira conta financeira para comecar.</p>
            <Button onClick={() => setCreateOpen(true)} className="gap-1">
              <Plus className="h-4 w-4" /> Criar Primeira Conta
            </Button>
          </div>
        </Card>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {accounts.map(account => (
            <Card
              key={account.id}
              className={`hover:shadow-md transition-shadow cursor-pointer ${selectedId === account.id ? 'ring-2 ring-primary' : ''}`}
              onClick={() => {
                localStorage.setItem('selectedAccountId', account.id)
                setSelectedId(account.id)
                router.push('/')
              }}
            >
              <CardHeader className="pb-3">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-lg">{account.name}</CardTitle>
                  <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                    {account.myRole === 'ADMIN' && (
                      <>
                        <Button variant="ghost" size="icon" className="h-8 w-8" title="Configuracoes da conta" onClick={() => openSettings(account)}>
                          <CalendarCog className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" className="h-8 w-8" title="Convidar membro" onClick={() => openInvite(account.id)}>
                          <UserPlus className="h-4 w-4" />
                        </Button>
                      </>
                    )}
                    {account.creatorId !== session?.user?.id && (
                      <Button variant="ghost" size="icon" className="h-8 w-8 text-destructive hover:text-destructive" onClick={() => openLeave(account)}>
                        <LogOut className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </div>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Users className="h-4 w-4" />
                    <span>{account.members.length} membro{account.members.length !== 1 ? 's' : ''}</span>
                  </div>
                  <div className="flex flex-wrap gap-1">
                    {account.members.slice(0, 3).map((member, i) => (
                      <Badge key={i} variant="secondary" className="text-xs">
                        {member.user.name || member.user.email} ({roleLabels[member.role]})
                      </Badge>
                    ))}
                    {account.members.length > 3 && (
                      <Badge variant="outline" className="text-xs">+{account.members.length - 3}</Badge>
                    )}
                  </div>
                  {(account.monthStartDay ?? 1) > 1 && (
                    <Badge variant="outline" className="text-xs gap-1">
                      <CalendarCog className="h-3 w-3" />
                      Mes vira dia {account.monthStartDay}
                    </Badge>
                  )}
                  <p className="text-xs text-muted-foreground">
                    Criada em {new Date(account.createdAt).toLocaleDateString('pt-BR')}
                  </p>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}

      {/* Settings Modal - dia inicial do mes */}
      <Dialog open={settingsOpen} onOpenChange={setSettingsOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Configuracoes de {settingsAccount?.name}</DialogTitle>
            <DialogDescription>
              Defina em que dia o mes financeiro vira, para alinhar os periodos ao
              fechamento do seu cartao.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label htmlFor="monthStartDay">Dia inicial do mes</Label>
              <Input
                id="monthStartDay"
                type="number"
                min={1}
                max={28}
                value={settingsStartDay}
                onChange={(e) => setSettingsStartDay(e.target.value)}
              />
              <p className="text-xs text-muted-foreground">
                Use 1 para o mes de calendario. Valores de 2 a 28 deslocam o periodo.
              </p>
            </div>

            {(() => {
              const day = Number(settingsStartDay)
              if (!Number.isInteger(day) || day < 1 || day > 28) return null
              const ref = new Date()
              const year = ref.getFullYear()
              return (
                <div className="rounded-lg border bg-muted/40 p-3 space-y-1">
                  <p className="text-xs font-medium">Como ficam os periodos:</p>
                  {[ref.getMonth(), ref.getMonth() + 1, ref.getMonth() + 2].map((idx) => {
                    const d = new Date(year, idx, 1)
                    const m = d.getMonth() + 1
                    const y = d.getFullYear()
                    return (
                      <p key={`${m}-${y}`} className="text-xs text-muted-foreground font-mono">
                        {MONTH_SHORT[m - 1]}/{y}: {describePeriod(day, m, y)}
                      </p>
                    )
                  })}
                </div>
              )
            })()}

            {settingsError && <p className="text-sm text-destructive">{settingsError}</p>}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setSettingsOpen(false)}>Cancelar</Button>
            <Button onClick={handleSaveSettings} disabled={settingsSaving}>
              {settingsSaving ? 'Salvando...' : 'Salvar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Create Account Modal */}
      <Dialog open={createOpen} onOpenChange={setCreateOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Nova Conta Financeira</DialogTitle>
            <DialogDescription>Crie uma conta para gerenciar suas financas.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label>Nome da conta</Label>
              <Input placeholder="Ex: Pessoal, Familia..." value={newName} onChange={(e) => setNewName(e.target.value)} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setCreateOpen(false)}>Cancelar</Button>
            <Button onClick={handleCreate} disabled={saving || newName.length < 3}>
              {saving ? 'Criando...' : 'Criar Conta'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Invite Modal */}
      <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Convidar Usuario</DialogTitle>
            <DialogDescription>Convide alguem para colaborar nesta conta.</DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <div className="space-y-2">
              <Label>Email</Label>
              <Input type="email" placeholder="email@exemplo.com" value={inviteEmail} onChange={(e) => setInviteEmail(e.target.value)} />
            </div>
            <div className="space-y-2">
              <Label>Permissao</Label>
              <NativeSelect value={inviteRole} onChange={(e) => setInviteRole(e.target.value)}>
                <option value="VIEWER">Leitor - apenas visualiza</option>
                <option value="EDITOR">Editor - pode editar dados</option>
                <option value="ADMIN">Admin - controle total</option>
              </NativeSelect>
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setInviteOpen(false)}>Cancelar</Button>
            <Button onClick={handleInvite} disabled={inviting || !inviteEmail}>
              {inviting ? 'Enviando...' : 'Enviar Convite'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Leave Account Modal */}
      <Dialog open={leaveOpen} onOpenChange={setLeaveOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Sair da Conta</DialogTitle>
            <DialogDescription>
              Tem certeza que deseja sair da conta <strong>{leaveAccount?.name}</strong>?
              Voce perdera o acesso a todos os dados desta conta.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setLeaveOpen(false)}>Cancelar</Button>
            <Button variant="destructive" onClick={handleLeave} disabled={leaving}>
              {leaving ? 'Saindo...' : 'Sair da Conta'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  )
}
