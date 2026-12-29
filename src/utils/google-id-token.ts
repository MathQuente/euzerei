import { OAuth2Client } from 'google-auth-library'
import { ClientError } from '../errors/client-error'

const client = new OAuth2Client()

/**
 * Token que o login nativo do Google entrega ao app. O destinatário é o
 * cliente web do próprio backend: token emitido para outro app não entra.
 */
export async function verifyGoogleIdToken(idToken: string) {
  try {
    const ticket = await client.verifyIdToken({
      idToken,
      audience: process.env.GOOGLE_CLIENT_ID!
    })
    const payload = ticket.getPayload()!
    return {
      sub: payload.sub,
      email: payload.email ?? '',
      email_verified: payload.email_verified,
      name: payload.name ?? '',
      picture: payload.picture ?? ''
    }
  } catch (error) {
    if (
      error instanceof Error &&
      error.message.startsWith('Failed to retrieve verification certificates')
    ) {
      throw new ClientError('Google indisponível. Tente de novo.', 503)
    }
    throw new ClientError('Não foi possível entrar com o Google.', 401)
  }
}
