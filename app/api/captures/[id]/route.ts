import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { Prisma } from '@prisma/client'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { canEdit } from '@/lib/permissions'

class Conflict extends Error {}

/**
 * POST /api/captures/[id]
 * Body:
 *  { action: 'post', categoryId?, description?, amount?, date? }  → cria a despesa variável
 *  { action: 'link', expenseId }                                  → liga a uma despesa existente
 *  { action: 'dismiss', reason? }                                 → "não é gasto"
 *  { action: 'reopen' }                                           → volta para "a lançar" (só descartadas)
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
    const body = await request.json().catch(() => ({}))

    const capture = await prisma.purchaseCapture.findUnique({ where: { id } })
    if (!capture) {
      return NextResponse.json({ message: 'Compra não encontrada' }, { status: 404 })
    }

    const membership = await prisma.accountMember.findUnique({
      where: { userId_accountId: { userId: session.user.id, accountId: capture.accountId } },
    })
    if (!membership || !canEdit(membership.role)) {
      return NextResponse.json({ message: 'Sem permissão' }, { status: 403 })
    }

    switch (body.action) {
      case 'post': {
        const amount = body.amount !== undefined ? Number(body.amount) : Number(capture.amount)
        if (!Number.isFinite(amount) || amount <= 0) {
          return NextResponse.json({ message: 'Valor inválido' }, { status: 400 })
        }
        const dateStr = typeof body.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(body.date) ? body.date : capture.occurredOn
        const fallback = capture.storeName || capture.merchantRaw
          || `Compra cartão${capture.cardLast4 ? ` final ${capture.cardLast4}` : ''}`
        let description = (typeof body.description === 'string' && body.description.trim()) || fallback
        if (capture.installmentCount && !/\d+x/.test(description)) description += ` (${capture.installmentCount}x)`

        let categoryId: string | null = null
        if (typeof body.categoryId === 'string' && body.categoryId) {
          const category = await prisma.category.findFirst({
            where: { id: body.categoryId, OR: [{ accountId: null }, { accountId: capture.accountId }] },
          })
          if (!category) return NextResponse.json({ message: 'Categoria inválida' }, { status: 400 })
          categoryId = category.id
        }

        // Reserva atômica: dois toques não criam duas despesas
        const expense = await prisma.$transaction(async tx => {
          const reserved = await tx.purchaseCapture.updateMany({
            where: { id, status: 'PENDING' },
            data: { status: 'POSTED' },
          })
          if (reserved.count === 0) throw new Conflict('Esta compra já foi resolvida')
          const created = await tx.variableExpense.create({
            data: {
              accountId: capture.accountId,
              amount,
              description: description.slice(0, 200),
              date: new Date(`${dateStr}T12:00:00`),
              categoryId,
            },
          })
          await tx.purchaseCapture.update({
            where: { id },
            data: { expenseId: created.id, rawText: null },
          })
          return created
        })
        return NextResponse.json({ ok: true, expenseId: expense.id })
      }

      case 'link': {
        if (typeof body.expenseId !== 'string') {
          return NextResponse.json({ message: 'expenseId é obrigatório' }, { status: 400 })
        }
        const expense = await prisma.variableExpense.findFirst({
          where: { id: body.expenseId, accountId: capture.accountId },
        })
        if (!expense) return NextResponse.json({ message: 'Despesa não encontrada' }, { status: 404 })
        const updated = await prisma.purchaseCapture.updateMany({
          where: { id, status: 'PENDING' },
          data: { status: 'LINKED', expenseId: expense.id, rawText: null },
        })
        if (updated.count === 0) throw new Conflict('Esta compra já foi resolvida')
        return NextResponse.json({ ok: true })
      }

      case 'dismiss': {
        const reason = typeof body.reason === 'string' ? body.reason.slice(0, 120) : null
        const updated = await prisma.purchaseCapture.updateMany({
          where: { id, status: 'PENDING' },
          data: { status: 'DISMISSED', dismissReason: reason, rawText: null },
        })
        if (updated.count === 0) throw new Conflict('Esta compra já foi resolvida')
        return NextResponse.json({ ok: true })
      }

      case 'reopen': {
        const updated = await prisma.purchaseCapture.updateMany({
          where: { id, status: 'DISMISSED' },
          data: { status: 'PENDING', dismissReason: null },
        })
        if (updated.count === 0) throw new Conflict('Só compras descartadas podem voltar')
        return NextResponse.json({ ok: true })
      }

      default:
        return NextResponse.json({ message: 'Ação inválida' }, { status: 400 })
    }
  } catch (error) {
    if (error instanceof Conflict) {
      return NextResponse.json({ message: error.message }, { status: 409 })
    }
    // UNIQUE(expense_id): a despesa já está ligada a outra compra
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ message: 'Essa despesa já está ligada a outra compra' }, { status: 409 })
    }
    console.error('Erro ao resolver captura:', (error as any)?.code || error)
    return NextResponse.json({ message: 'Erro ao resolver compra' }, { status: 500 })
  }
}
