import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { FastifyReply, FastifyRequest } from 'fastify'
import { AccountSuspendedError } from '../errors/account-suspended-error'
import { AuthController } from './auth.controller'
import { AuthService } from '../services/auth.service'
import { ClientError } from '../errors/client-error'
import { ReauthRequiredError } from '../errors/reauth-required-error'
import { ProviderLinkError } from '../errors/provider-link-error'
import type { LoginAttemptRecorder } from '../services/login-attempt-recorder'

function fakeReply() {
  const reply = {
    status: vi.fn(() => reply),
    send: vi.fn(() => reply),
    header: vi.fn(() => reply),
    type: vi.fn(() => reply),
    setCookie: vi.fn(() => reply)
  }
  return reply as unknown as FastifyReply & {
    status: ReturnType<typeof vi.fn>
    send: ReturnType<typeof vi.fn>
    header: ReturnType<typeof vi.fn>
    setCookie: ReturnType<typeof vi.fn>
  }
}

function setup(refreshTokens: ReturnType<typeof vi.fn>) {
  const controller = new AuthController({
    refreshTokens
  } as unknown as AuthService)
  const request = {
    cookies: { refreshToken: 'refresh-token' }
  } as unknown as FastifyRequest
  return { controller, request }
}

describe('AuthController.refreshTokenHandler', () => {
  it('answers 503 with status and message, without touching the cookies, when the refresh cannot be checked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const { controller, request } = setup(
      vi.fn().mockRejectedValue(new Error('database down'))
    )
    const reply = fakeReply()

    await controller.refreshTokenHandler(request, reply)

    expect(reply.status).toHaveBeenCalledWith(503)
    expect(reply.header).toHaveBeenCalledWith('Retry-After', '5')
    expect(reply.send).toHaveBeenCalledWith({
      type: 'about:blank',
      title: 'Service Unavailable',
      status: 'unavailable',
      detail: 'Serviço indisponível no momento. Tente novamente em instantes.',
      message: 'Serviço indisponível no momento. Tente novamente em instantes.'
    })
    expect(reply.setCookie).not.toHaveBeenCalled()
  })

  it('rethrows a client error instead of answering 503', async () => {
    const error = new ClientError('Sessão inválida.', 401)
    const { controller, request } = setup(vi.fn().mockRejectedValue(error))

    await expect(
      controller.refreshTokenHandler(request, fakeReply())
    ).rejects.toBe(error)
  })
})

describe('AuthController.changePassword', () => {
  const body = { newPassword: 'uma-senha-nova-forte' }

  it('answers 403 reauth_required when the service asks for a new sign-in', async () => {
    const controller = new AuthController({
      changePassword: vi.fn().mockRejectedValue(new ReauthRequiredError())
    } as unknown as AuthService)
    const request = {
      body,
      user: { userId: 'user-1' }
    } as unknown as FastifyRequest
    const reply = fakeReply()

    await controller.changePassword(request, reply)

    expect(reply.status).toHaveBeenCalledWith(403)
    expect(reply.send).toHaveBeenCalledWith(
      expect.objectContaining({
        status: 'reauth_required',
        message: 'Entre novamente para confirmar esta ação.'
      })
    )
  })

  it('rethrows other errors', async () => {
    const error = new ClientError('A senha atual está incorreta.')
    const controller = new AuthController({
      changePassword: vi.fn().mockRejectedValue(error)
    } as unknown as AuthService)
    const request = {
      body: { ...body, currentPassword: 'x' },
      user: { userId: 'user-1' }
    } as unknown as FastifyRequest

    await expect(controller.changePassword(request, fakeReply())).rejects.toBe(
      error
    )
  })
})

