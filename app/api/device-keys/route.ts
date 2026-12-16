import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { canEdit } from '@/lib/permissions'
import { generateDeviceToken, MAX_KEYS_PER_USER } from '@/lib/captures/device-key'

/** GET /api/device-keys: aparelhos do usuário (sem o token) */
export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) {
    return NextResponse.json({ message: 'Não autorizado' }, { status: 401 })
  }
  const keys = await prisma.deviceKey.findMany({
    where: { userId: session.user.id },
    select: {
      id: true, name: true, createdAt: true, lastUsedAt: true, lastCaptureAt: true,
      iosVersion: true, shortcutVersion: true,
      account: { select: { id: true, name: true } },
    },
    orderBy: { createdAt: 'desc' },
  })
  return NextResponse.json(keys)
}

/**
 * POST /api/device-keys  Body: { accountId, name }
 * Cria a chave. O token aparece UMA vez, nesta resposta.
 */
export async function POST(request: NextRequest) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) {
    return NextResponse.json({ message: 'Não autorizado' }, { status: 401 })
  }
  const userId = session.user.id

  const body = await request.json().catch(() => ({}))
  const accountId = typeof body.accountId === 'string' ? body.accountId : ''
  const name = (typeof body.name === 'string' ? body.name.trim() : '').slice(0, 60) || 'iPhone'

  const membership = await prisma.accountMember.findUnique({
    where: { userId_accountId: { userId, accountId } },
  })
  if (!membership || !canEdit(membership.role)) {
    return NextResponse.json({ message: 'Sem permissão nesta conta' }, { status: 403 })
  }

  const count = await prisma.deviceKey.count({ where: { userId } })
  if (count >= MAX_KEYS_PER_USER) {
    return NextResponse.json(
      { message: `Limite de ${MAX_KEYS_PER_USER} aparelhos. Revogue um para criar outro.` },
      { status: 409 }
    )
  }

  const { token, tokenHash, tokenPrefix } = generateDeviceToken()
  const key = await prisma.deviceKey.create({
    data: { name, tokenHash, tokenPrefix, userId, accountId },
    select: { id: true, name: true, createdAt: true },
  })

  return NextResponse.json({ ...key, token }, { status: 201, headers: { 'Cache-Control': 'no-store' } })
}
