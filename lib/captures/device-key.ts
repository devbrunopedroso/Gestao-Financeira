import { createHash, randomBytes } from 'crypto'

/**
 * Chave do aparelho: gf1.<48 hex>. O atalho do iPhone não faz login, então
 * cada aparelho recebe um token próprio. No banco fica só o sha256.
 */
const TOKEN_RE = /^gf1\.([0-9a-f]{48})$/
const HEADER_RE = /^Bearer\s+(\S+)$/i

export const MAX_KEYS_PER_USER = 5

export function generateDeviceToken(): { token: string; tokenHash: string } {
  const token = `gf1.${randomBytes(24).toString('hex')}`
  return { token, tokenHash: hashDeviceToken(token) }
}

export function hashDeviceToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/** Extrai o token do header Authorization. null = ausente ou fora do formato. */
export function parseDeviceAuthHeader(header: string | null): string | null {
  const m = header?.match(HEADER_RE)
  if (!m) return null
  return TOKEN_RE.test(m[1]) ? m[1] : null
}
