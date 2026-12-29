import { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { AuthController } from '../controllers/auth.controller'
import { AuthRepository } from '../repositories/auth.repository'
import { AuthService, OAuthProvider } from '../services/auth.service'
import { CacheRepository } from '../repositories/cache.repository'
import { EmailService } from '../services/email.service'
import { ZodTypeProvider } from 'fastify-type-provider-zod'
import crypto from 'crypto'
import { z } from 'zod'
import { BASE_COOKIE_OPTIONS, setAuthCookies } from '../utils/auth-cookies'
import { sendProblem } from '../utils/problem'
import { ReauthRequiredError } from '../errors/reauth-required-error'
import {
  OAUTH_STATE_TTL_SECONDS,
  oauthStateKey,
  parseAcceptedTerms,
  readOAuthState,
  saveOAuthState
} from '../utils/oauth-state'
import { buildDiscordAuthUrl, buildGoogleAuthUrl } from '../utils/oauth-urls'
import {
  RegisterBodySchema,
  VerifyEmailBodySchema,
  LoginBodySchema,
  ForgotPasswordBodySchema,
  ResetPasswordBodySchema,
  ResetTokenBodySchema,
  ChangePasswordBodySchema,
  EmailChangeBodySchema,
  ConfirmEmailChangeBodySchema,
  OAuthStartQuerySchema,
  OAuthCallbackQuerySchema,
  AppExchangeBodySchema,
  AppGoogleBodySchema
} from '../schemas/auth.schema'
import {
  appRedirectUrl,
  isCodeChallenge,
  sessionClientArgs
} from '../utils/app-auth'
const OAUTH_STATE_COOKIE = 'oauth_state'

function setOAuthStateCookie(reply: FastifyReply, state: string) {
  reply.setCookie(OAUTH_STATE_COOKIE, state, {
    ...BASE_COOKIE_OPTIONS,
    maxAge: OAUTH_STATE_TTL_SECONDS
  })
}

function matchesOAuthStateCookie(
  request: FastifyRequest,
  reply: FastifyReply,
  state: string
): boolean {
  const cookieState = request.cookies[OAUTH_STATE_COOKIE] ?? ''
  reply.clearCookie(OAUTH_STATE_COOKIE, BASE_COOKIE_OPTIONS)

  const expected = Buffer.from(state)
  const received = Buffer.from(cookieState)
  return (
    expected.length === received.length &&
    crypto.timingSafeEqual(expected, received)
  )
}

export async function authRoutes(app: FastifyInstance) {
  const authRepository = new AuthRepository()
  const cacheRepository = new CacheRepository()
  const emailService = new EmailService()
  const authService = new AuthService(
    authRepository,
    app.jwt,
    cacheRepository,
    emailService
  )
  const authController = new AuthController(authService)

  app.withTypeProvider<ZodTypeProvider>().post(
    '/register',
    {
      schema: { body: RegisterBodySchema },
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '1 minute'
        }
      }
    },
    async (request, reply) => authController.createUser(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().post(
    '/register/confirm',
    {
      schema: { body: VerifyEmailBodySchema },
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '1 minute'
        }
      }
    },
    async (request, reply) => authController.confirmRegistration(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().post(
    '/login',
    {
      schema: { body: LoginBodySchema },
      config: {
        rateLimit: {
          max: 3,
          timeWindow: '1 minute'
        }
      }
    },
    async (request, reply) => authController.loginHandler(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().post(
    '/forgot-password',
    {
      schema: { body: ForgotPasswordBodySchema },
      config: {
        rateLimit: {
          max: 3,
          timeWindow: '1 minute'
        }
      }
    },
    async (request, reply) => authController.forgotPassword(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().post(
    '/reset-password',
    {
      schema: { body: ResetPasswordBodySchema },
      config: {
        rateLimit: {
          max: 5,
          timeWindow: '1 minute'
        }
      }
    },
    async (request, reply) => authController.resetPassword(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().post(
    '/reset-password/validate',
    {
      schema: { body: ResetTokenBodySchema },
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '1 minute'
        }
      }
    },
    async (request, reply) => authController.validateResetToken(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().post(
    '/verify-email',
    {
      schema: { body: VerifyEmailBodySchema },
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '1 minute'
        }
      }
    },
    async (request, reply) => authController.verifyEmail(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().put(
    '/password',
    {
      schema: { body: ChangePasswordBodySchema },
      preValidation: [app.authenticate],
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '15 minutes'
        }
      }
    },
    async (request, reply) => authController.changePassword(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().post(
    '/email-change',
    {
      schema: { body: EmailChangeBodySchema },
      preValidation: [app.authenticate],
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '1 hour'
        }
      }
    },
    async (request, reply) => authController.requestEmailChange(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().post(
    '/email-change/resend',
    {
      preValidation: [app.authenticate],
      config: {
        rateLimit: {
          max: 6,
          timeWindow: '1 hour'
        }
      }
    },
    async (request, reply) => authController.resendEmailChange(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().delete(
    '/email-change',
    {
      preValidation: [app.authenticate],
      config: {
        rateLimit: {
          max: 20,
          timeWindow: '1 hour'
        }
      }
    },
    async (request, reply) => authController.cancelEmailChange(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().post(
    '/email-change/confirm',
    {
      schema: { body: ConfirmEmailChangeBodySchema },
      config: {
        rateLimit: {
          max: 10,
          timeWindow: '1 minute'
        }
      }
    },
    async (request, reply) => authController.confirmEmailChange(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().post(
    '/resend-verification',
    {
      preValidation: [app.authenticate],
      config: {
        rateLimit: {
          max: 3,
          timeWindow: '1 hour'
        }
      }
    },
    async (request, reply) =>
      authController.resendEmailVerification(request, reply)
  )

  /** O state diz se quem começou foi o app; sem state legível, vai ao site. */
  async function oauthFailureUrl(state: unknown, error: string) {
    const stored =
      typeof state === 'string' && state
        ? await readOAuthState(cacheRepository, state).catch(() => null)
        : null
    return stored?.appChallenge
      ? appRedirectUrl({ error })
      : `${process.env.FRONTEND_URL}/auth?error=${error}`
  }

  async function startOAuth(
    request: FastifyRequest,
    reply: FastifyReply,
    buildUrl: (state: string) => string
  ) {
    const query = request.query as {
      acceptedTerms?: unknown
      client?: unknown
      code_challenge?: unknown
    }
    const fromApp = query.client === 'app'
    if (fromApp && !isCodeChallenge(query.code_challenge)) {
      return reply.redirect(appRedirectUrl({ error: 'oauth_failed' }))
    }

    const state = crypto.randomBytes(16).toString('hex')
    await saveOAuthState(
      cacheRepository,
      state,
      parseAcceptedTerms(query.acceptedTerms),
      undefined,
      fromApp ? (query.code_challenge as string) : undefined
    )
    setOAuthStateCookie(reply, state)

    return reply.redirect(buildUrl(state))
  }

  async function redirectDeniedLink(
    provider: OAuthProvider,
    request: FastifyRequest,
    reply: FastifyReply,
    state: string | undefined,
    providerError: string
  ) {
    const linking =
      state && matchesOAuthStateCookie(request, reply, state)
        ? await readOAuthState(cacheRepository, state).catch(() => null)
        : null
    if (!linking?.linkUserId || !state) return null
    await cacheRepository.del(oauthStateKey(state)).catch(() => undefined)
    return reply.redirect(
      `${process.env.FRONTEND_URL}/configuracoes/seguranca?vinculo_erro=${
        providerError === 'access_denied' ? 'negado' : 'falhou'
      }&provedor=${provider}`
    )
  }

  const providerLinkRoute = (provider: OAuthProvider) => {
    const buildUrl =
      provider === 'google' ? buildGoogleAuthUrl : buildDiscordAuthUrl

    app.withTypeProvider<ZodTypeProvider>().post(
      `/${provider}/link`,
      {
        preValidation: [app.authenticate],
        config: { rateLimit: { max: 10, timeWindow: '1 hour' } }
      },
      async (request, reply) => {
        try {
          await authService.assertCanLinkProvider(request.user.userId, provider)
        } catch (error) {
          if (error instanceof ReauthRequiredError) {
            return sendProblem(reply, 403, {
              status: 'reauth_required',
              message: error.message
            })
          }
          throw error
        }

        const state = crypto.randomBytes(16).toString('hex')
        await saveOAuthState(cacheRepository, state, false, request.user.userId)
        setOAuthStateCookie(reply, state)
        return reply.status(200).send({ url: buildUrl(state) })
      }
    )

    app.withTypeProvider<ZodTypeProvider>().delete(
      `/${provider}/link`,
      {
        preValidation: [app.authenticate],
        schema: {
          body: z
            .object({ currentPassword: z.string().max(200).optional() })
            .optional()
        },
        config: { rateLimit: { max: 10, timeWindow: '1 hour' } }
      },
      async (request, reply) => {
        let tokens: Awaited<ReturnType<typeof authService.unlinkProvider>>
        try {
          tokens = await authService.unlinkProvider(
            request.user.userId,
            provider,
            request.body?.currentPassword,
            ...sessionClientArgs(request)
          )
        } catch (error) {
          if (error instanceof ReauthRequiredError) {
            return sendProblem(reply, 403, {
              status: 'reauth_required',
              message: error.message
            })
          }
          throw error
        }
        if (tokens) {
          setAuthCookies(
            reply,
            tokens.accessToken,
            tokens.refreshToken,
            tokens.expiresAt
          )
        }
        return reply.status(204).send()
      }
    )
  }
  providerLinkRoute('google')
  providerLinkRoute('discord')

  app.withTypeProvider<ZodTypeProvider>().post(
    '/app/exchange',
    {
      schema: { body: AppExchangeBodySchema },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } }
    },
    async (request, reply) => authController.exchangeAppCode(request, reply)
  )

  app.withTypeProvider<ZodTypeProvider>().post(
    '/app/google',
    {
      schema: { body: AppGoogleBodySchema },
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } }
    },
    async (request, reply) => authController.googleAppLogin(request, reply)
  )

  app
    .withTypeProvider<ZodTypeProvider>()
    .post('/refresh', async (request, reply) =>
      authController.refreshTokenHandler(request, reply)
    )

  app
    .withTypeProvider<ZodTypeProvider>()
    .post('/logout', async (request, reply) =>
      authController.logoutHandler(request, reply)
    )

  app.get(
    '/google',
    { schema: { querystring: OAuthStartQuerySchema } },
    async (request, reply) => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const oauth2 = (app as any).googleOAuth2

        if (!oauth2) {
          console.error('❌ OAuth2 plugin não encontrado!')
          return sendProblem(reply, 500, {
            message: 'OAuth2 not configured',
            error: 'OAuth2 not configured'
          })
        }

        return await startOAuth(request, reply, buildGoogleAuthUrl)
      } catch (error) {
        console.error('Erro ao iniciar OAuth:', error)
        return sendProblem(reply, 500, {
          message: 'Failed to start OAuth flow',
          error: 'Failed to start OAuth flow'
        })
      }
    }
  )

  app.get(
    '/google/callback',
    {
      schema: { querystring: OAuthCallbackQuerySchema },
      preValidation: [app.tryAuthenticate]
    },
    async (request, reply) => {
      const query = request.query as {
        state?: string
        code?: string
        error?: string
      }
      const stateFromQuery = query.state
      const code = query.code

      if (query.error) {
        console.error('❌ Erro do Google:', query.error)
        const denied = await redirectDeniedLink(
          'google',
          request,
          reply,
          stateFromQuery,
          query.error
        )
        if (denied) return denied
        return reply.redirect(
          await oauthFailureUrl(
            stateFromQuery,
            query.error === 'access_denied' ? 'access_denied' : 'oauth_failed'
          )
        )
      }

      if (!stateFromQuery) {
        console.error('❌ State ausente na query')
        return reply.redirect(
          await oauthFailureUrl(stateFromQuery, 'missing_state')
        )
      }

      if (!matchesOAuthStateCookie(request, reply, stateFromQuery)) {
        console.error('❌ State não pertence a este navegador')
        return reply.redirect(
          await oauthFailureUrl(stateFromQuery, 'invalid_state')
        )
      }

      const cachedState = await readOAuthState(cacheRepository, stateFromQuery)
      if (!cachedState) {
        console.error('❌ State inválido ou expirado')
        return reply.redirect(
          await oauthFailureUrl(stateFromQuery, 'invalid_state')
        )
      }

      if (!code) {
        console.error('❌ Code ausente na query')
        return reply.redirect(
          await oauthFailureUrl(stateFromQuery, 'missing_code')
        )
      }

      await cacheRepository.del(oauthStateKey(stateFromQuery))

      return authController.googleCallback(request, reply, cachedState)
    }
  )

  app.get(
    '/discord',
    { schema: { querystring: OAuthStartQuerySchema } },
    async (request, reply) => {
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const oauth2 = (app as any).discordOAuth2

        if (!oauth2) {
          console.error('❌ OAuth2 plugin não encontrado!')
          return sendProblem(reply, 500, {
            message: 'OAuth2 not configured',
            error: 'OAuth2 not configured'
          })
        }

        return await startOAuth(request, reply, buildDiscordAuthUrl)
      } catch (error) {
        console.error('Erro ao iniciar OAuth:', error)
        return sendProblem(reply, 500, {
          message: 'Failed to start OAuth flow',
          error: 'Failed to start OAuth flow'
        })
      }
    }
  )

  app.get(
    '/discord/callback',
    {
      schema: { querystring: OAuthCallbackQuerySchema },
      preValidation: [app.tryAuthenticate]
    },
    async (request, reply) => {
      const query = request.query as {
        state?: string
        code?: string
        error?: string
      }
      const stateFromQuery = query.state
      const code = query.code

      if (query.error) {
        console.error('❌ Erro do Discord:', query.error)
        const denied = await redirectDeniedLink(
          'discord',
          request,
          reply,
          stateFromQuery,
          query.error
        )
        if (denied) return denied
        return reply.redirect(
          await oauthFailureUrl(
            stateFromQuery,
            query.error === 'access_denied' ? 'access_denied' : 'oauth_failed'
          )
        )
      }

      if (!stateFromQuery) {
        console.error('❌ State inválido')
        return reply.redirect(
          await oauthFailureUrl(stateFromQuery, 'invalid_state')
        )
      }

      if (!matchesOAuthStateCookie(request, reply, stateFromQuery)) {
        console.error('❌ State não pertence a este navegador')
        return reply.redirect(
          await oauthFailureUrl(stateFromQuery, 'invalid_state')
        )
      }

      const cachedState = await readOAuthState(cacheRepository, stateFromQuery)
      if (!cachedState) {
        console.error('❌ State inválido')
        return reply.redirect(
          await oauthFailureUrl(stateFromQuery, 'invalid_state')
        )
      }

      if (!code) {
        console.error('❌ Code ausente')
        return reply.redirect(
          await oauthFailureUrl(stateFromQuery, 'missing_code')
        )
      }

      await cacheRepository.del(oauthStateKey(stateFromQuery))
      return authController.discordCallback(request, reply, cachedState)
    }
  )
}
