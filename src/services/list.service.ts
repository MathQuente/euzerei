import z from 'zod'
import type { ReviewReportReason } from '../database/prisma-client'
import { ClientError } from '../errors/client-error'
import {
  ListData,
  ListItemData,
  ListRepository
} from '../repositories/list.repository'
import { UserRepository } from '../repositories/users.repository'
import { MAX_LIST_ITEMS, MAX_LISTS_PER_USER } from '../utils/game-list'
import { isUniqueViolation } from '../utils/prisma-errors'
import { GameCacheService } from './game-cache.service'
import { NotificationService } from './notification.service'

const CACHE_BATCH = 4

const listNotFound = () => new ClientError('Lista não encontrada.', 404)

const listLimit = () =>
  new ClientError(`Você chegou ao limite de ${MAX_LISTS_PER_USER} listas.`, 409)

/** Quem não é o dono só enxerga lista pública e não ocultada. */
function visibleToOthers(list: { visibility: string; hiddenAt: Date | null }) {
  return list.visibility === 'PUBLIC' && list.hiddenAt === null
}

export class ListService {
  constructor(
    private listRepository: ListRepository,
    private userRepository: UserRepository,
    private gameCacheService: GameCacheService,
    private notifications: Pick<
      NotificationService,
      'listLiked' | 'forgetList'
    > = new NotificationService()
  ) {}

  async create(userId: string, data: ListData) {
    const list = await this.listRepository.create(userId, data)
    if (!list) throw listLimit()
    return list
  }

  async like(listId: string, userId: string) {
    const list = await this.requireVisibleFromOther(
      listId,
      userId,
      'Você não pode curtir a sua própria lista.'
    )
    if (await this.listRepository.like(listId, userId)) {
      await this.notifications.listLiked(userId, list)
    }
  }

  async unlike(listId: string, userId: string) {
    await this.listRepository.unlike(listId, userId)
  }

  async clone(listId: string, userId: string) {
    await this.requireVisibleFromOther(
      listId,
      userId,
      'Você não pode clonar a sua própria lista.'
    )
    const result = await this.listRepository.clone(listId, userId)
    if (result === 'full') throw listLimit()
    if (result === 'missing') throw listNotFound()
    return result
  }

