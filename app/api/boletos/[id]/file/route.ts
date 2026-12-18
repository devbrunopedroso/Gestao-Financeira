import { NextRequest, NextResponse } from 'next/server'
import { prisma } from '@/lib/prisma'
import { ApiError, handleError, requireBoleto } from '@/lib/boletos/api'

/** GET /api/boletos/[id]/file - abre o PDF do boleto */
export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const boleto = await requireBoleto((await params).id, 'view')
    const file = await prisma.boletoFile.findUnique({ where: { boletoId: boleto.id } })
    if (!file) throw new ApiError(404, 'Este boleto não tem PDF')
    return new NextResponse(new Uint8Array(file.data), {
      headers: {
        'Content-Type': 'application/pdf',
        'Content-Disposition': `inline; filename="boleto-${boleto.dueDate}.pdf"`,
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
      },
    })
  } catch (error) {
    return handleError(error, 'Erro ao abrir o PDF')
  }
}
