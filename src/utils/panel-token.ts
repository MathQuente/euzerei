import { createHash } from 'node:crypto'

const PANEL_TOKEN_HOURS = 8
export const PANEL_TOKEN_TTL = `${PANEL_TOKEN_HOURS}h`
export const PANEL_TOKEN_TTL_SECONDS = PANEL_TOKEN_HOURS * 60 * 60

export function readBearerToken(header: string | undefined): string | null {
  if (!header) return null
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim())
  return match ? match[1] : null
}

export function passwordFingerprint(passwordHash: string): string {
  return createHash('sha256').update(passwordHash).digest('hex').slice(0, 16)
}