  async report(listId: string, userId: string, reason: ReviewReportReason) {
    const list = await this.requireVisibleFromOther(
      listId,
      userId,
      'Você não pode denunciar a sua própria lista.'
    )
    try {
      await this.listRepository.createReport({
        listId,
        reporterId: userId,
        reason,
        listUpdatedAt: list.updatedAt
      })
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new ClientError('Você já denunciou esta lista.', 409)
      }
      throw error
    }
    return { reported: true as const }
  }

  private async requireVisibleFromOther(
    listId: string,
    userId: string,
    ownMessage: string
  ) {
    const list = await this.listRepository.findAccess(listId)
    if (!list) throw listNotFound()
    if (list.userId === userId) throw new ClientError(ownMessage, 403)
    if (!visibleToOthers(list)) throw listNotFound()
    return list
  }

  async getList(listId: string, viewerId: string | null) {
    const list = await this.listRepository.findById(listId, viewerId)
    if (!list) throw listNotFound()

    const isOwner = list.userId === viewerId
    if (!isOwner && !visibleToOthers(list)) throw listNotFound()

    const igdbIds = list.items.map(item => item.igdbId)
    const [games, ratings, playedIds] = await Promise.all([
      this.listRepository.findGames(igdbIds),
      this.listRepository.findRatings(list.userId, igdbIds),
      viewerId
        ? this.listRepository.findPlayedIds(viewerId, igdbIds)
        : Promise.resolve(null)
    ])
    const gameById = new Map(games.map(game => [game.igdbId, game]))
    const ratingById = new Map(ratings.map(r => [r.igdbId, r.value]))
    const origin =
      list.clonedFrom && visibleToOthers(list.clonedFrom)
        ? list.clonedFrom
        : null

    return {
      id: list.id,
      title: list.title,
      description: list.description,
      ranked: list.ranked,
      visibility: list.visibility,
      version: list.version,
      updatedAt: list.updatedAt.toISOString(),
      isOwner,
      owner: { id: list.user.id, userName: list.user.userName },
      likesAmount: list._count.likes,
      likedByMe: list.likes.length > 0,
      reportedByMe: list.reports.length > 0,
      hidden: list.hiddenAt !== null,
      clonedFrom: origin && {
        listId: origin.id,
        userName: origin.user.userName
      },
      items: list.items.map(item => {
        const game = gameById.get(item.igdbId)
        return {
          igdbId: item.igdbId,
          name: game?.name ?? 'Jogo indisponível',
          slug: game?.slug ?? null,
          coverUrl: game?.coverUrl ?? null,
          note: item.note,
          rating: ratingById.get(item.igdbId) ?? null
        }
      }),
      playedIds
    }
  }

  async getMyLists(
    userId: string,
    page: { pageIndex: number; limit: number; igdbId?: number }
  ) {
    return this.summaries(userId, { ...page, publicOnly: false })
  }

  async getUserLists(ref: string, page: { pageIndex: number; limit: number }) {
    const userId = z.uuid().safeParse(ref).success
      ? ref
      : await this.userRepository.findIdByUserName(ref)
    if (!userId || !(await this.userRepository.findUserById(userId))) {
      throw new ClientError('Usuário não encontrado.', 404)
    }
    return this.summaries(userId, { ...page, publicOnly: true })
  }

  private async summaries(
    userId: string,
    {
      pageIndex,
      limit,
      publicOnly,
      igdbId
    }: {
      pageIndex: number
      limit: number
      publicOnly: boolean
      igdbId?: number
    }
  ) {
    const { total, lists } = await this.listRepository.findPage(userId, {
      publicOnly,
      skip: pageIndex * limit,
      take: limit
    })
    const [games, containing] = await Promise.all([
      this.listRepository.findGames(
        lists.flatMap(list => list.items.map(item => item.igdbId))
      ),
      igdbId
        ? this.listRepository.findListsContaining(
            lists.map(list => list.id),
            igdbId
          )
        : null
    ])
    const covers = new Map(games.map(game => [game.igdbId, game.coverUrl]))

    return {
      total,
      lists: lists.map(list => ({
        id: list.id,
        title: list.title,
        ranked: list.ranked,
        visibility: list.visibility,
        gamesAmount: list._count.items,
        likesAmount: list._count.likes,
        covers: list.items.map(item => covers.get(item.igdbId) ?? null),
        updatedAt: list.updatedAt.toISOString(),
        ...(!publicOnly && { hidden: list.hiddenAt !== null }),
        ...(containing && { containsGame: containing.has(list.id) })
      }))
    }
  }

  async save(
    listId: string,
    userId: string,
    version: number,
    data: ListData,
    items: ListItemData[]
  ) {
    const igdbIds = items.map(item => item.igdbId)
    if (new Set(igdbIds).size !== igdbIds.length) {
      throw new ClientError('Um jogo não pode aparecer duas vezes.')
    }
    await this.assertOwner(listId, userId)
    await this.assertGamesExist(igdbIds)

    const result = await this.listRepository.save(
      listId,
      userId,
      version,
      data,
      items
    )
    if (result === 'missing') throw listNotFound()
    if (result === 'stale') {
      throw new ClientError(
        'Esta lista mudou em outro lugar. Recarregue antes de salvar.',
        409
      )
    }
    return this.getList(listId, userId)
  }

  async addItem(listId: string, userId: string, igdbId: number) {
    await this.assertOwner(listId, userId)
    await this.assertGamesExist([igdbId])
    const result = await this.listRepository.addItem(listId, userId, igdbId)
    if (result === 'missing') throw listNotFound()
    if (result === 'full') {
      throw new ClientError(
        `A lista chegou ao limite de ${MAX_LIST_ITEMS} jogos.`,
        409
      )
    }
  }

  async removeItem(listId: string, userId: string, igdbId: number) {
    const found = await this.listRepository.removeItem(listId, userId, igdbId)
    if (!found) throw listNotFound()
  }

  async delete(listId: string, userId: string) {
    const deleted = await this.listRepository.delete(listId, userId)
    if (!deleted) throw listNotFound()
    await this.notifications.forgetList(userId, listId)
  }

  private async assertOwner(listId: string, userId: string) {
    if (!(await this.listRepository.isOwner(listId, userId))) {
      throw listNotFound()
    }
  }

  private async assertGamesExist(igdbIds: number[]) {
    const cached = await this.listRepository.findGames(igdbIds)
    const known = new Set(cached.map(game => game.igdbId))
    const missing = igdbIds.filter(id => !known.has(id))

    for (let i = 0; i < missing.length; i += CACHE_BATCH) {
      const found = await Promise.all(
        missing
          .slice(i, i + CACHE_BATCH)
          .map(id => this.gameCacheService.ensureCached(id))
      )
      if (found.includes(false)) {
        throw new ClientError(
          'Um dos jogos escolhidos não foi encontrado.',
          404
        )
      }
    }
  }
}
