import { NextRequest, NextResponse } from 'next/server'
import { isMailConfigured } from '@/lib/mailer'
import { sendDueReminders } from '@/lib/boletos/reminders'
import { ApiError, handleError, requireAccount } from '@/lib/boletos/api'

export const maxDuration = 60

/**
 * POST /api/boletos/send-due { accountId }
 * Dispara na hora os avisos pendentes da conta (a mesma regra do cron diário)
 */
export async function POST(request: NextRequest) {
  try {
    const { accountId } = await requireAccount((await request.json()).accountId, 'edit')
    if (!isMailConfigured()) throw new ApiError(503, 'Envio de e-mail não configurado (SMTP_USER e SMTP_PASS).')
    return NextResponse.json(await sendDueReminders(accountId))
  } catch (error) {
    return handleError(error, 'Erro ao disparar avisos')
  }
}
