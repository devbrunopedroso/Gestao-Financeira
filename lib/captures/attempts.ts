import { prisma } from '@/lib/prisma'

/** Log das chamadas do atalho: ajuda a descobrir por que uma compra não entrou. */

export type AttemptOutcome = 'captured' | 'discarded' | 'duplicate' | 'rejected' | 'rate_limited' | 'error'

export const ATTEMPT_RETENTION_DAYS = 7

const cut = (value: string | null | undefined, max: number) =>
  value ? value.slice(0, max) : null

/** Grava uma tentativa. Nunca lança: o log não pode derrubar a captura. */
export async function logCaptureAttempt(entry: {
  deviceKeyId: string
  userId: string
  outcome: AttemptOutcome
  status: number
  reason?: string | null
  appName?: string | null
  preview?: string | null
  userAgent?: string | null
}) {
  try {
    await prisma.captureAttempt.create({
      data: {
        deviceKeyId: entry.deviceKeyId,
        userId: entry.userId,
        outcome: entry.outcome,
        status: entry.status,
        reason: cut(entry.reason, 300),
        appName: cut(entry.appName, 80),
        preview: cut(entry.preview, 300),
        userAgent: cut(entry.userAgent, 200),
      },
    })
    // Limpeza: só os últimos 7 dias deste aparelho
    await prisma.captureAttempt.deleteMany({
      where: {
        deviceKeyId: entry.deviceKeyId,
        createdAt: { lt: new Date(Date.now() - ATTEMPT_RETENTION_DAYS * 86_400_000) },
      },
    })
  } catch (error) {
    console.error('Erro ao registrar tentativa:', (error as any)?.code || 'unknown')
  }
}

/** Chamadas do aparelho no último minuto (limite de taxa) */
export function countRecentAttempts(deviceKeyId: string) {
  return prisma.captureAttempt.count({
    where: { deviceKeyId, createdAt: { gte: new Date(Date.now() - 60_000) } },
  }).catch(() => 0)
}
