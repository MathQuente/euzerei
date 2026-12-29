import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../database/db', () => ({ prisma: {} }))
vi.mock('../database/redis', () => ({ redis: {} }))

import { AdminListActionsService } from './admin-list-actions.service'

const actor = { actorId: 'admin-1', ip: '127.0.0.1' }
const target = {
  id: 'list-1',
  userId: 'owner-1',
  title: 'Melhores',
  handle: 'dona',
  reason: 'SPAM' as const,
  reports: 2
}

const repository = {
  findTarget: vi.fn(),
  hide: vi.fn(),
  restore: vi.fn(),
  dismiss: vi.fn(),
  deleteList: vi.fn()
}
const audit = { create: vi.fn(), markFailed: vi.fn() }
const notifications = {
  listHidden: vi.fn(),
  listRestored: vi.fn(),
  listRemoved: vi.fn()
}
const service = new AdminListActionsService(repository, audit, notifications)
const notice = {
  listId: 'list-1',
  userId: 'owner-1',
  title: 'Melhores',
  reason: 'SPAM'
}

beforeEach(() => {
  vi.resetAllMocks()
  repository.findTarget.mockResolvedValue(target)
  audit.create.mockResolvedValue({ id: 'audit-1' })
})

describe('admin list actions', () => {
  it.each([
    ['hide', 'listHidden'],
    ['restore', 'listRestored']
  ] as const)('%s warns the owner only when it changed', async (action, fn) => {
    repository[action].mockResolvedValueOnce(true).mockResolvedValueOnce(false)

    expect(await service[action]('list-1', actor)).toEqual({ changed: true })
    expect(await service[action]('list-1', actor)).toEqual({ changed: false })
    expect(notifications[fn]).toHaveBeenCalledTimes(1)
    expect(notifications[fn].mock.calls[0][0]).toEqual(notice)
  })

  it('keeps the list and says nothing to the owner', async () => {
    repository.dismiss.mockResolvedValue(true)

    await service.dismiss('list-1', actor)

    for (const spy of Object.values(notifications)) {
      expect(spy).not.toHaveBeenCalled()
    }
  })

  it('removes only with the right handle, auditing first', async () => {
    await expect(
      service.removeList('list-1', 'outra', actor)
    ).rejects.toMatchObject({ statusCode: 409 })
    expect(repository.deleteList).not.toHaveBeenCalled()

    await service.removeList('list-1', 'dona', actor)

    expect(audit.create.mock.invocationCallOrder[0]).toBeLessThan(
      repository.deleteList.mock.invocationCallOrder[0]
    )
    expect(notifications.listRemoved).toHaveBeenCalledWith(notice)
  })

  it('deletes nothing when the audit fails', async () => {
    audit.create.mockRejectedValue(new Error('db'))

    await expect(service.removeList('list-1', 'dona', actor)).rejects.toThrow()
    expect(repository.deleteList).not.toHaveBeenCalled()
  })

  it('answers 404 for a list outside the queue', async () => {
    repository.findTarget.mockResolvedValue(null)

    await expect(service.hide('list-1', actor)).rejects.toMatchObject({
      statusCode: 404
    })
    expect(repository.hide).not.toHaveBeenCalled()
  })
})
