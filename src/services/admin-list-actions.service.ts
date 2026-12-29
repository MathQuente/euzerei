import { ClientError } from '../errors/client-error'
import { AdminListsRepository } from '../repositories/admin-lists.repository'
import type { ReviewActionAudit } from '../repositories/admin-review-actions.repository'
import { AuditRepository } from '../repositories/audit.repository'
import {
  DISMISS_LIST_ACTION,
  HIDE_LIST_ACTION,
  REMOVE_LIST_ACTION,
  RESTORE_LIST_ACTION
} from '../utils/audit-actions'
import { isRecordNotFound } from '../utils/prisma-errors'
import { logError } from '../utils/respond-unavailable'
import type { ReviewActionActor } from './admin-review-actions.service'
import { NotificationService } from './notification.service'
import { reportsText } from '../utils/review-reason'

const NOT_FOUND = 'Lista não encontrada.'

export class AdminListActionsService {
  constructor(
    private repository: Pick<
      AdminListsRepository,
      'findTarget' | 'hide' | 'restore' | 'dismiss' | 'deleteList'
    > = new AdminListsRepository(),
    private strictAudit: Pick<
      AuditRepository,
      'create' | 'markFailed'
    > = new AuditRepository(),
    private notifications: Pick<
      NotificationService,
      'listHidden' | 'listRestored' | 'listRemoved'
    > = new NotificationService()
  ) {}

  private async requireTarget(id: string) {
    const target = await this.repository.findTarget(id)
    if (!target) throw new ClientError(NOT_FOUND, 404)
    return target
  }

  private noticeOf(
    target: Awaited<ReturnType<AdminListActionsService['requireTarget']>>
  ) {
    return {
      listId: target.id,
      userId: target.userId,
      title: target.title,
      reason: target.reason
    }
  }

  private labelOf(target: { handle: string; title: string }) {
    return `@${target.handle} · ${target.title}`
  }

  private auditFor(
    actor: ReviewActionActor,
    action: string,
    target: string,
    detailFor: (closedReports: number) => string
  ): ReviewActionAudit {
    return { actorId: actor.actorId, ip: actor.ip, action, target, detailFor }
  }

  async hide(id: string, actor: ReviewActionActor, now: Date = new Date()) {
    const target = await this.requireTarget(id)
    const changed = await this.repository.hide(
      id,
      now,
      this.auditFor(
        actor,
        HIDE_LIST_ACTION,
        this.labelOf(target),
        closed =>
          `Saiu do ar; ${reportsText(closed)} ${closed === 1 ? 'fechada' : 'fechadas'}. O autor continua vendo a dele.`
      )
    )
    if (changed) {
      await this.notifications.listHidden(this.noticeOf(target), now)
    }
    return { changed }
  }

  async restore(id: string, actor: ReviewActionActor, now: Date = new Date()) {
    const target = await this.requireTarget(id)
    const changed = await this.repository.restore(
      id,
      this.auditFor(
        actor,
        RESTORE_LIST_ACTION,
        this.labelOf(target),
        () => 'Voltou ao ar. As denúncias decididas não reabrem.'
      )
    )
    if (changed) {
      await this.notifications.listRestored(this.noticeOf(target), now)
    }
    return { changed }
  }

  async dismiss(id: string, actor: ReviewActionActor, now: Date = new Date()) {
    const target = await this.requireTarget(id)
    const changed = await this.repository.dismiss(
      id,
      now,
      this.auditFor(
        actor,
        DISMISS_LIST_ACTION,
        this.labelOf(target),
        closed =>
          `${reportsText(closed)} ${closed === 1 ? 'dispensada' : 'dispensadas'}; a lista continua no ar.`
      )
    )
    return { changed }
  }

  async removeList(id: string, handle: string, actor: ReviewActionActor) {
    const target = await this.requireTarget(id)
    if (handle !== target.handle) {
      throw new ClientError('O handle digitado não confere com o autor.', 409)
    }

    // Auditoria ANTES, estrita: se ela falha, nada é apagado.
    const entry = await this.strictAudit.create({
      actorId: actor.actorId,
      action: REMOVE_LIST_ACTION,
      area: 'MODERATION',
      target: this.labelOf(target),
      detail: `Lista apagada com ${reportsText(target.reports)}. Sem volta.`,
      ip: actor.ip
    })

    try {
      await this.repository.deleteList(id)
    } catch (error) {
      await this.markFailed(entry.id)
      if (isRecordNotFound(error)) throw new ClientError(NOT_FOUND, 404)
      throw error
    }

    await this.notifications.listRemoved(this.noticeOf(target))
    return { deleted: true }
  }

  private async markFailed(auditId: string) {
    try {
      await this.strictAudit.markFailed(auditId, 'A lista não foi removida.')
    } catch (error) {
      logError('[Admin] could not mark audit row as failed', error)
    }
  }
}
