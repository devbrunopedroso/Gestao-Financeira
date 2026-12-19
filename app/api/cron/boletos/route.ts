import { NextRequest, NextResponse } from 'next/server'
import { isMailConfigured } from '@/lib/mailer'
import { sendDueReminders } from '@/lib/boletos/reminders'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/**
 * GET /api/cron/boletos
 * Chamado pelo Vercel Cron (vercel.json) 1x por dia, às 8h de Brasília. Envia
 * por e-mail os boletos não pagos a 10, 5 e 2 dias do vencimento.
 * Protegido por CRON_SECRET, como /api/cron/alerts.
 */
export async function GET(request: NextRequest) {
  const secret = process.env.CRON_SECRET
  if (!secret || request.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ message: 'Não autorizado' }, { status: 401 })
  }
  if (!isMailConfigured()) {
    return NextResponse.json({ message: 'E-mail não configurado (SMTP)' }, { status: 503 })
  }
  const result = await sendDueReminders()
  return NextResponse.json({ ok: result.failed === 0, ...result }, { status: result.failed ? 500 : 200 })
}
