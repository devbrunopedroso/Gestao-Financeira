// Roda com: npm test  (node --test, sem dependências; o Node lê o .ts direto)
// Textos no formato das notificações de Itaú, XP e Inter (nomes e finais trocados).
// Ao receber uma notificação real que o leitor não entende, cole aqui como caso novo.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readCapture, normalizeStoreName, appKeyFrom } from '../lib/captures/reader.ts'

const read = (app, title, body, subtitle = '') => readCapture({ app, title, subtitle, body })

// ===== Compras que devem ser capturadas =====

const captured = [
  {
    name: 'XP cartão digital (texto real, 15/12/2026)',
    app: 'XP Investimentos', title: 'Cartão XP',
    body: 'Compra de R$ 23,00 APROVADA em RESPIRO CAFE via cartão digital.',
    want: { amount: 23, storeName: 'Respiro Cafe', installmentCount: null },
  },
  {
    name: 'Inter crédito (texto real do documento)',
    app: 'Inter', title: 'Compra no crédito',
    body: 'Olá, Fulano. Você acaba de comprar R$ 141,16 em POSTO LINHA VERDE LTDA. A compra foi no crédito nacional, com o cartão final 5678.',
    want: { kind: 'CREDIT', amount: 141.16, cardLast4: '5678', storeName: 'Posto Linha Verde', installmentCount: null },
  },
  {
    name: 'Inter débito',
    app: 'Inter', title: 'Compra no débito aprovada',
    body: 'Compra no débito aprovada! R$ 23,50 em MERCADO BOM PRECO, cartão final 9876.',
    want: { kind: 'DEBIT', amount: 23.5, cardLast4: '9876', storeName: 'Mercado Bom Preco' },
  },
  {
    name: 'Inter parcelado',
    app: 'Inter', title: 'Compra no crédito',
    body: 'Olá, Fulano. Você acaba de comprar R$ 1.200,00 em 4x em MAGAZINE LUIZA. A compra foi no crédito, com o cartão final 5678.',
    want: { kind: 'CREDIT', amount: 1200, installmentCount: 4, storeName: 'Magazine Luiza' },
  },
  {
    name: 'Itaú com data e hora antes da loja',
    app: 'Itaú', title: 'Compra aprovada',
    body: 'Compra aprovada no seu cartão final 1234 no valor de R$ 52,90 em 11/11 às 13:23, em PADARIA REAL.',
    want: { kind: 'UNKNOWN', amount: 52.9, cardLast4: '1234', storeName: 'Padaria Real' },
  },
  {
    name: 'Itaú crédito com loja antes da data',
    app: 'Itaú', title: 'Itaú Cartões',
    body: 'Compra de R$ 89,00 aprovada no cartão de crédito final 4455 em DROGASIL 1234 em 12/11/2026 às 19:02.',
    want: { kind: 'CREDIT', amount: 89, cardLast4: '4455', storeName: 'Drogasil 1234' },
  },
  {
    name: 'Itaú com prefixo de subadquirente',
    app: 'Itaú Personnalité', title: 'Compra aprovada',
    body: 'Você fez uma compra de R$ 64,30 em IFD*RESTAURANTE SABOR BR com seu cartão final 1234.',
    want: { amount: 64.3, cardLast4: '1234', storeName: 'Restaurante Sabor' },
  },
  {
    name: 'XP compra aprovada',
    app: 'XP', title: 'Compra aprovada',
    body: 'Sua compra de R$ 89,90 em AMAZON MARKETPLACE foi aprovada no cartão XP final 4321.',
    want: { amount: 89.9, cardLast4: '4321', storeName: 'Amazon Marketplace' },
  },
  {
    name: 'XP parcelado com valor da parcela',
    app: 'XP Investimentos', title: 'Cartão XP',
    body: 'Compra no crédito aprovada em 3x de R$ 433,00 na LOJA DO ZE, cartão final 4321.',
    want: { kind: 'CREDIT', amount: 1299, installmentCount: 3, storeName: 'Loja do Ze' },
  },
  {
    name: 'Limite disponível depois do valor',
    app: 'XP', title: 'Compra aprovada',
    body: 'Limite disponível: R$ 2.300,00. Compra de R$ 30,00 em LOJA X aprovada no cartão final 4321.',
    want: { amount: 30, storeName: 'Loja X' },
  },
  {
    name: 'Loja com palavra de recusa no nome (PIXEL)',
    app: 'Inter', title: 'Compra no crédito',
    body: 'Olá, Fulano. Você acaba de comprar R$ 59,90 em PIXEL GAMES. A compra foi no crédito nacional, com o cartão final 5678.',
    want: { amount: 59.9, storeName: 'Pixel Games' },
  },
  {
    name: 'PagBank (texto real do documento)',
    app: 'PagBank', title: '✅ Compra APROVADA',
    body: 'Compra APROVADA de R$ 17,00 em CONDOR CAMPO COMPRIDO    CURITIBA BR no cartão final 1234 em 11/11 às 13:23. Para mais informações, acesse sua fatura.',
    want: { kind: 'CREDIT', amount: 17, cardLast4: '1234', storeName: 'Condor Campo Comprido Curitiba' },
  },
]

