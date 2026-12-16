import { NextRequest, NextResponse } from 'next/server'
import { createHash } from 'crypto'
import { Prisma } from '@prisma/client'
import { prisma } from '@/lib/prisma'
import { canEdit } from '@/lib/permissions'
import { formatCurrency } from '@/lib/helpers'
import { readCapture, appKeyFrom } from '@/lib/captures/reader'
import { parseDeviceAuthHeader, hashDeviceToken, tokenPrefixHint } from '@/lib/captures/device-key'
import { parseNotifiedAt, effectiveNotifiedAt, brazilDay, toSecondIso } from '@/lib/captures/time'
import { parseLabeledText } from '@/lib/captures/labeled'
import { logCaptureAttempt, countRecentAttempts, type AttemptOutcome } from '@/lib/captures/attempts'
import { isPushConfigured, sendPushToUser } from '@/lib/push'

export const dynamic = 'force-dynamic'

const RATE_LIMIT_PER_MINUTE = 30
const LAST_USED_THROTTLE_MS = 5 * 60 * 1000

type KeyRef = { id: string; userId: string }

function str(value: unknown, min: number, max: number): string | null {
  if (typeof value === 'number' || typeof value === 'boolean') value = String(value)
  if (typeof value !== 'string') return null
  return value.length >= min && value.length <= max ? value : null
}

/** Lê o corpo como JSON ou formulário (o Atalhos pode mandar qualquer um dos dois) */
async function readBody(request: NextRequest): Promise<{ body: Record<string, unknown> | null; raw: string }> {
  const type = request.headers.get('content-type') || ''
  if (type.includes('multipart/form-data') || type.includes('application/x-www-form-urlencoded')) {
    try {
      const form = await request.formData()
      const body: Record<string, unknown> = {}
      form.forEach((value, key) => { if (typeof value === 'string') body[key] = value })
      return { body, raw: '' }
    } catch {
      return { body: null, raw: '' }
    }
  }
  const raw = await request.text().catch(() => '')
  try {
    const parsed = JSON.parse(raw)
    return { body: parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null, raw }
  } catch {
    return { body: null, raw }
  }
}

/**
 * Texto de um campo que pode vir como string, número ou objeto (o Atalhos às vezes
 * manda o App como objeto). Corta no tamanho máximo; '' quando não há texto.
 */
function textOf(value: unknown, max: number): string {
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).slice(0, max)
  if (typeof value === 'string') return value.slice(0, max)
  if (Array.isArray(value)) return textOf(value[0], max)
  if (value && typeof value === 'object') {
    const named = firstKey(value as Record<string, unknown>, ['name', 'nome', 'title', 'titulo', 'localizedname', 'displayname', 'bundleidentifier', 'bundleid', 'text', 'texto'])
    return named === undefined ? '' : textOf(named, max)
  }
  return ''
}

/** Campos recebidos e seus tipos (sem os valores), para o log */
function describeFields(body: Record<string, unknown>): string {
  const parts = Object.entries(body).slice(0, 12).map(([k, v]) => {
    const type = v === null ? 'null' : Array.isArray(v) ? 'lista' : typeof v
    const empty = v === '' || (typeof v === 'object' && v !== null && Object.keys(v).length === 0)
    return `${k}:${type}${empty ? '(vazio)' : ''}`
  })
  return parts.join(', ') || 'nenhum'
}

const firstKey = (obj: Record<string, unknown>, names: string[]) => {
  for (const [k, v] of Object.entries(obj)) {
    if (names.includes(k.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()) && v != null && v !== '') return v
  }
  return undefined
}

/**
 * Atalho montado com a notificação inteira num campo só ("input" = Entrada do Atalho):
 * tira dele app/título/corpo. Texto puro vira o corpo.
 */
