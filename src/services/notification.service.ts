import {
  NotificationRepository,
  type NotificationInput
} from '../repositories/notification.repository'
import type { ImportStore } from '../utils/import-jobs'
import type { ReviewReportReason } from '../database/prisma-client'
import { WISHLIST_STATUS_ID } from '../utils/library-status'

export const NOTIFICATIONS_PER_PAGE = 20
const PLATFORM_OF_STORE = {
  steam: 'STEAM',
  psn: 'PLAYSTATION',
  xbox: 'XBOX'
} as const
export const NOTIFICATION_RETENTION_MS = 90 * 24 * 60 * 60 * 1000

export interface ImportOutcome {
  userId: string
  store: ImportStore
  finishedAt: Date
}

export interface FinishedImport extends ImportOutcome {
  /** Quando a importação entrou na fila: cobre todas as tentativas. */
  since: Date
  warning: boolean
}

export interface ReviewNotice {
  reviewId: string
  userId: string
  igdbId: number
  name: string
  slug: string | null
  coverUrl: string | null
  reason?: ReviewReportReason
}

export interface ListNotice {
  listId: string
  userId: string
  title: string
  reason?: ReviewReportReason
}

export type MarkReadInput = { ids: string[] } | { before: string }

export class NotificationService {
  constructor(
    private repository = new NotificationRepository(),
    private now: () => Date = () => new Date()
  ) {}

  /**
   * A importação chama de "atualizado" todo jogo que já existia, mudando ou
   * não. Por isso a contagem vem do histórico, que só registra mudança de
   * verdade. As três lojas podem importar ao mesmo tempo, então só valem os
   * jogos com mudança na plataforma desta loja, mais os desejos novos da Steam.
   * Sem mudança e sem erro de conta, não há o que avisar.
   */
  async importFinished(input: FinishedImport) {
    await this.safely('import finished', async () => {
      const changes = await this.repository.libraryChanges(
        input.userId,
        input.since
      )
      const platform = PLATFORM_OF_STORE[input.store]
      const touched = new Set<number>()
      const created = new Set<number>()
      for (const { igdbId, entity, kind, data } of changes) {
        const row = data as { platform?: unknown; status?: unknown }
        if (entity === 'PLATFORM' && row.platform === platform) {
          touched.add(igdbId)
        }
        if (entity === 'GAME' && kind === 'ADDED') {
          created.add(igdbId)
          if (input.store === 'steam' && row.status === WISHLIST_STATUS_ID) {
            touched.add(igdbId)
          }
        }
      }
      const added = new Set([...touched].filter(id => created.has(id)))
      const updated = new Set([...touched].filter(id => !created.has(id)))
      if (added.size === 0 && updated.size === 0 && !input.warning) return

      await this.repository.create({
        userId: input.userId,
        type: 'IMPORT_FINISHED',
        dedupeKey: importKey(input),
        data: {
          store: input.store,
          added: added.size,
          updated: updated.size,
          warning: input.warning
        }
      })
    })
  }

  async importFailed(input: ImportOutcome) {
    await this.create('import failed', {
      userId: input.userId,
      type: 'IMPORT_FAILED',
      dedupeKey: importKey(input),
      data: { store: input.store }
    })
  }

  async newFollower(followerId: string, targetId: string) {
    await this.create('new follower', {
      userId: targetId,
      type: 'NEW_FOLLOWER',
      dedupeKey: `follow:${followerId}`,
      actorId: followerId,
      data: {}
    })
  }

  async reviewHidden(notice: ReviewNotice, at: Date = this.now()) {
    await this.replaceReviewNotice(
      notice,
      'REVIEW_HIDDEN',
      `hidden:${at.getTime()}`,
      notice.reason
    )
  }

  async reviewRestored(notice: ReviewNotice, at: Date = this.now()) {
    await this.replaceReviewNotice(
      notice,
      'REVIEW_RESTORED',
      `restored:${at.getTime()}`
    )
  }

  async reviewRemoved(notice: ReviewNotice) {
    await this.replaceReviewNotice(
      notice,
      'REVIEW_REMOVED',
      'removed',
      notice.reason
    )
  }

  /** O autor apagou a análise: o que se disse sobre ela perdeu o sentido. */
  async forgetReview(userId: string, reviewId: string) {
    await this.safely('review cleanup', () =>
      this.repository.deleteByKeyPrefix(userId, reviewKeyPrefix(reviewId))
    )
  }

