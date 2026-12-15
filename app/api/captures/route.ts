import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * GET /api/captures?accountId=&status=pending|resolved
 * Compras capturadas. As pendentes vêm pré-preenchidas:
 *  - suggestedCategoryId: a última categoria usada naquela loja
 *  - candidates: despesas de mesmo valor (±1 dia) ainda sem captura ligada
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ message: 'Não autorizado' }, { status: 401 })
    }

    const { searchParams } = new URL(request.url)
    const accountId = searchParams.get('accountId')
    const status = searchParams.get('status') === 'resolved' ? 'resolved' : 'pending'
    if (!accountId) {
      return NextResponse.json({ message: 'accountId é obrigatório' }, { status: 400 })
    }

    const membership = await prisma.accountMember.findUnique({
      where: { userId_accountId: { userId: session.user.id, accountId } },
    })
    if (!membership) {
      return NextResponse.json({ message: 'Acesso negado' }, { status: 403 })
    }

    const captures = await prisma.purchaseCapture.findMany({
      where: {
        accountId,
        status: status === 'pending' ? 'PENDING' : { in: ['POSTED', 'LINKED', 'DISMISSED'] },
      },
      orderBy: { notifiedAt: 'desc' },
      take: status === 'pending' ? 100 : 30,
      include: {
        expense: { select: { id: true, description: true, amount: true, date: true, category: { select: { name: true } } } },
      },
    })

    const result = await Promise.all(captures.map(async c => {
      const base = {
        id: c.id,
        appName: c.appName,
        kind: c.kind,
        amount: Number(c.amount),
        installmentCount: c.installmentCount,
        cardLast4: c.cardLast4,
        storeName: c.storeName,
        merchantRaw: c.merchantRaw,
        notifiedAt: c.notifiedAt,
        occurredOn: c.occurredOn,
        rawText: c.rawText,
        status: c.status,
        dismissReason: c.dismissReason,
        expense: c.expense ? { ...c.expense, amount: Number(c.expense.amount) } : null,
      }
      if (c.status !== 'PENDING') return base

      // Categoria: última usada na mesma loja (por captura resolvida ou descrição)
      let suggestedCategoryId: string | null = null
      if (c.storeName) {
        const prev = await prisma.purchaseCapture.findFirst({
          where: { accountId, storeName: c.storeName, status: { in: ['POSTED', 'LINKED'] }, expense: { categoryId: { not: null } } },
          orderBy: { updatedAt: 'desc' },
          select: { expense: { select: { categoryId: true } } },
        })
        suggestedCategoryId = prev?.expense?.categoryId ?? null
        if (!suggestedCategoryId) {
          const byDesc = await prisma.variableExpense.findFirst({
            where: { accountId, categoryId: { not: null }, description: { equals: c.storeName, mode: 'insensitive' } },
            orderBy: { date: 'desc' },
            select: { categoryId: true },
          })
          suggestedCategoryId = byDesc?.categoryId ?? null
        }
      }

      // Candidatas a "já lançada": mesmo valor, mesmo dia (±1), ainda sem captura
      const day = new Date(`${c.occurredOn}T12:00:00`)
      const candidates = await prisma.variableExpense.findMany({
        where: {
          accountId,
          amount: c.amount,
          date: { gte: new Date(day.getTime() - 1.5 * DAY_MS), lte: new Date(day.getTime() + 1.5 * DAY_MS) },
          capture: { is: null },
        },
        select: { id: true, description: true, amount: true, date: true, category: { select: { name: true } } },
        take: 5,
      })

      return {
        ...base,
        suggestedCategoryId,
        candidates: candidates.map(e => ({ ...e, amount: Number(e.amount) })),
      }
    }))

    return NextResponse.json({ captures: result })
  } catch (error) {
    console.error('Erro ao listar capturas:', error)
    return NextResponse.json({ message: 'Erro ao listar capturas' }, { status: 500 })
  }
}
