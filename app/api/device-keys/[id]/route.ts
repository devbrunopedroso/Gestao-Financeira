import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'

/** DELETE /api/device-keys/[id]: revoga a chave (o atalho para de funcionar) */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) {
    return NextResponse.json({ message: 'Não autorizado' }, { status: 401 })
  }
  const { id } = await params
  const result = await prisma.deviceKey.deleteMany({ where: { id, userId: session.user.id } })
  if (result.count === 0) {
    return NextResponse.json({ message: 'Aparelho não encontrado' }, { status: 404 })
  }
  return NextResponse.json({ message: 'Aparelho revogado' })
}