  /** Um aviso por pessoa e lista: curtir de novo não repete. */
  async listLiked(
    likerId: string,
    list: { id: string; userId: string; title: string }
  ) {
    await this.create('list liked', {
      userId: list.userId,
      type: 'LIST_LIKED',
      dedupeKey: `${listKeyPrefix(list.id)}like:${likerId}`,
      actorId: likerId,
      data: { listId: list.id, title: list.title }
    })
  }

  async listHidden(notice: ListNotice, at: Date = this.now()) {
    await this.replaceListNotice(
      notice,
      'LIST_HIDDEN',
      `hidden:${at.getTime()}`,
      notice.reason
    )
  }

  async listRestored(notice: ListNotice, at: Date = this.now()) {
    await this.replaceListNotice(
      notice,
      'LIST_RESTORED',
      `restored:${at.getTime()}`
    )
  }

  async listRemoved(notice: ListNotice) {
    await this.replaceListNotice(
      notice,
      'LIST_REMOVED',
      'removed',
      notice.reason
    )
  }

  async forgetList(userId: string, listId: string) {
    await this.safely('list cleanup', () =>
      this.repository.deleteByKeyPrefix(userId, listKeyPrefix(listId))
    )
  }

  async unreadCount(userId: string) {
    const count = await this.repository.countUnread(userId, this.cutoff())
    return { count }
  }

  async list(userId: string, cursor?: string) {
    const cutoff = this.cutoff()
    await this.safely('old rows removal', () =>
      this.repository.deleteOlderThan(userId, cutoff)
    )
    const rows = await this.repository.findPage(
      userId,
      cutoff,
      NOTIFICATIONS_PER_PAGE + 1,
      cursor
    )
    const page = rows.slice(0, NOTIFICATIONS_PER_PAGE)

    return {
      items: page.map(({ readAt, createdAt, data, ...row }) => ({
        ...row,
        createdAt: createdAt.toISOString(),
        read: readAt !== null,
        data: data as Record<string, unknown>
      })),
      nextCursor: rows.length > NOTIFICATIONS_PER_PAGE ? page.at(-1)!.id : null
    }
  }

  async markRead(userId: string, input: MarkReadInput) {
    if ('ids' in input) {
      await this.repository.markReadByIds(userId, input.ids, this.now())
      return
    }
    await this.repository.markReadBefore(
      userId,
      new Date(input.before),
      this.now()
    )
  }

  private cutoff() {
    return new Date(this.now().getTime() - NOTIFICATION_RETENTION_MS)
  }

  /** O sino mostra só a situação atual de cada análise. */
  private replaceReviewNotice(
    { reviewId, userId, igdbId, name, slug, coverUrl }: ReviewNotice,
    type: 'REVIEW_HIDDEN' | 'REVIEW_RESTORED' | 'REVIEW_REMOVED',
    event: string,
    reason?: ReviewReportReason
  ) {
    const prefix = reviewKeyPrefix(reviewId)
    return this.safely('review moderation', () =>
      this.repository.replaceByKeyPrefix(prefix, {
        userId,
        type,
        dedupeKey: `${prefix}${event}`,
        igdbId,
        data: { igdbId, name, slug, coverUrl, ...(reason && { reason }) }
      })
    )
  }

  /** A situação da moderação substitui a anterior; as curtidas ficam. */
  private replaceListNotice(
    { listId, userId, title }: ListNotice,
    type: 'LIST_HIDDEN' | 'LIST_RESTORED' | 'LIST_REMOVED',
    event: string,
    reason?: ReviewReportReason
  ) {
    const prefix = `${listKeyPrefix(listId)}mod:`
    return this.safely('list moderation', () =>
      this.repository.replaceByKeyPrefix(prefix, {
        userId,
        type,
        dedupeKey: `${prefix}${event}`,
        data: { listId, title, ...(reason && { reason }) }
      })
    )
  }

  private create(what: string, input: NotificationInput) {
    return this.safely(what, () => this.repository.create(input))
  }

  /** Um aviso que falha nunca derruba o que o gerou. */
  private async safely(what: string, run: () => Promise<unknown>) {
    try {
      await run()
    } catch (error) {
      console.warn(`[Notifications] ${what} failed`, {
        error: error instanceof Error ? error.message : 'unknown error'
      })
    }
  }
}

function reviewKeyPrefix(reviewId: string) {
  return `review:${reviewId}:`
}

function listKeyPrefix(listId: string) {
  return `list:${listId}:`
}

/** O id do job se repete por pessoa; o instante final distingue as execuções. */
function importKey({ store, finishedAt }: ImportOutcome) {
  return `import:${store}:${finishedAt.getTime()}`
}