function applyInputFallback(body: Record<string, unknown>) {
  // Campo vazio conta como ausente: o atalho manda "" quando a variável não resolve
  for (const k of ['app', 'title', 'subtitle', 'body']) {
    if (typeof body[k] === 'string' && !(body[k] as string).trim()) delete body[k]
  }
  const input = firstKey(body, ['input', 'entrada', 'notification', 'notificacao', 'texto', 'text'])
  if (input && typeof input === 'object' && !Array.isArray(input)) {
    const obj = input as Record<string, unknown>
    body.app ??= firstKey(obj, ['app', 'aplicativo', 'appname', 'bundleid'])
    body.title ??= firstKey(obj, ['title', 'titulo'])
    body.subtitle ??= firstKey(obj, ['subtitle', 'subtitulo'])
    body.body ??= firstKey(obj, ['body', 'corpo', 'text', 'texto', 'message', 'mensagem'])
  } else if (typeof input === 'string' && input.trim() && body.body == null) {
    // Texto montado na automação: "App: …", "Título: …", "Subtítulo: …", "Corpo: …"
    const labeled = parseLabeledText(input)
    if (labeled.body) {
      body.app ??= labeled.app
      body.title ??= labeled.title
      body.subtitle ??= labeled.subtitle
      body.body = labeled.body.slice(0, 1000)
    } else if (!/^\s*(app|aplicativo|t[ií]tulo|title|subt[ií]tulo|subtitle|corpo|body)\s*:/im.test(input)) {
      body.body = input.trim().slice(0, 1000)
    }
    // Só rótulos sem valor ("App: \nCorpo:"): as variáveis da automação vieram vazias → body ausente
  }
  // Sem o app ainda dá para ler a compra; só o filtro de apps de mensagem fica de fora
  if (body.app == null && body.body != null) body.app = 'Notificação'
}

/**
 * POST /api/captures/inbound
 * Recebe a notificação de compra enviada pelo atalho do iPhone.
 * Authorization: Bearer gf1.<48 hex>   (sem sessão/cookie)
 * Responde 200 com outcome: captured | discarded | duplicate.
 * Toda chamada atribuível a um aparelho fica no log (capture_attempts, 7 dias).
 */
