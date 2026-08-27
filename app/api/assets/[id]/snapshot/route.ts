import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { prisma } from '@/lib/prisma'
import { canEdit } from '@/lib/permissions'
import { currentAssetValue, recordAssetSnapshot } from '@/lib/asset-history'

async function loadAssetForEdit(assetId: string, userId: string) {
  const asset = await prisma.asset.findUnique({
    where: { id: assetId },
    include: { piggyBank: true },
  })
  if (!asset) return { error: NextResponse.json({ message: 'Patrimônio não encontrado' }, { status: 404 }) }

  const membership = await prisma.accountMember.findUnique({
    where: { userId_accountId: { userId, accountId: asset.accountId } },
  })
  if (!membership || !canEdit(membership.role)) {
    return { error: NextResponse.json({ message: 'Sem permissão para editar' }, { status: 403 }) }
  }

  return { asset }
}

function parseCompetence(source: { month?: unknown; year?: unknown }) {
  const now = new Date()
  const month = Number(source.month ?? now.getMonth() + 1)
  const year = Number(source.year ?? now.getFullYear())

  if (!Number.isInteger(month) || month < 1 || month > 12) return null
  if (!Number.isInteger(year) || year < 1970 || year > 2200) return null

  return { month, year }
}

/**
 * POST /api/assets/[id]/snapshot
 * Registra o valor do patrimônio na competência (lançamento pela aba de patrimônios).
 * Body: { month?, year?, value?, note? } - sem value, usa o valor atual do ativo.
 */
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ message: 'Não autorizado' }, { status: 401 })
    }

    const { id } = await params
    const body = await request.json().catch(() => ({}))

    const { asset, error } = await loadAssetForEdit(id, session.user.id)
    if (error) return error

    const competence = parseCompetence(body)
    if (!competence) {
      return NextResponse.json({ message: 'Competência inválida' }, { status: 400 })
    }

    const value = body.value !== undefined && body.value !== null
      ? Number(body.value)
      : currentAssetValue(asset!)

    if (!Number.isFinite(value) || value < 0) {
      return NextResponse.json({ message: 'Valor inválido' }, { status: 400 })
    }

    const snapshot = await recordAssetSnapshot(
      id, competence.month, competence.year, value, body.note ?? null
    )

    return NextResponse.json({
      ...snapshot,
      value: Number(snapshot.value),
    }, { status: 201 })
  } catch (error) {
    console.error('Erro ao registrar valor do patrimônio:', error)
    return NextResponse.json({ message: 'Erro ao registrar valor do patrimônio' }, { status: 500 })
  }
}

/**
 * DELETE /api/assets/[id]/snapshot?month=&year=
 * Desfaz o lançamento da competência.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ message: 'Não autorizado' }, { status: 401 })
    }

    const { id } = await params
    const { searchParams } = new URL(request.url)

    const { error } = await loadAssetForEdit(id, session.user.id)
    if (error) return error

    const competence = parseCompetence({
      month: searchParams.get('month') ?? undefined,
      year: searchParams.get('year') ?? undefined,
    })
    if (!competence) {
      return NextResponse.json({ message: 'Competência inválida' }, { status: 400 })
    }

    await prisma.assetValueHistory.deleteMany({
      where: { assetId: id, month: competence.month, year: competence.year },
    })

    return NextResponse.json({ message: 'Lançamento removido' })
  } catch (error) {
    console.error('Erro ao remover valor do patrimônio:', error)
    return NextResponse.json({ message: 'Erro ao remover valor do patrimônio' }, { status: 500 })
  }
}
