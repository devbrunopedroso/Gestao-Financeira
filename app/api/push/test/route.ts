import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { isPushConfigured, sendPushToUser } from '@/lib/push'

/** POST /api/push/test: envia uma notificação de teste para os aparelhos do usuário */
export async function POST() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) {
    return NextResponse.json({ message: 'Não autorizado' }, { status: 401 })
  }
  if (!isPushConfigured()) {
    return NextResponse.json({ message: 'Push não configurado no servidor' }, { status: 503 })
  }
  const result = await sendPushToUser(session.user.id, {
    title: 'Notificações ativadas',
    body: 'Você vai receber avisos de contas a vencer por aqui.',
    url: '/',
    tag: 'test',
  })
  return NextResponse.json(result)
}
