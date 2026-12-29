import { ClientError } from '../errors/client-error'
import { AdminListsRepository } from '../repositories/admin-lists.repository'
import type { AdminReviewsListQuery } from '../schemas/admin-reviews.schema'
import { daysAgo } from '../utils/brasilia-time'
import { withReadLimit } from '../utils/admin-read-limit'
import { statusOf } from './admin-reviews.service'

const READ_ERROR = 'A leitura das listas demorou demais.'

export class AdminListsService {
  constructor(
    private repository: AdminListsRepository = new AdminListsRepository()
  ) {}

  async list(query: AdminReviewsListQuery) {
    const [total, rows] = await withReadLimit(
      () =>
        this.repository.findQueue(
          query.status,
          query.q,
          (query.page - 1) * query.limit,
          query.limit
        ),
      READ_ERROR
    )

    return {
      items: rows.map(row => {
        const status = statusOf(row.hiddenAt, row.openReports)
        return {
          id: row.id,
          title: row.title,
          handle: row.handle,
          gamesAmount: row.gamesAmount,
          status,
          openReports: row.openReports,
          totalReports: row.totalReports,
          mainReason: row.mainReason ? row.mainReason.toLowerCase() : null,
          since: (
            (status === 'open'
              ? row.oldestOpenAt
              : status === 'hidden'
                ? row.hiddenAt
                : row.lastResolvedAt) ?? row.lastActivityAt
          ).toISOString(),
          editedAfterReport: row.editedAfterReport
        }
      }),
      page: query.page,
      pageSize: query.limit,
      total
    }
  }

  async summary(now: Date = new Date()) {
    const { counts, decisionDays } = await withReadLimit(
      () => this.repository.summaryCounts(daysAgo(now, 7), daysAgo(now, 30)),
      READ_ERROR
    )
    const [openReports, openLists, oldest, published, published7d, hidden] =
      counts

    return {
      openReports,
      openLists,
      oldestOpenAt: oldest._min.createdAt?.toISOString() ?? null,
      published,
      published7d,
      hidden,
      decisionDays:
        decisionDays === null ? null : Math.round(decisionDays * 10) / 10
    }
  }

  async detail(id: string) {
    const found = await withReadLimit(
      () => this.repository.findDetail(id),
      READ_ERROR
    )
    if (!found) throw new ClientError('Lista não encontrada.', 404)
    const { list, games, listsTotal, listsReported } = found
    const names = new Map(games.map(game => [game.igdbId, game.name]))

    return {
      id: list.id,
      status: statusOf(
        list.hiddenAt,
        list.reports.filter(report => report.resolvedAt === null).length
      ),
      hiddenAt: list.hiddenAt?.toISOString() ?? null,
      title: list.title,
      description: list.description,
      ranked: list.ranked,
      visibility: list.visibility,
      items: list.items.map((item, index) => ({
        position: index + 1,
        igdbId: item.igdbId,
        name: names.get(item.igdbId) ?? null,
        note: item.note
      })),
      createdAt: list.createdAt.toISOString(),
      updatedAt: list.updatedAt.toISOString(),
      reports: list.reports.map(report => ({
        reason: report.reason.toLowerCase(),
        reporter: report.reporter?.userName ?? null,
        createdAt: report.createdAt.toISOString(),
        editedAfter: list.updatedAt > report.listUpdatedAt,
        resolvedAt: report.resolvedAt?.toISOString() ?? null,
        resolution: report.resolution?.toLowerCase() ?? null
      })),
      author: {
        id: list.user.id,
        handle: list.user.userName,
        admin: list.user.role === 'ADMIN',
        createdAt: list.user.createdAt.toISOString(),
        suspended: list.user.suspendedAt !== null,
        lists: listsTotal,
        listsReported
      }
    }
  }
}
