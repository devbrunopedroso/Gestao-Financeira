import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { boletoSchema, handleError, requireBoleto } from '@/lib/boletos/api'

type Context = { params: Promise<{ id: string }> }

/**
 * PUT /api/boletos/[id]
 * { paid } marca/desmarca como pago; os demais campos editam o boleto.
 * applyEmailsToAll repete os e-mails nos boletos em aberto do mesmo beneficiário.
 */
export async function PUT(request: NextRequest, { params }: Context) {
  try {
    const boleto = await requireBoleto((await params).id, 'edit')
    const body = await request.json()

    if (typeof body.paid === 'boolean') {
      await prisma.boleto.update({
        where: { id: boleto.id },
        data: { paidAt: body.paid ? boleto.paidAt || new Date() : null },
      })
      return NextResponse.json({ ok: true })
    }

    const { description, amount, dueDate, code, emails = [] } = await boletoSchema.validate(body)
    await prisma.$transaction([
      prisma.boleto.update({
        where: { id: boleto.id },
        data: { description, amount: amount ?? null, dueDate, code: code ?? null, emails },
      }),
      // Vencimento novo: os avisos de 10, 5 e 2 dias valem de novo
      ...(dueDate !== boleto.dueDate
        ? [prisma.boletoReminder.deleteMany({ where: { boletoId: boleto.id, stage: { not: null } } })]
        : []),
      ...(body.applyEmailsToAll === true && boleto.beneficiary
        ? [prisma.boleto.updateMany({
            where: { accountId: boleto.accountId, beneficiary: boleto.beneficiary, paidAt: null },
            data: { emails },
          })]
        : []),
    ])
    return NextResponse.json({ ok: true })
  } catch (error) {
    return handleError(error, 'Erro ao atualizar boleto')
  }
}

/** DELETE /api/boletos/[id] */
export async function DELETE(_request: NextRequest, { params }: Context) {
  try {
    const boleto = await requireBoleto((await params).id, 'edit')
    await prisma.boleto.delete({ where: { id: boleto.id } })
    return NextResponse.json({ ok: true })
  } catch (error) {
    return handleError(error, 'Erro ao excluir boleto')
  }
}
