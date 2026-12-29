import crypto from 'node:crypto'

export const APP_REDIRECT_URI = 'com.euzerei.app://auth'
export const APP_AUTH_CODE_TTL_SECONDS = 60

export type SessionClient = 'app'

export const appAuthCodeKey = (code: string) =>
  `app-auth-code:${crypto.createHash('sha256').update(code).digest('hex')}`

/** Desafio PKCE S256: 32 bytes em base64url. */
export const isCodeChallenge = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/.test(value)

export function matchesCodeChallenge(verifier: string, challenge: string) {
  const expected = Buffer.from(challenge)
  const received = Buffer.from(
    crypto.createHash('sha256').update(verifier).digest('base64url')
  )
  return (
    expected.length === received.length &&
    crypto.timingSafeEqual(expected, received)
  )
}

export const appRedirectUrl = (params: { code: string } | { error: string }) =>
  `${APP_REDIRECT_URI}?${new URLSearchParams(params).toString()}`

/** `[]` no site, para a chamada continuar igual à de sempre. */
export function sessionClientArgs(request: {
  headers?: Record<string, unknown>
}): [SessionClient] | [] {
  return request.headers?.['x-client'] === 'app' ? ['app'] : []
}
