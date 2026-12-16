import { createHash, randomBytes } from 'crypto'

/**
 * Chave do aparelho: gf1.<48 hex>. O atalho do iPhone não faz login, então
 * cada aparelho recebe um token próprio. No banco fica só o sha256.
 */
const TOKEN_RE = /^gf1\.([0-9a-f]{48})$/
const PREFIX_RE = /gf1\.([0-9a-f]{8})/

export const MAX_KEYS_PER_USER = 5

export function generateDeviceToken(): { token: string; tokenHash: string; tokenPrefix: string } {
  const token = `gf1.${randomBytes(24).toString('hex')}`
  return { token, tokenHash: hashDeviceToken(token), tokenPrefix: token.slice(4, 12) }
}

export function hashDeviceToken(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

/** Header sem espaços, quebras de linha e aspas, em minúsculas (colar no iPhone suja o texto) */
function compactHeader(header: string | null): string {
  return (header || '').replace(/[\s"'\u200b\u00a0]+/g, '').toLowerCase()
}

/**
 * Extrai o token do header Authorization. Tolerante: "Bearer" opcional,
 * espaços ou quebras de linha no meio. null = ausente ou fora do formato.
 */
export function parseDeviceAuthHeader(header: string | null): string | null {
  const token = compactHeader(header).replace(/^bearer:?/, '')
  return TOKEN_RE.test(token) ? token : null
}

/** 8 hex iniciais de algo que parece chave (mesmo truncada ou com lixo) */
export function tokenPrefixHint(header: string | null): string | null {
  return compactHeader(header).match(PREFIX_RE)?.[1] ?? null
}
