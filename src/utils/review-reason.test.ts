import { describe, expect, it } from 'vitest'
import { mainReportReason, reasonReportsWhere } from './review-reason'

describe('mainReportReason', () => {
  it('picks the most reported category', () => {
    expect(
      mainReportReason([
        { reason: 'OFFENSE', count: 1 },
        { reason: 'SPAM', count: 3 }
      ])
    ).toBe('SPAM')
  })

  it.each([
    [['OTHER', 'SPAM', 'SPOILER', 'OFFENSE'], 'OFFENSE'],
    [['OTHER', 'SPAM', 'SPOILER'], 'SPOILER'],
    [['OTHER', 'SPAM'], 'SPAM']
  ] as const)('breaks a tie of %j as %s', (reasons, expected) => {
    expect(
      mainReportReason(reasons.map(reason => ({ reason, count: 2 })))
    ).toBe(expected)
  })

  it('gives nothing without reports', () => {
    expect(mainReportReason([])).toBeUndefined()
  })
})

describe('reasonReportsWhere', () => {
  it('counts only open reports while the review is visible', () => {
    expect(reasonReportsWhere('rv-1', null)).toEqual({
      reviewId: 'rv-1',
      OR: [{ resolution: null }]
    })
  })

  it('also counts the ones closed by the hide that is still in effect', () => {
    const hiddenAt = new Date('2026-12-01')

    expect(reasonReportsWhere('rv-1', hiddenAt)).toEqual({
      reviewId: 'rv-1',
      OR: [
        { resolution: null },
        { resolution: 'HIDDEN', resolvedAt: { gte: hiddenAt } }
      ]
    })
  })
})
