import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

export const dynamic = 'force-dynamic'

/**
 * GET /api/device-keys/attempts?deviceKeyId=&limit=
 * Últimas chamadas do atalho dos aparelhos do usuário (log de 7 dias).
 */
export async function GET(request: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) {
    return NextResponse.json({ message: 'Não autorizado' }, { status: 401 })
  }
  const params = request.nextUrl.searchParams
  const deviceKeyId = params.get('deviceKeyId') || undefined
  const limit = Math.min(Math.max(Number(params.get('limit')) || 30, 1), 100)

  const attempts = await prisma.captureAttempt.findMany({
    where: { userId: session.user.id, ...(deviceKeyId ? { deviceKeyId } : {}) },
    orderBy: { createdAt: 'desc' },
    take: limit,
    select: {
      id: true, deviceKeyId: true, outcome: true, status: true, reason: true,
      appName: true, preview: true, userAgent: true, createdAt: true,
    },
  })
  return NextResponse.json(attempts, { headers: { 'Cache-Control': 'no-store' } })
}