describe('AuthController e-mail change', () => {
  const request = (body: unknown = {}) =>
    ({ body, user: { userId: 'user-1' } }) as unknown as FastifyRequest

  it('answers 403 reauth_required when an account without password needs a new sign-in', async () => {
    const controller = new AuthController({
      requestEmailChange: vi.fn().mockRejectedValue(new ReauthRequiredError())
    } as unknown as AuthService)
    const reply = fakeReply()

    await controller.requestEmailChange(
      request({ newEmail: 'novo@a.com' }),
      reply
    )

    expect(reply.status).toHaveBeenCalledWith(403)
    expect(reply.send).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'reauth_required' })
    )
  })

  it('returns the pending address and rethrows other errors', async () => {
    const ok = new AuthController({
      requestEmailChange: vi
        .fn()
        .mockResolvedValue({ pendingEmail: 'novo@a.com' })
    } as unknown as AuthService)
    const reply = fakeReply()
    await ok.requestEmailChange(
      request({ newEmail: 'Novo@A.com', currentPassword: 'x' }),
      reply
    )
    expect(reply.status).toHaveBeenCalledWith(200)
    expect(reply.send).toHaveBeenCalledWith({ pendingEmail: 'novo@a.com' })

    const error = new ClientError('Este e-mail já está em uso.', 409)
    const failing = new AuthController({
      requestEmailChange: vi.fn().mockRejectedValue(error)
    } as unknown as AuthService)
    await expect(
      failing.requestEmailChange(request({ newEmail: 'a@a.com' }), fakeReply())
    ).rejects.toBe(error)
  })

  it('cancel answers 204 and confirm returns the new address without touching the cookies', async () => {
    const controller = new AuthController({
      cancelEmailChange: vi.fn().mockResolvedValue(undefined),
      confirmEmailChange: vi.fn().mockResolvedValue({ email: 'novo@a.com' })
    } as unknown as AuthService)

    const cancelReply = fakeReply()
    await controller.cancelEmailChange(request(), cancelReply)
    expect(cancelReply.status).toHaveBeenCalledWith(204)

    const confirmReply = fakeReply()
    await controller.confirmEmailChange(request({ token: 'abc' }), confirmReply)
    expect(confirmReply.send).toHaveBeenCalledWith({
      message: 'E-mail alterado.',
      email: 'novo@a.com'
    })
    expect(confirmReply.setCookie).not.toHaveBeenCalled()
  })
})

