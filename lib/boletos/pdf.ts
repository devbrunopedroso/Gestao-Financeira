import '@/lib/pdf-polyfill'
import { PDFDocument } from 'pdf-lib'
import { sanitizePdfBuffer } from '@/lib/invoice-parsers'
import { findBoletos, type BoletoData } from './code'

/** Limite do corpo de requisição na Vercel é 4,5 MB */
export const MAX_PDF_BYTES = 4 * 1024 * 1024

/** Erro com mensagem que pode ser mostrada ao usuário */
export class PdfError extends Error {}

export async function readPdfFile(file: File): Promise<Buffer> {
  if (file.size > MAX_PDF_BYTES) throw new PdfError('PDF muito grande (máximo 4 MB).')
  const data = sanitizePdfBuffer(Buffer.from(await file.arrayBuffer()))
  if (data.indexOf('%PDF') !== 0) throw new PdfError('O arquivo não é um PDF válido.')
  return data
}

/** Todos os boletos do PDF, com a página (a partir de 1) de cada um */
export async function extractBoletos(data: Buffer): Promise<(BoletoData & { page: number })[]> {
  // Import dinâmico: evita falha de carregamento do módulo na Vercel
  const { PDFParse } = await import('pdf-parse')
  const parser = new PDFParse({ data: new Uint8Array(data) })
  try {
    const { pages } = await parser.getText()
    const all = pages.flatMap(p => findBoletos(p.text).map(b => ({ ...b, page: p.num })))
    return all.filter((b, i) => all.findIndex(o => o.code === b.code) === i)
  } catch (error: any) {
    if (error?.name === 'PasswordException') {
      throw new PdfError('PDF protegido por senha. Remova a senha e envie novamente.')
    }
    console.error('Erro ao ler PDF do boleto:', error)
    throw new PdfError('Não foi possível ler o PDF do boleto.')
  } finally {
    await parser.destroy().catch(() => {})
  }
}

/** Separa as páginas pedidas em PDFs próprios: o e-mail leva só o boleto que vence */
export async function splitPages(data: Buffer, pages: number[]): Promise<Map<number, Buffer>> {
  const result = new Map<number, Buffer>()
  let source: PDFDocument
  try {
    source = await PDFDocument.load(new Uint8Array(data))
  } catch {
    throw new PdfError('Não foi possível separar as páginas do PDF. Ele pode estar protegido.')
  }
  for (const page of Array.from(new Set(pages))) {
    if (page < 1 || page > source.getPageCount()) throw new PdfError('Página inexistente no PDF.')
    const doc = await PDFDocument.create()
    const [copied] = await doc.copyPages(source, [page - 1])
    doc.addPage(copied)
    result.set(page, Buffer.from(await doc.save()))
  }
  return result
}
