import { describe, expect, it, vi } from 'vitest'
import { ImportEmailGate } from './import-email-gate'

function gate(required: boolean, user: unknown) {
  const users = { findById: vi.fn().mockResolvedValue(user) }
  const settings = { get: vi.fn().mockResolvedValue(required) }
  return {
    gate: new ImportEmailGate(settings as never, users as never),
    users,
    settings
  }
}

describe('ImportEmailGate', () => {
  it('with the setting off, lets anyone through without reading the user', async () => {
    const { gate: subject, users, settings } = gate(false, null)

    await expect(subject.assert('u1')).resolves.toBeUndefined()
    expect(settings.get).toHaveBeenCalledWith('requireVerifiedEmail')
    expect(users.findById).not.toHaveBeenCalled()
  })

  it('lets a verified e-mail through', async () => {
    const { gate: subject, users } = gate(true, {
      emailVerifiedAt: new Date()
    })

    await expect(subject.assert('u1')).resolves.toBeUndefined()
    expect(users.findById).toHaveBeenCalledWith('u1')
  })

  it.each([
    ['unverified', { emailVerifiedAt: null }],
    ['gone', null]
  ])('answers 403 for a user that is %s', async (_label, user) => {
    const { gate: subject } = gate(true, user)

    await expect(subject.assert('u1')).rejects.toMatchObject({
      statusCode: 403,
      message: 'Confirme seu e-mail para importar jogos.'
    })
  })

  it('lets a database error surface', async () => {
    const subject = new ImportEmailGate({ get: async () => true } as never, {
      findById: vi.fn().mockRejectedValue(new Error('db down'))
    })

    await expect(subject.assert('u1')).rejects.toThrow('db down')
  })
})
