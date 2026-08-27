import { NextRequest, NextResponse } from 'next/server'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import {
  type ParsedTransaction,
  type InvoiceInfo,
  sanitizePdfBuffer,
  extractInvoiceInfo,
  parseCSV,
  parseItauPDF,
  parseInterPDF,
  parseGenericPDF,
} from '@/lib/invoice-parsers'

// Polyfill DOMMatrix for pdfjs-dist in serverless environments (Vercel)
if (typeof globalThis.DOMMatrix === 'undefined') {
  (globalThis as any).DOMMatrix = class DOMMatrix {
    a = 1; b = 0; c = 0; d = 1; e = 0; f = 0
    m11 = 1; m12 = 0; m13 = 0; m14 = 0
    m21 = 0; m22 = 1; m23 = 0; m24 = 0
    m31 = 0; m32 = 0; m33 = 1; m34 = 0
    m41 = 0; m42 = 0; m43 = 0; m44 = 1
    is2D = true; isIdentity = true
    inverse() { return new DOMMatrix() }
    multiply() { return new DOMMatrix() }
    translate() { return new DOMMatrix() }
    scale() { return new DOMMatrix() }
    rotate() { return new DOMMatrix() }
    transformPoint(p: any) { return p }
    toFloat32Array() { return new Float32Array(16) }
    toFloat64Array() { return new Float64Array(16) }
  }
}

/**
 * POST /api/invoices/parse
 * Receives a PDF or CSV file and parses credit card transactions
 * Supports: XP (CSV), Itaú (PDF), Inter (PDF)
 */
export async function POST(request: NextRequest) {
  try {
    const session = await getServerSession(authOptions)
    if (!session?.user?.id) {
      return NextResponse.json({ message: 'Não autorizado' }, { status: 401 })
    }

    const formData = await request.formData()
    const file = formData.get('file') as File | null
    if (!file) {
      return NextResponse.json({ message: 'Arquivo é obrigatório' }, { status: 400 })
    }

    const buffer = Buffer.from(await file.arrayBuffer())
    const fileName = file.name.toLowerCase()

    let transactions: ParsedTransaction[] = []
    let bankName = 'desconhecido'
    let invoice: InvoiceInfo = { dueDate: null, month: null, year: null, label: null, totalAmount: null }

    if (fileName.endsWith('.csv') || fileName.endsWith('.txt')) {
      // CSV parsing (XP, Nubank, etc.)
      const text = buffer.toString('utf-8')
      const result = parseCSV(text)
      transactions = result.transactions
      bankName = result.bank
      invoice = extractInvoiceInfo(text)
    } else if (fileName.endsWith('.pdf')) {
      // PDF parsing - dynamic import to avoid module load failures on Vercel
      const { PDFParse } = await import('pdf-parse')

      // Algumas faturas (Inter) vêm com bytes de lixo antes do header %PDF
      const pdfData = sanitizePdfBuffer(buffer)
      if (pdfData.indexOf('%PDF') !== 0) {
        return NextResponse.json(
          { message: 'Arquivo não parece ser um PDF válido. Baixe a fatura novamente e tente de novo.' },
          { status: 400 }
        )
      }

      let text: string
      try {
        const parser = new PDFParse({ data: new Uint8Array(pdfData) })
        const textResult = await parser.getText()
        text = textResult.text
        await parser.destroy()
      } catch (pdfError: any) {
        console.error('Erro ao ler PDF da fatura:', pdfError)
        return NextResponse.json(
          {
            message: pdfError?.name === 'PasswordException'
              ? 'PDF protegido por senha. Remova a senha e envie novamente.'
              : 'Não foi possível ler o PDF da fatura. O arquivo pode estar corrompido ou incompleto.',
          },
          { status: 400 }
        )
      }

      invoice = extractInvoiceInfo(text)

      // Detect bank and parse
      if (text.includes('Banco Itaú') || text.includes('Itaú') || text.includes('ITAU')) {
        transactions = parseItauPDF(text)
        bankName = 'Itaú'
      } else if (text.includes('Banco Inter') || text.includes('banco inter') || text.includes('bancointer') || text.includes('Super App')) {
        transactions = parseInterPDF(text)
        bankName = 'Inter'
      } else {
        // Try generic PDF parsing
        transactions = parseGenericPDF(text)
        bankName = 'genérico'
      }

      if (transactions.length === 0) {
        return NextResponse.json(
          {
            message: `Nenhum lançamento encontrado no PDF (banco detectado: ${bankName}). Se o formato mudou, cole o conteúdo da fatura no campo de texto.`,
            bank: bankName,
            invoice,
            total: 0,
            totalAmount: 0,
            transactions: [],
          },
          { status: 422 }
        )
      }
    } else {
      return NextResponse.json({ message: 'Formato não suportado. Use CSV ou PDF.' }, { status: 400 })
    }

    return NextResponse.json({
      bank: bankName,
      invoice,
      total: transactions.length,
      totalAmount: transactions.reduce((sum, t) => sum + t.amount, 0),
      transactions,
    })
  } catch (error) {
    console.error('Erro ao processar fatura:', error)
    return NextResponse.json(
      { message: 'Erro ao processar fatura' },
      { status: 500 }
    )
  }
}

