import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { emailsSchema, handleError, requireAccount } from '@/lib/boletos/api'

/** PUT /api/boletos/settings { accountId, emails } - e-mails padrão dos avisos */
export async function PUT(request: NextRequest) {
  try {
    const body = await request.json()
    const { accountId } = await requireAccount(body.accountId, 'edit')
    const emails = await emailsSchema.required().min(1, 'Informe pelo menos um e-mail').validate(body.emails)
    await prisma.boletoSettings.upsert({
      where: { accountId },
      create: { accountId, emails },
      update: { emails },
    })
    return NextResponse.json({ emails })
  } catch (error) {
    return handleError(error, 'Erro ao salvar e-mails')
  }
}
