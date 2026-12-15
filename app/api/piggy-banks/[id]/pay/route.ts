import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { canEdit } from '@/lib/permissions'
import { getMonthRange, piggyBankMonthlyDepositLabel } from '@/lib/helpers'
import { getMonthStartDay } from '@/lib/account-settings'

async function loadContext(id: string, userId: string) {
  const piggyBank = await prisma.piggyBank.findUnique({ where: { id } })
  if (!piggyBank) {
    return { error: NextResponse.json({ message: 'Caixinha não encontrada' }, { status: 404 }) }
  }
  const membership = await prisma.accountMember.findUnique({
    where: { userId_accountId: { userId, accountId: piggyBank.accountId } },
  })
  if (!membership || !canEdit(membership.role)) {
    return { error: NextResponse.json({ message: 'Sem permissão para editar' }, { status: 403 }) }
  }
  return { piggyBank }
}

function parsePeriod(month: unknown, year: unknown) {
  const m = Number(month)
  const y = Number(year)
  if (!Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(y) || y < 2000) return null
  return { month: m, year: y }
}

/**
 * POST /api/piggy-banks/[id]/pay
 * Dá baixa na contribuição mensal da caixinha (aba Despesas):
 * lança um APORTE no histórico da caixinha e soma ao saldo.
 * Body: { month, year, amount? }
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ message: 'Não autorizado' }, { status: 401 })
    }

    const { id } = await params
    const body = await request.json()
    const period = parsePeriod(body.month, body.year)
    if (!period) {
      return NextResponse.json({ message: 'month e year são obrigatórios' }, { status: 400 })
    }

    const ctx = await loadContext(id, session.user.id)
    if (ctx.error) return ctx.error
    const piggyBank = ctx.piggyBank

    const amount = Number(body.amount ?? piggyBank.monthlyContribution)
    if (!amount || amount <= 0) {
      return NextResponse.json({ message: 'Caixinha sem valor mensal definido' }, { status: 400 })
    }

    const { startDate, endDate } = getMonthRange(
      period.year,
      period.month,
      await getMonthStartDay(piggyBank.accountId)
    )

    // Já existe aporte no período? Não duplica.
    const existing = await prisma.piggyBankTransaction.findFirst({
      where: { piggyBankId: id, type: 'DEPOSIT', date: { gte: startDate, lte: endDate } },
    })
    if (existing) {
      return NextResponse.json({ message: 'Já existe aporte neste mês', transaction: existing }, { status: 200 })
    }

    // Data do aporte: hoje se cair no período; senão, o limite mais próximo.
    const now = new Date()
    const date = now < startDate ? startDate : now > endDate ? endDate : now

    const [transaction] = await prisma.$transaction([
      prisma.piggyBankTransaction.create({
        data: {
          piggyBankId: id,
          amount,
          type: 'DEPOSIT',
          description: piggyBankMonthlyDepositLabel(period.month, period.year),
          date,
        },
      }),
      prisma.piggyBank.update({
        where: { id },
        data: { currentAmount: { increment: amount } },
      }),
    ])

    return NextResponse.json({ transaction: { ...transaction, amount: Number(transaction.amount) } }, { status: 201 })
  } catch (error) {
    console.error('Erro ao dar baixa na caixinha:', error)
    return NextResponse.json({ message: 'Erro ao dar baixa na caixinha' }, { status: 500 })
  }
}

/**
 * DELETE /api/piggy-banks/[id]/pay?month=&year=
 * Desfaz a baixa: remove o aporte mensal gerado pela baixa e subtrai do saldo.
 * Aportes lançados manualmente na caixinha não são apagados por aqui.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ message: 'Não autorizado' }, { status: 401 })
    }

    const { id } = await params
    const { searchParams } = new URL(request.url)
    const period = parsePeriod(searchParams.get('month'), searchParams.get('year'))
    if (!period) {
      return NextResponse.json({ message: 'month e year são obrigatórios' }, { status: 400 })
    }

    const ctx = await loadContext(id, session.user.id)
    if (ctx.error) return ctx.error
    const piggyBank = ctx.piggyBank

    const { startDate, endDate } = getMonthRange(
      period.year,
      period.month,
      await getMonthStartDay(piggyBank.accountId)
    )

    const autoDeposits = await prisma.piggyBankTransaction.findMany({
      where: {
        piggyBankId: id,
        type: 'DEPOSIT',
        date: { gte: startDate, lte: endDate },
        description: piggyBankMonthlyDepositLabel(period.month, period.year),
      },
    })

    if (autoDeposits.length === 0) {
      return NextResponse.json(
        { message: 'O aporte deste mês foi lançado manualmente. Remova-o pelo histórico da caixinha.' },
        { status: 409 }
      )
    }

    const total = autoDeposits.reduce((s, t) => s + Number(t.amount), 0)
    const newAmount = Math.max(0, Number(piggyBank.currentAmount) - total)

    await prisma.$transaction([
      prisma.piggyBankTransaction.deleteMany({ where: { id: { in: autoDeposits.map((t) => t.id) } } }),
      prisma.piggyBank.update({ where: { id }, data: { currentAmount: newAmount } }),
    ])

    return NextResponse.json({ message: 'Baixa desfeita' })
  } catch (error) {
    console.error('Erro ao desfazer baixa da caixinha:', error)
    return NextResponse.json({ message: 'Erro ao desfazer baixa' }, { status: 500 })
  }
}
