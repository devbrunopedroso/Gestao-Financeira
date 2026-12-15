import * as webpush from 'web-push'
import { prisma } from '@/lib/prisma'

/**
 * Envio de Web Push (VAPID). Variáveis:
 *  - NEXT_PUBLIC_VAPID_PUBLIC_KEY / VAPID_PRIVATE_KEY: `npx web-push generate-vapid-keys`
 *  - VAPID_SUBJECT: mailto:voce@exemplo.com
 */
let configured = false

export function isPushConfigured() {
  return !!(process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY)
}

function ensureConfigured() {
  if (configured) return
  if (!isPushConfigured()) throw new Error('Web Push não configurado (VAPID)')
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || 'mailto:admin@example.com',
    process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!,
    process.env.VAPID_PRIVATE_KEY!,
  )
  configured = true
}

export interface PushPayload {
  title: string
  body: string
  url?: string
  tag?: string
}

/** Envia para todos os aparelhos do usuário. Remove inscrições expiradas. */
export async function sendPushToUser(userId: string, payload: PushPayload) {
  ensureConfigured()
  const subs = await prisma.pushSubscription.findMany({ where: { userId } })
  let sent = 0
  await Promise.all(subs.map(async sub => {
    try {
      await webpush.sendNotification(
        { endpoint: sub.endpoint, keys: { p256dh: sub.p256dh, auth: sub.auth } },
        JSON.stringify(payload),
        { TTL: 60 * 60 * 12 },
      )
      sent++
    } catch (error: any) {
      // 404/410: o navegador cancelou a inscrição
      if (error?.statusCode === 404 || error?.statusCode === 410) {
        await prisma.pushSubscription.delete({ where: { id: sub.id } }).catch(() => {})
      } else {
        console.error('Erro ao enviar push:', error?.statusCode, error?.body || error?.message)
      }
    }
  }))
  return { sent, devices: subs.length }
}
