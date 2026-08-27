import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { normalizeMonthStartDay } from '@/lib/helpers'

/**
 * PATCH /api/accounts/[id]
 * Atualiza configurações da conta financeira (apenas ADMIN).
 * Body: { name?, monthStartDay? }
 */
export async function PATCH(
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

    const membership = await prisma.accountMember.findUnique({
      where: { userId_accountId: { userId: session.user.id, accountId: id } },
    })

    if (!membership || membership.role !== 'ADMIN') {
      return NextResponse.json(
        { message: 'Apenas administradores podem alterar a conta' },
        { status: 403 }
      )
    }

    const data: { name?: string; monthStartDay?: number } = {}

    if (typeof body.name === 'string' && body.name.trim()) {
      data.name = body.name.trim()
    }

    if (body.monthStartDay !== undefined) {
      const raw = Number(body.monthStartDay)
      if (!Number.isInteger(raw) || raw < 1 || raw > 28) {
        return NextResponse.json(
          { message: 'O dia inicial do mês deve ser um número entre 1 e 28' },
          { status: 400 }
        )
      }
      data.monthStartDay = normalizeMonthStartDay(raw)
    }

    if (Object.keys(data).length === 0) {
      return NextResponse.json({ message: 'Nada para atualizar' }, { status: 400 })
    }

    const account = await prisma.financialAccount.update({ where: { id }, data })

    return NextResponse.json(account)
  } catch (error) {
    console.error('Erro ao atualizar conta:', error)
    return NextResponse.json({ message: 'Erro ao atualizar conta' }, { status: 500 })
  }
}
