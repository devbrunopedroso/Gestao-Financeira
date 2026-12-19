import { NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import * as yup from 'yup'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { canEdit } from '@/lib/permissions'
import { PdfError } from './pdf'
import { parseBoletoCode } from './code'

/** Erro que vira resposta HTTP com a mensagem */
export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

export async function requireUser(): Promise<string> {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) throw new ApiError(401, 'Não autorizado')
  return session.user.id
}

/** Exige que o usuário seja membro da conta (e possa editar, se pedido) */
export async function requireAccount(accountId: string | null | undefined, mode: 'view' | 'edit') {
  const userId = await requireUser()
  if (!accountId) throw new ApiError(400, 'accountId é obrigatório')
  const membership = await prisma.accountMember.findUnique({
    where: { userId_accountId: { userId, accountId } },
  })
  if (!membership) throw new ApiError(403, 'Acesso negado')
  if (mode === 'edit' && !canEdit(membership.role)) throw new ApiError(403, 'Sem permissão')
  return membership
}

export async function requireBoleto(id: string, mode: 'view' | 'edit') {
  await requireUser()
  const boleto = await prisma.boleto.findUnique({ where: { id } })
  if (!boleto) throw new ApiError(404, 'Boleto não encontrado')
  await requireAccount(boleto.accountId, mode)
  return boleto
}

export function handleError(error: any, fallback: string) {
  if (error instanceof ApiError) return NextResponse.json({ message: error.message }, { status: error.status })
  if (error instanceof PdfError || error?.name === 'ValidationError') {
    return NextResponse.json({ message: error.message }, { status: 400 })
  }
  if (error?.code === 'P2002') {
    return NextResponse.json({ message: 'Este boleto já está cadastrado nesta conta.' }, { status: 409 })
  }
  console.error(`${fallback}:`, error)
  return NextResponse.json({ message: fallback }, { status: 500 })
}

export const emailsSchema = yup.array()
  .of(yup.string().trim().lowercase().email('E-mail inválido: ${value}').required('E-mail vazio'))
  .max(5, 'No máximo 5 e-mails')
  .transform((list: unknown) => (Array.isArray(list) ? Array.from(new Set(list)) : list))

export const boletoSchema = yup.object({
  description: yup.string().trim().required('Descrição é obrigatória').max(120, 'Descrição muito longa'),
  beneficiary: yup.string().trim().max(120).nullable(),
  amount: yup.number().nullable().moreThan(0, 'Valor deve ser positivo').max(9_999_999_999, 'Valor muito alto'),
  dueDate: yup.string().required('Vencimento é obrigatório')
    .test('day', 'Vencimento inválido', v => {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(v || '')) return false
      const date = new Date(`${v}T00:00:00Z`)
      return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(v!)
    }),
  code: yup.string().nullable()
    .transform(v => (v ? parseBoletoCode(v)?.code ?? v : null))
    .test('code', 'Código do boleto inválido. Confira os números.', v => !v || parseBoletoCode(v) !== null),
  emails: emailsSchema,
})
