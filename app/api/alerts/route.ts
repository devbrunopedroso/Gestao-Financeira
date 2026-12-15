import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { computeAccountAlerts } from '@/lib/alerts'

/**
 * GET /api/alerts?accountId=
 * Alertas do momento (contas vencendo/atrasadas, caixinhas, orçamento).
 * Usado pelo sino e pelo modal que abre ao entrar no app.
 */
export async function GET(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ message: 'Não autorizado' }, { status: 401 })
    }

    const accountId = new URL(request.url).searchParams.get('accountId')
    if (!accountId) {
      return NextResponse.json({ message: 'accountId é obrigatório' }, { status: 400 })
    }

    const membership = await prisma.accountMember.findUnique({
      where: { userId_accountId: { userId: session.user.id, accountId } },
    })
    if (!membership) {
      return NextResponse.json({ message: 'Acesso negado' }, { status: 403 })
    }

    const alerts = await computeAccountAlerts(accountId)
    return NextResponse.json({ alerts })
  } catch (error) {
    console.error('Erro ao calcular alertas:', error)
    return NextResponse.json({ message: 'Erro ao calcular alertas' }, { status: 500 })
  }
}
