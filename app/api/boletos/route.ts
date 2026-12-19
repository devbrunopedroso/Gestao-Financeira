import { NextRequest, NextResponse } from 'next/server'
import * as yup from 'yup'
import { prisma } from '@/lib/prisma'
import { canEdit } from '@/lib/permissions'
import { brazilDay } from '@/lib/captures/time'
import { isMailConfigured } from '@/lib/mailer'
import { getDefaultEmails } from '@/lib/boletos/reminders'
import { readPdfFile, splitPages } from '@/lib/boletos/pdf'
import { ApiError, boletoSchema, handleError, requireAccount } from '@/lib/boletos/api'

export const maxDuration = 60

/**
 * GET /api/boletos?accountId=
 * Boletos da conta por vencimento, com os e-mails padrão e os envios já feitos
 */
export async function GET(request: NextRequest) {
  try {
    const accountId = request.nextUrl.searchParams.get('accountId')
    const membership = await requireAccount(accountId, 'view')

    const [boletos, defaultEmails] = await Promise.all([
      prisma.boleto.findMany({
        where: { accountId: membership.accountId },
        include: {
          reminders: { select: { stage: true, sentAt: true, recipients: true }, orderBy: { sentAt: 'desc' } },
          file: { select: { boletoId: true } },
        },
        orderBy: [{ dueDate: 'asc' }, { description: 'asc' }],
      }),
      getDefaultEmails(membership.accountId),
    ])

    return NextResponse.json({
      boletos: boletos.map(({ file, ...b }) => ({
        ...b, amount: b.amount === null ? null : Number(b.amount), hasFile: !!file,
      })),
      defaultEmails,
      today: brazilDay(new Date()),
      canEdit: canEdit(membership.role),
      mailConfigured: isMailConfigured(),
    })
  } catch (error) {
    return handleError(error, 'Erro ao buscar boletos')
  }
}

const itemsSchema = yup.array()
  .of(boletoSchema.shape({ page: yup.number().integer().min(1).nullable() }))
  .min(1, 'Nenhum boleto para salvar').max(100, 'No máximo 100 boletos por vez').required()

/**
 * POST /api/boletos (multipart)
 * accountId, items (JSON) e file (PDF, opcional). Item com `page` guarda só
 * aquela página do PDF; sem `page`, guarda o arquivo inteiro.
 */
export async function POST(request: NextRequest) {
  try {
    const form = await request.formData()
    const { accountId } = await requireAccount(form.get('accountId') as string | null, 'edit')

    let raw: unknown
    try {
      raw = JSON.parse(String(form.get('items')))
    } catch {
      throw new ApiError(400, 'Dados inválidos')
    }
    const items = await itemsSchema.validate(raw)

    const file = form.get('file')
    const pdf = file instanceof File ? await readPdfFile(file) : null
    const pages = items.flatMap(i => (i.page ? [i.page] : []))
    const split = pdf && pages.length ? await splitPages(pdf, pages) : null

    let created = 0
    let duplicates = 0
    for (const { page, ...item } of items) {
      const data = page ? split?.get(page) : pdf
      try {
        await prisma.boleto.create({
          data: {
            ...item,
            emails: item.emails || [],
            accountId,
            file: data ? { create: { data } } : undefined,
          },
        })
        created++
      } catch (error: any) {
        // Mesmo código na mesma conta: reimportar o carnê não duplica
        if (error?.code !== 'P2002') throw error
        duplicates++
      }
    }
    return NextResponse.json({ created, duplicates }, { status: 201 })
  } catch (error) {
    return handleError(error, 'Erro ao salvar boletos')
  }
}
