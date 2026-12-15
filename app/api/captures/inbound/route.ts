import { NextRequest, NextResponse } from 'next/server'
import { createHash } from 'crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { canEdit } from '@/lib/permissions'
import { formatCurrency } from '@/lib/helpers'
import { readCapture, appKeyFrom } from '@/lib/captures/reader'
import { parseDeviceAuthHeader, hashDeviceToken } from '@/lib/captures/device-key'
import { NOTIFIED_AT_RE, effectiveNotifiedAt, brazilDay, toSecondIso } from '@/lib/captures/time'
import { isPushConfigured, sendPushToUser } from '@/lib/push'

export const dynamic = 'force-dynamic'

const RATE_LIMIT_PER_MINUTE = 20
const LAST_USED_THROTTLE_MS = 5 * 60 * 1000

const unauthorized = () =>
  NextResponse.json({ message: 'Chave do aparelho inválida' }, { status: 401 })

const badRequest = (message: string) => NextResponse.json({ message }, { status: 400 })

function str(value: unknown, min: number, max: number): string | null {
  if (typeof value !== 'string') return null
  return value.length >= min && value.length <= max ? value : null
}

/**
 * POST /api/captures/inbound
 * Recebe a notificação de compra enviada pelo atalho do iPhone.
 * Authorization: Bearer gf1.<48 hex>   (sem sessão/cookie)
 * Responde 200 com outcome: captured | discarded | duplicate.
 */
export async function POST(request: NextRequest) {
  // ===== 1. Autentica pela chave do aparelho =====
  const token = parseDeviceAuthHeader(request.headers.get('authorization'))
  if (!token) return unauthorized()

  const deviceKey = await prisma.deviceKey.findUnique({
    where: { tokenHash: hashDeviceToken(token) },
    include: { user: { select: { blocked: true } } },
  })
  if (!deviceKey || deviceKey.user.blocked) return unauthorized()

  // Permissão conferida a cada chamada: permissão retirada derruba a chave
  const membership = await prisma.accountMember.findUnique({
    where: { userId_accountId: { userId: deviceKey.userId, accountId: deviceKey.accountId } },
  })
  if (!membership || !canEdit(membership.role)) return unauthorized()

  // ===== 2. Valida o corpo =====
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object') return badRequest('Corpo inválido')

  const app = str(body.app, 1, 80)
  const title = str(body.title ?? '', 0, 200)
  const subtitle = body.subtitle == null ? '' : str(body.subtitle, 0, 200)
  const text = str(body.body, 1, 1000)
  const notifiedAtRaw = str(body.notifiedAt, 1, 40)
  const iosVersion = str(body.iosVersion, 1, 20)
  const shortcutVersion = str(body.shortcutVersion, 1, 20)

  if (app === null) return badRequest('app inválido')
  if (title === null || subtitle === null) return badRequest('title/subtitle inválidos')
  if (text === null) return badRequest('body inválido')
  if (!notifiedAtRaw || !NOTIFIED_AT_RE.test(notifiedAtRaw)) {
    return badRequest('notifiedAt deve ser ISO 8601 com fuso (ex: 2026-11-11T13:23:05-03:00)')
  }
  const notifiedAt = new Date(notifiedAtRaw)
  if (Number.isNaN(notifiedAt.getTime())) return badRequest('notifiedAt inválido')
  if (iosVersion === null || shortcutVersion === null) return badRequest('iosVersion/shortcutVersion inválidos')

  // ===== 3. Limite por chave =====
  const recent = await prisma.purchaseCapture.count({
    where: { deviceKeyId: deviceKey.id, createdAt: { gte: new Date(Date.now() - 60_000) } },
  })
  if (recent >= RATE_LIMIT_PER_MINUTE) {
    return NextResponse.json({ message: 'Muitas requisições' }, { status: 429 })
  }

  // Registra a chegada (no máximo a cada 5 min), mesmo se for descartada
  const now = new Date()
  const touch = !deviceKey.lastUsedAt
    || now.getTime() - deviceKey.lastUsedAt.getTime() > LAST_USED_THROTTLE_MS
    || deviceKey.iosVersion !== iosVersion
    || deviceKey.shortcutVersion !== shortcutVersion

  // ===== 4. Lê o texto: não é compra → nada é gravado =====
  const reading = readCapture({ app, title, subtitle, body: text })
  if (!reading) {
    if (touch) {
      await prisma.deviceKey.update({
        where: { id: deviceKey.id },
        data: { lastUsedAt: now, iosVersion, shortcutVersion },
      }).catch(() => {})
    }
    return NextResponse.json({ outcome: 'discarded' })
  }

  // ===== 5. Grava (dedupe pelo UNIQUE) =====
  const appKey = appKeyFrom(app)
  // O hash usa o horário como veio: o reenvio do mesmo POST tem de bater
  const dedupeHash = createHash('sha256')
    .update(JSON.stringify([appKey, title, subtitle, text, toSecondIso(notifiedAt)]))
    .digest('hex')
  const effective = effectiveNotifiedAt(notifiedAt, now)

  try {
    await prisma.purchaseCapture.create({
      data: {
        userId: deviceKey.userId,
        accountId: deviceKey.accountId,
        deviceKeyId: deviceKey.id,
        appKey,
        appName: app.trim(),
        kind: reading.kind,
        amount: reading.amount,
        installmentCount: reading.installmentCount,
        cardLast4: reading.cardLast4,
        merchantRaw: reading.merchantRaw,
        storeName: reading.storeName,
        notifiedAt: effective,
        occurredOn: brazilDay(effective),
        rawText: [title, subtitle, text].filter(Boolean).join('\n').slice(0, 1500),
        dedupeHash,
        iosVersion,
        shortcutVersion,
      },
    })
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return NextResponse.json({ outcome: 'duplicate' })
    }
    // Só o código do erro: a mensagem do banco pode citar o valor da linha
    console.error('Erro ao gravar captura:', (error as any)?.code || 'unknown')
    return NextResponse.json({ message: 'Erro ao gravar' }, { status: 500 })
  }

  // ===== 6. Depois de gravar: nada aqui derruba o 200 =====
  try {
    await prisma.deviceKey.update({
      where: { id: deviceKey.id },
      data: { lastUsedAt: now, lastCaptureAt: now, iosVersion, shortcutVersion },
    })
  } catch (error) {
    console.error('Erro ao registrar aparelho:', (error as any)?.code || 'unknown')
  }

  if (isPushConfigured()) {
    try {
      const where = reading.storeName ? ` · ${reading.storeName}` : ''
      await sendPushToUser(deviceKey.userId, {
        title: 'Compra a lançar',
        body: `${formatCurrency(reading.amount)}${where}`,
        url: '/expenses?tab=captures',
        tag: 'captures',
      })
    } catch (error) {
      console.error('Erro ao avisar captura:', (error as any)?.statusCode || 'unknown')
    }
  }

  return NextResponse.json({ outcome: 'captured' })
}