export async function POST(request: NextRequest) {
  const userAgent = request.headers.get('user-agent')
  let key: KeyRef | null = null
  let appName: string | null = null

  const reply = async (
    outcome: AttemptOutcome,
    status: number,
    payload: Record<string, unknown>,
    extra: { reason?: string; preview?: string | null } = {},
  ) => {
    if (key) {
      await logCaptureAttempt({
        deviceKeyId: key.id, userId: key.userId, outcome, status,
        reason: extra.reason ?? (typeof payload.message === 'string' ? payload.message : null),
        appName, preview: extra.preview ?? null, userAgent,
      })
    }
    return NextResponse.json(payload, { status })
  }

  // ===== 1. Autentica pela chave do aparelho =====
  const authHeader = request.headers.get('authorization')
  const token = parseDeviceAuthHeader(authHeader)
  const deviceKey = token
    ? await prisma.deviceKey.findUnique({
      where: { tokenHash: hashDeviceToken(token) },
      include: { user: { select: { blocked: true } } },
    })
    : null

  if (!deviceKey) {
    // Chave errada mas parecida com uma existente (truncada, com lixo): registra no aparelho dela
    const prefix = tokenPrefixHint(authHeader)
    if (prefix) {
      const matches = await prisma.deviceKey.findMany({
        where: { tokenPrefix: prefix }, select: { id: true, userId: true }, take: 2,
      })
      if (matches.length === 1 && await countRecentAttempts(matches[0].id) < RATE_LIMIT_PER_MINUTE) {
        key = matches[0]
      }
    }
    const reason = !authHeader
      ? 'Sem cabeçalho Authorization'
      : token
        ? 'Chave não encontrada (revogada ou de outro ambiente)'
        : 'Chave fora do formato: confira se foi colada inteira (gf1. + 48 caracteres)'
    return reply('rejected', 401, { message: 'Chave do aparelho inválida' }, { reason })
  }

  key = { id: deviceKey.id, userId: deviceKey.userId }

  // Limite por aparelho (conta todas as chamadas, não só as compras)
  if (await countRecentAttempts(deviceKey.id) >= RATE_LIMIT_PER_MINUTE) {
    // Não registra: o próprio log é o que está sendo limitado
    return NextResponse.json({ message: 'Muitas requisições' }, { status: 429 })
  }

  if (deviceKey.user.blocked) {
    return reply('rejected', 401, { message: 'Chave do aparelho inválida' }, { reason: 'Usuário bloqueado' })
  }

  // Permissão conferida a cada chamada: permissão retirada derruba a chave
  const membership = await prisma.accountMember.findUnique({
    where: { userId_accountId: { userId: deviceKey.userId, accountId: deviceKey.accountId } },
  })
  if (!membership || !canEdit(membership.role)) {
    return reply('rejected', 401, { message: 'Chave do aparelho inválida' }, {
      reason: 'Sem permissão de edição na conta deste aparelho',
    })
  }

  // ===== 2. Valida o corpo =====
  const { body, raw } = await readBody(request)
  if (!body) {
    return reply('rejected', 400, { message: 'Corpo inválido: envie JSON (Corpo da Solicitação → JSON)' }, {
      preview: raw ? raw.slice(0, 300) : null,
    })
  }

  applyInputFallback(body)

  // Só o corpo é obrigatório: app/título vazios ou em outro formato não derrubam a compra
  const app = (textOf(body.app, 80) || 'Notificação').trim()
  appName = app
  const title = textOf(body.title, 200)
  const subtitle = textOf(body.subtitle, 200)
  const text = textOf(body.body, 1000)
  const notifiedAtRaw = str(body.notifiedAt, 1, 60)
  const iosVersion = str(body.iosVersion, 1, 20) ?? '?'
  const shortcutVersion = str(body.shortcutVersion, 1, 20) ?? '?'
  const preview = [title, subtitle, text].filter(Boolean).join(' · ').slice(0, 300) || null

  if (!text) {
    return reply('rejected', 400, { message: 'body inválido', received: describeFields(body) }, {
      reason: `Texto da notificação vazio: confira "Mostrar Pré-visualizações: Sempre" e a propriedade Corpo (recebido: ${describeFields(body)})`,
      preview,
    })
  }

  // Horário ilegível não perde a compra: usa o instante da chegada
  const now = new Date()
  const parsedAt = notifiedAtRaw ? parseNotifiedAt(notifiedAtRaw) : null
  const notifiedAt = parsedAt?.date ?? now
  const timeNote = !notifiedAtRaw
    ? 'notifiedAt ausente: usado o horário de chegada'
    : !parsedAt
      ? `notifiedAt ilegível ("${notifiedAtRaw.slice(0, 40)}"): usado o horário de chegada`
      : parsedAt.assumedTz ? 'notifiedAt sem fuso: assumido -03:00' : null

  // Registra a chegada (no máximo a cada 5 min), mesmo se for descartada
  const touch = !deviceKey.lastUsedAt
    || now.getTime() - deviceKey.lastUsedAt.getTime() > LAST_USED_THROTTLE_MS
    || deviceKey.iosVersion !== iosVersion
    || deviceKey.shortcutVersion !== shortcutVersion
    || !deviceKey.tokenPrefix
  const keyData = {
    lastUsedAt: now, iosVersion, shortcutVersion,
    // Chaves antigas não tinham o prefixo: completa aqui
    ...(!deviceKey.tokenPrefix && token ? { tokenPrefix: token.slice(4, 12) } : {}),
  }

  // ===== 3. Lê o texto: não é compra → nada é gravado =====
  const reading = readCapture({ app, title, subtitle, body: text })
  if (!reading) {
    if (touch) {
      await prisma.deviceKey.update({ where: { id: deviceKey.id }, data: keyData }).catch(() => {})
    }
    return reply('discarded', 200, { outcome: 'discarded' }, {
      reason: 'Não reconhecido como compra no cartão (Pix, boleto, fatura, estorno, texto desconhecido…)',
      preview,
    })
  }

  // ===== 4. Grava (dedupe pelo UNIQUE) =====
  const appKey = appKeyFrom(app)
  // O hash usa o horário como veio: o reenvio do mesmo POST tem de bater
  const dedupeHash = createHash('sha256')
    .update(JSON.stringify([appKey, title, subtitle, text, toSecondIso(notifiedAt)]))
    .digest('hex')
  const effective = effectiveNotifiedAt(notifiedAt, now)
  const summary = `${formatCurrency(reading.amount)}${reading.storeName ? ` · ${reading.storeName}` : ''}`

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
      return reply('duplicate', 200, { outcome: 'duplicate' }, { reason: `Já recebida: ${summary}` })
    }
    // Só o código do erro: a mensagem do banco pode citar o valor da linha
    const code = (error as any)?.code || 'unknown'
    console.error('Erro ao gravar captura:', code)
    return reply('error', 500, { message: 'Erro ao gravar' }, { reason: `Erro ao gravar no banco (${code})` })
  }

  // ===== 5. Depois de gravar: nada aqui derruba o 200 =====
  try {
    await prisma.deviceKey.update({
      where: { id: deviceKey.id },
      data: { ...keyData, lastCaptureAt: now },
    })
  } catch (error) {
    console.error('Erro ao registrar aparelho:', (error as any)?.code || 'unknown')
  }

  if (isPushConfigured()) {
    try {
      await sendPushToUser(deviceKey.userId, {
        title: 'Compra a lançar',
        body: summary,
        url: '/expenses?tab=captures',
        tag: 'captures',
      })
    } catch (error) {
      console.error('Erro ao avisar captura:', (error as any)?.statusCode || 'unknown')
    }
  }

  return reply('captured', 200, { outcome: 'captured' }, {
    reason: timeNote ? `${summary} (${timeNote})` : summary,
  })
}