describe('AuthController provider callbacks', () => {
  const profileFetch = (profile: unknown) =>
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: true, json: async () => profile })
    )
  const oauth2 = {
    getNewAccessTokenUsingRefreshToken: vi
      .fn()
      .mockResolvedValue({ access_token: 'tok' }),
    getAccessTokenFromAuthorizationCodeFlow: vi
      .fn()
      .mockResolvedValue({ access_token: 'tok' })
  }
  const request = (userId: string | null) =>
    ({
      cookies: { accessToken: 'tok' },
      query: { code: 'c', state: 's' },
      server: { googleOAuth2: oauth2, discordOAuth2: oauth2 },
      user: userId ? { userId, tokenType: 'access' } : undefined
    }) as unknown as FastifyRequest

  function reply() {
    const r = { redirect: vi.fn(() => r), setCookie: vi.fn(() => r) }
    return r as unknown as FastifyReply & { redirect: ReturnType<typeof vi.fn> }
  }

  beforeEach(() => {
    vi.stubEnv('FRONTEND_URL', 'http://localhost:5173')
    vi.stubEnv('GOOGLE_OAUTH_CALLBACK_URL', 'http://x/cb')
    vi.spyOn(console, 'error').mockImplementation(() => {})
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  it('links instead of signing in when the state was made by a logged in user', async () => {
    profileFetch({ sub: 'g-1', email: 'a@a.com', email_verified: true })
    const linkProviderToUser = vi.fn().mockResolvedValue(undefined)
    const loginWithGoogle = vi.fn()
    const controller = new AuthController({
      linkProviderToUser,
      loginWithGoogle
    } as unknown as AuthService)
    const r = reply()

    await controller.googleCallback(request('user-1'), r, {
      acceptedTerms: false,
      linkUserId: 'user-1'
    })

    expect(linkProviderToUser).toHaveBeenCalledWith(
      'user-1',
      'google',
      'g-1',
      true
    )
    expect(loginWithGoogle).not.toHaveBeenCalled()
    expect(r.redirect).toHaveBeenCalledWith(
      'http://localhost:5173/configuracoes/seguranca?vinculado=google'
    )
  })

  it('discord: 429 na troca de token volta ao app com error=rate_limited', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response('rate limited', {
          status: 429,
          headers: { 'retry-after': '5' }
        })
      )
    )
    const controller = new AuthController({} as unknown as AuthService)
    const r = reply()
    const req = {
      query: { code: 'c' },
      server: {
        discordOAuth2: {
          getAccessTokenFromAuthorizationCodeFlow: vi
            .fn()
            .mockRejectedValue(new Error('boom'))
        }
      }
    } as unknown as FastifyRequest

    await controller.discordCallback(req, r, { acceptedTerms: false })

    expect(r.redirect).toHaveBeenCalledWith(
      'http://localhost:5173/auth?error=rate_limited'
    )
    vi.unstubAllGlobals()
  })

  it.each(['google', 'discord'] as const)(
    '%s: conta suspensa volta ao app com error=account_suspended, não email_not_verified',
    async provider => {
      profileFetch({ sub: 'p-1', email: 'a@a.com', email_verified: true })
      vi.spyOn(console, 'error').mockImplementation(() => undefined)
      const login = vi.fn().mockRejectedValue(new AccountSuspendedError())
      const controller = new AuthController({
        loginWithGoogle: login,
        loginWithDiscord: login
      } as unknown as AuthService)
      const r = reply()
      const callback =
        provider === 'google'
          ? controller.googleCallback.bind(controller)
          : controller.discordCallback.bind(controller)

      await callback(request(null), r, { acceptedTerms: true })

      expect(r.redirect).toHaveBeenCalledWith(
        'http://localhost:5173/auth?error=account_suspended'
      )
    }
  )

  it('does not link when the browser is signed in as someone else, or not at all', async () => {
    profileFetch({ sub: 'g-1', email: 'a@a.com', email_verified: true })
    const linkProviderToUser = vi.fn()
    const controller = new AuthController({
      linkProviderToUser
    } as unknown as AuthService)

    for (const session of ['other-user', null]) {
      const r = reply()
      await controller.googleCallback(request(session), r, {
        acceptedTerms: false,
        linkUserId: 'user-1'
      })
      expect(r.redirect).toHaveBeenCalledWith(
        'http://localhost:5173/configuracoes/seguranca?vinculo_erro=sessao&provedor=google'
      )
    }
    expect(linkProviderToUser).not.toHaveBeenCalled()
  })

  it('goes back to the settings page with the reason when the identity belongs to another account', async () => {
    profileFetch({ id: 'd-1', email: 'a@a.com', verified: true })
    const controller = new AuthController({
      linkProviderToUser: vi
        .fn()
        .mockRejectedValue(
          new ProviderLinkError('ja_ligado_outra_conta', 'ocupado')
        )
    } as unknown as AuthService)
    const r = reply()

    await controller.discordCallback(request('user-1'), r, {
      acceptedTerms: false,
      linkUserId: 'user-1'
    })

    expect(r.redirect).toHaveBeenCalledWith(
      'http://localhost:5173/configuracoes/seguranca?vinculo_erro=ja_ligado_outra_conta&provedor=discord'
    )
  })

  it('sends a provider failure during a link back to the settings page, not to the login', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({ ok: false, status: 500 })
    )
    const controller = new AuthController({} as unknown as AuthService)
    const r = reply()

    await controller.googleCallback(request('user-1'), r, {
      acceptedTerms: false,
      linkUserId: 'user-1'
    })

    expect(r.redirect).toHaveBeenCalledWith(
      'http://localhost:5173/configuracoes/seguranca?vinculo_erro=falhou&provedor=google'
    )
  })

  it('still signs in as before when the state is not a link', async () => {
    profileFetch({ sub: 'g-1', email: 'a@a.com', email_verified: true })
    const loginWithGoogle = vi.fn().mockResolvedValue({
      accessToken: 'a',
      refreshToken: 'r',
      expiresAt: new Date()
    })
    const controller = new AuthController({
      loginWithGoogle
    } as unknown as AuthService)
    const r = reply()

    await controller.googleCallback(request(null), r, { acceptedTerms: true })

    expect(loginWithGoogle).toHaveBeenCalledWith(
      expect.objectContaining({ sub: 'g-1' }),
      true
    )
  })

  it('does not link when the session is gone by the time the provider answers', async () => {
    profileFetch({ sub: 'g-1', email: 'a@a.com', email_verified: true })
    const linkProviderToUser = vi.fn()
    const controller = new AuthController({
      linkProviderToUser
    } as unknown as AuthService)
    const r = reply()

    await controller.googleCallback(request(null), r, {
      acceptedTerms: false,
      linkUserId: 'user-1'
    })

    expect(linkProviderToUser).not.toHaveBeenCalled()
    expect(r.redirect).toHaveBeenCalledWith(
      'http://localhost:5173/configuracoes/seguranca?vinculo_erro=sessao&provedor=google'
    )
  })
})

describe('AuthController.loginHandler: login_attempts', () => {
  const request = {
    body: { email: 'kenzo@example.com', password: 'uma-senha-qualquer' },
    ip: '9.9.9.9'
  } as unknown as FastifyRequest

  it('tracks the app login through validateUser and rethrows its error', async () => {
    const error = new ClientError('Muitas tentativas', 429)
    const track = vi.fn(async (_s, _e, _i, run: () => Promise<unknown>) =>
      run()
    )
    const controller = new AuthController(
      {
        validateUser: vi.fn().mockRejectedValue(error)
      } as unknown as AuthService,
      { track: track as unknown as LoginAttemptRecorder['track'] }
    )

    await expect(controller.loginHandler(request, fakeReply())).rejects.toBe(
      error
    )

    expect(track).toHaveBeenCalledWith(
      'APP',
      'kenzo@example.com',
      '9.9.9.9',
      expect.any(Function)
    )
  })
})

