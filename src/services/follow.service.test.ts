import { describe, expect, it, vi } from 'vitest'

vi.mock('../database/db', () => ({ prisma: {} }))

import { FollowService } from './follow.service'
import type { FollowRepository } from '../repositories/follow.repository'
import type { UserRepository } from '../repositories/users.repository'

function build(overrides: Record<string, unknown> = {}) {
  const follows = {
    isFollowing: vi.fn().mockResolvedValue(false),
    follow: vi.fn().mockResolvedValue({}),
    ...overrides
  }
  const users = { findUserById: vi.fn().mockResolvedValue({ id: 'x' }) }
  const notifications = { newFollower: vi.fn().mockResolvedValue(undefined) }
  const service = new FollowService(
    follows as unknown as FollowRepository,
    users as unknown as UserRepository,
    notifications
  )
  return { service, follows, notifications }
}

describe('FollowService notifications', () => {
  it('notifies the followed person after the follow is saved', async () => {
    const { service, follows, notifications } = build()

    await service.follow('me', 'them')

    expect(notifications.newFollower).toHaveBeenCalledWith('me', 'them')
    expect(follows.follow.mock.invocationCallOrder[0]).toBeLessThan(
      notifications.newFollower.mock.invocationCallOrder[0]
    )
  })

  it.each([
    ['already following', { isFollowing: vi.fn().mockResolvedValue(true) }],
    ['the save fails', { follow: vi.fn().mockRejectedValue(new Error('x')) }]
  ])('says nothing when %s', async (_label, overrides) => {
    const { service, notifications } = build(overrides)

    await expect(service.follow('me', 'them')).rejects.toThrow()
    expect(notifications.newFollower).not.toHaveBeenCalled()
  })
})
