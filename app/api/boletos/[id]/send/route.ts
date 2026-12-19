import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { isMailConfigured } from '@/lib/mailer'
import { sendBoletoNow } from '@/lib/boletos/reminders'
import { ApiError, handleError, requireBoleto } from '@/lib/boletos/api'

export const maxDuration = 60

/** Teto de envios manuais por conta em 24h: protege a caixa de e-mail remetente */
const MANUAL_DAILY_LIMIT = 50

/** POST /api/boletos/[id]/send - envia o e-mail do boleto agora */
export async function POST(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id, accountId } = await requireBoleto((await params).id, 'edit')
    if (!isMailConfigured()) throw new ApiError(503, 'Envio de e-mail não configurado (SMTP_USER e SMTP_PASS).')

    const sentToday = await prisma.boletoReminder.count({
      where: { stage: null, boleto: { accountId }, sentAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) } },
    })
    if (sentToday >= MANUAL_DAILY_LIMIT) throw new ApiError(429, 'Limite diário de envios manuais atingido.')

    const boleto = await prisma.boleto.findUniqueOrThrow({ where: { id }, include: { file: true } })
    if (boleto.paidAt) throw new ApiError(400, 'Este boleto já está pago.')
    return NextResponse.json({ recipients: await sendBoletoNow(boleto) })
  } catch (error) {
    return handleError(error, 'Erro ao enviar o e-mail. Confira a configuração de SMTP.')
  }
}