describe('AuthController: callbacks do app', () => {
  beforeEach(() => {
    vi.stubEnv('FRONTEND_URL', 'http://localhost:5173')
    vi.stubEnv('GOOGLE_OAUTH_CALLBACK_URL', 'http://x/cb')
    vi.spyOn(console, 'error').mockImplementation(() => {})
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({ access_token: 't', sub: 'g-1', id: 'd-1' })
      })
    )
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    vi.restoreAllMocks()
  })

  const state = { acceptedTerms: true, appChallenge: 'challenge' }
  const request = {
    query: { code: 'c' },
    server: {
      googleOAuth2: {
        getNewAccessTokenUsingRefreshToken: vi
          .fn()
          .mockResolvedValue({ access_token: 't' })
      },
      discordOAuth2: {
        getAccessTokenFromAuthorizationCodeFlow: vi
          .fn()
          .mockResolvedValue({ token: { access_token: 't' } })
      }
    }
  } as unknown as FastifyRequest

  function redirectReply() {
    const reply = fakeReply() as ReturnType<typeof fakeReply> & {
      redirect: ReturnType<typeof vi.fn>
    }
    reply.redirect = vi.fn(() => reply) as never
    return reply
  }

  it.each(['google', 'discord'] as const)(
    '%s: volta para o app com um código e sem cookie de sessão',
    async provider => {
      const authorizeForApp = vi.fn().mockResolvedValue('codigo')
      const controller = new AuthController({
        authorizeForApp
      } as unknown as AuthService)
      const reply = redirectReply()

      await controller[`${provider}Callback`](request, reply, state)

      expect(authorizeForApp).toHaveBeenCalledWith(
        provider,
        expect.anything(),
        true,
        'challenge'
      )
      expect(reply.redirect).toHaveBeenCalledWith(
        'com.euzerei.app://auth?code=codigo'
      )
      expect(reply.setCookie).not.toHaveBeenCalled()
    }
  )

  it.each(['google', 'discord'] as const)(
    '%s: erro do login volta para o app',
    async provider => {
      const controller = new AuthController({
        authorizeForApp: vi.fn().mockRejectedValue(new AccountSuspendedError())
      } as unknown as AuthService)
      const reply = redirectReply()

      await controller[`${provider}Callback`](request, reply, state)

      expect(reply.redirect).toHaveBeenCalledWith(
        'com.euzerei.app://auth?error=account_suspended'
      )
    }
  )
})

describe('AuthController.loginHandler: duração da sessão', () => {
  const expiresAt = new Date('2027-03-01T00:00:00Z')

  async function login(headers: Record<string, string>) {
    const generateTokens = vi
      .fn()
      .mockResolvedValue({ accessToken: 'a', refreshToken: 'r', expiresAt })
    const controller = new AuthController(
      {
        validateUser: vi.fn().mockResolvedValue({ user: { id: 'user-1' } }),
        generateTokens
      } as unknown as AuthService,
      { track: ((_s, _e, _i, run) => run()) as LoginAttemptRecorder['track'] }
    )
    const reply = fakeReply()
    await controller.loginHandler(
      {
        body: { email: 'a@a.com', password: 'x' },
        ip: '1.1.1.1',
        headers
      } as unknown as FastifyRequest,
      reply
    )
    const refreshCookie = reply.setCookie.mock.calls.find(
      call => call[0] === 'refreshToken'
    ) as unknown as [string, string, { expires?: Date; maxAge?: number }]
    return { generateTokens, options: refreshCookie[2] }
  }

  it('o app recebe sessão longa e o cookie com o mesmo prazo', async () => {
    const { generateTokens, options } = await login({ 'x-client': 'app' })

    expect(generateTokens).toHaveBeenCalledWith('user-1', 'app')
    expect(options.expires).toBe(expiresAt)
  })

  it('o site continua como antes', async () => {
    const { generateTokens, options } = await login({})

    expect(generateTokens).toHaveBeenCalledWith('user-1')
    expect(options.maxAge).toBe(60 * 60 * 24 * 7)
    expect(options.expires).toBeUndefined()
  })
})
