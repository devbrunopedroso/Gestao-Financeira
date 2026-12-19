import { NextRequest, NextResponse } from 'next/server'
import { extractBoletos, readPdfFile } from '@/lib/boletos/pdf'
import { ApiError, handleError, requireUser } from '@/lib/boletos/api'

export const maxDuration = 60

/**
 * POST /api/boletos/parse
 * Lê código, vencimento, valor e beneficiário de cada boleto do PDF (não salva)
 */
export async function POST(request: NextRequest) {
  try {
    await requireUser()
    const file = (await request.formData()).get('file')
    if (!(file instanceof File)) throw new ApiError(400, 'Arquivo é obrigatório')

    const boletos = await extractBoletos(await readPdfFile(file))
    if (boletos.length === 0) {
      throw new ApiError(422, 'Nenhum código de boleto encontrado no PDF. Se for uma imagem escaneada, use "Digitar código".')
    }
    return NextResponse.json({ boletos })
  } catch (error) {
    return handleError(error, 'Erro ao ler o boleto')
  }
}