for (const c of captured) {
  test(`captura: ${c.name}`, () => {
    const r = read(c.app, c.title, c.body)
    assert.ok(r, 'deveria ser lida como compra')
    for (const [k, v] of Object.entries(c.want)) {
      assert.deepEqual(r[k], v, `campo ${k}`)
    }
  })
}

// ===== O que não é compra (discarded) =====

const discarded = [
  ['Inter', 'Pix recebido', 'Você recebeu um Pix de R$ 100,00 de FULANO DE TAL.'],
  ['Inter', 'Pix enviado', 'Pix de R$ 50,00 enviado para CICLANO.'],
  ['Itaú', 'Fatura', 'Sua fatura fechou no valor de R$ 1.234,56. Vencimento em 20/11.'],
  ['Itaú', 'Pagamento', 'Pagamento da fatura de R$ 1.234,56 recebido.'],
  ['XP', 'Compra recusada', 'Compra de R$ 89,90 em AMAZON recusada no cartão final 4321.'],
  ['XP', 'Estorno', 'Estorno de compra de R$ 89,90 em AMAZON no cartão final 4321.'],
  ['Inter', 'Compra cancelada', 'Sua compra de R$ 20,00 em LOJA X foi cancelada.'],
  ['Inter', 'Compra internacional', 'Você acaba de comprar US$ 9,99 em NETFLIX.COM no crédito internacional, cartão final 5678.'],
  ['Itaú', 'Verificação', 'Compra de R$ 0,00 aprovada em APPLE.COM/BILL no cartão final 1234.'],
  ['XP Investimentos', 'Novo boleto emitido', 'Confira seu boleto BANCO XP S/A no valor de R$ 7.411,02'],
  ['XP Investimentos', 'Novo boleto emitido', 'Confira seu boleto COONECTA no valor de R$ 116,70'],
  ['XP', 'Resgate', 'Resgate de R$ 500,00 do seu investimento realizado.'],
  ['Itaú', 'Código', 'Seu código de segurança para compra é 123456.'],
  ['WhatsApp', 'Maria', 'Fiz uma compra de R$ 30,00 em LOJA X no cartão final 1234'],
  ['Inter', 'TED', 'TED de R$ 1.000,00 recebida de EMPRESA LTDA.'],
]

for (const [app, title, body] of discarded) {
  test(`descarta: ${app} - ${title}`, () => {
    assert.equal(read(app, title, body), null)
  })
}

test('normaliza nome da loja', () => {
  assert.equal(normalizeStoreName('PAG*JOSE DA SILVA ME'), 'Jose da Silva')
  assert.equal(normalizeStoreName('MP *MERCADOLIVRE'), 'Mercadolivre')
})

test('chave do app', () => {
  assert.equal(appKeyFrom('Itaú Personnalité'), 'itau-personnalite')
  assert.equal(appKeyFrom('XP'), 'xp')
})
