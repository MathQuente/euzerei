import { describe, expect, it, vi } from 'vitest'

vi.mock('../database/db', () => ({ prisma: {} }))

import {
  WrappedService,
  buildWrapped,
  yearRange,
  type WrappedInput
} from './wrapped.service'
import type { WrappedRepository } from '../repositories/wrapped.repository'

const NOW = new Date('2026-12-20T12:00:00.000Z')

function played(
  igdbId: number,
  date: string,
  extra: Partial<WrappedInput['played'][number]> = {}
) {
  return {
    igdbId,
    completedAt: new Date(`${date}T00:00:00.000Z`),
    hours: null,
    platforms: ['STEAM'],
    ...extra
  }
}

function game(
  igdbId: number,
  extra: Partial<WrappedInput['games'][number]> = {}
) {
  return {
    igdbId,
    name: `Jogo ${igdbId}`,
    slug: `jogo-${igdbId}`,
    coverUrl: null,
    genres: [],
    releaseDate: null,
    ...extra
  }
}

const unix = (iso: string) => Math.floor(new Date(iso).getTime() / 1000)

function input(overrides: Partial<WrappedInput> = {}): WrappedInput {
  return {
    year: 2026,
    played: [],
    games: [],
    ratings: [],
    reviews: [],
    ...overrides
  }
}

describe('yearRange', () => {
  it('vai até o fim de 31 de dezembro em Brasília', () => {
    const { from, to } = yearRange(2026)
    expect(from.toISOString()).toBe('2026-01-01T00:00:00.000Z')
    expect(to.toISOString()).toBe('2027-01-01T03:00:00.000Z')
  })
})

describe('buildWrapped: quantidade de telas', () => {
  it('sem zerado no ano não há retrospectiva', () => {
    expect(buildWrapped(input())).toBeNull()
  })

  it('1 jogo tem abertura, intro e compartilhar', () => {
    const r = buildWrapped(
      input({ played: [played(1, '2026-03-10')], games: [game(1)] })
    )
    expect(r?.screens).toEqual(['intro', 'abertura', 'compartilhar'])
  })

  it('2 jogos acrescentam primeiro e último', () => {
    const r = buildWrapped(
      input({
        played: [played(1, '2026-03-10'), played(2, '2026-05-01')],
        games: [game(1), game(2)]
      })
    )
    expect(r?.screens).toEqual([
      'intro',
      'abertura',
      'primeiro-ultimo',
      'compartilhar'
    ])
  })

  it('3 jogos liberam mês a mês, novos e antigos e todos', () => {
    const r = buildWrapped(
      input({
        played: [
          played(1, '2026-01-10'),
          played(2, '2026-02-10'),
          played(3, '2026-03-10')
        ],
        games: [game(1), game(2), game(3)]
      })
    )
    expect(r?.screens).toEqual([
      'intro',
      'abertura',
      'primeiro-ultimo',
      'mes-a-mes',
      'novos-antigos',
      'todos',
      'compartilhar'
    ])
  })

  it('tempo e gigante exigem 3 jogos com horas; gigante basta ter horas', () => {
    const three = [
      played(1, '2026-01-10', { hours: 10 }),
      played(2, '2026-02-10', { hours: 20 }),
      played(3, '2026-03-10', { hours: null })
    ]
    const two = buildWrapped(
      input({ played: three, games: [game(1), game(2), game(3)] })
    )
    expect(two?.screens).not.toContain('tempo')
    expect(two?.screens).toContain('gigante')

    three[2].hours = 5
    const full = buildWrapped(
      input({ played: three, games: [game(1), game(2), game(3)] })
    )
    expect(full?.screens).toContain('tempo')
  })

  it('gêneros exigem que o gênero líder tenha 2 jogos', () => {
    const base = [
      played(1, '2026-01-10'),
      played(2, '2026-02-10'),
      played(3, '2026-03-10')
    ]
    const unique = buildWrapped(
      input({
        played: base,
        games: [
          game(1, { genres: ['Shooter'] }),
          game(2, { genres: ['Puzzle'] }),
          game(3, { genres: ['Racing'] })
        ]
      })
    )
    expect(unique?.screens).not.toContain('generos')

    const repeated = buildWrapped(
      input({
        played: base,
        games: [
          game(1, { genres: ['Shooter'] }),
          game(2, { genres: ['Shooter'] }),
          game(3, { genres: ['Racing'] })
        ]
      })
    )
    expect(repeated?.screens).toContain('generos')
    expect(repeated?.genres[0]).toMatchObject({ name: 'Tiro', count: 2 })
  })

  it('notas exigem 3 jogos avaliados; análises exigem 3 jogos e uma análise', () => {
    const p = [
      played(1, '2026-01-10'),
      played(2, '2026-02-10'),
      played(3, '2026-03-10')
    ]
    const g = [game(1), game(2), game(3)]
    const two = buildWrapped(
      input({
        played: p,
        games: g,
        ratings: [
          { igdbId: 1, value: 4 },
          { igdbId: 2, value: 3 }
        ]
      })
    )
    expect(two?.screens).not.toContain('notas')
    expect(two?.screens).not.toContain('analises')

    const three = buildWrapped(
      input({
        played: p,
        games: g,
        ratings: [
          { igdbId: 1, value: 4 },
          { igdbId: 2, value: 3 },
          { igdbId: 3, value: 5 }
        ],
        reviews: [
          { igdbId: 2, text: 'Muito bom', createdAt: new Date('2026-05-01') }
        ]
      })
    )
    expect(three?.screens).toContain('notas')
    expect(three?.screens).toContain('analises')
    expect(three?.review).toMatchObject({ igdbId: 2, text: 'Muito bom' })
  })

  it('plataformas exigem 2 grupos diferentes; Steam, Epic e GOG contam como PC', () => {
    const p = [
      played(1, '2026-01-10', { platforms: ['STEAM', 'EPIC'] }),
      played(2, '2026-02-10', { platforms: ['GOG'] }),
      played(3, '2026-03-10', { platforms: ['STEAM'] })
    ]
    const g = [game(1), game(2), game(3)]
    const onlyPc = buildWrapped(input({ played: p, games: g }))
    expect(onlyPc?.screens).not.toContain('plataformas')
    expect(onlyPc?.platforms).toEqual([{ group: 'PC', count: 3 }])

    p[2].platforms = ['XBOX']
    const mixed = buildWrapped(input({ played: p, games: g }))
    expect(mixed?.screens).toContain('plataformas')
    expect(mixed?.platforms).toEqual([
      { group: 'PC', count: 2 },
      { group: 'XBOX', count: 1 }
    ])
  })
})

describe('buildWrapped: números', () => {
  it('conta por mês usando a parte de data em UTC', () => {
    const r = buildWrapped(
      input({
        played: [
          played(1, '2026-01-31'),
          played(2, '2026-12-31'),
          played(3, '2026-12-01')
        ],
        games: [game(1), game(2), game(3)]
      })
    )
    expect(r?.months).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 2])
  })

  it('soma horas, agrupa em faixas e acha o gigante', () => {
    const r = buildWrapped(
      input({
        played: [
          played(1, '2026-01-10', { hours: 10 }),
          played(2, '2026-02-10', { hours: 10.5 }),
          played(3, '2026-03-10', { hours: 80 }),
          played(4, '2026-04-10', { hours: 100 }),
          played(5, '2026-05-10', { hours: null })
        ],
        games: [1, 2, 3, 4, 5].map(id => game(id))
      })
    )
    expect(r?.hours.total).toBe(200.5)
    expect(r?.hours.gamesWithHours).toBe(4)
    expect(r?.hours.bins).toEqual([1, 1, 0, 1, 1])
    expect(r?.hours.giant).toEqual({ igdbId: 4, hours: 100, percent: 50 })
  })

  it('o gigante tem pelo menos 1% e horas zeradas não contam', () => {
    const r = buildWrapped(
      input({
        played: [
          played(1, '2026-01-10', { hours: 0 }),
          played(2, '2026-02-10', { hours: 0.001 })
        ],
        games: [game(1), game(2)]
      })
    )
    expect(r?.hours.gamesWithHours).toBe(1)
    expect(r?.hours.giant?.percent).toBe(100)
  })

  it('separa jogos do ano, do ano anterior e mais antigos pelo ano de lançamento', () => {
    const r = buildWrapped(
      input({
        played: [
          played(1, '2026-01-10'),
          played(2, '2026-02-10'),
          played(3, '2026-03-10'),
          played(4, '2026-04-10')
        ],
        games: [
          game(1, { releaseDate: unix('2026-02-01T00:00:00Z') }),
          game(2, { releaseDate: unix('2025-12-31T23:59:59Z') }),
          game(3, { releaseDate: unix('2004-10-26T00:00:00Z') }),
          game(4, { releaseDate: null })
        ]
      })
    )
    expect(r?.releases).toEqual({
      thisYear: 1,
      previousYear: 1,
      older: 1,
      oldestIgdbId: 3,
      newestIgdbId: 1
    })
  })

  it('média, faixas e melhores notas; empate decidido por horas', () => {
    const r = buildWrapped(
      input({
        played: [
          played(1, '2026-01-10', { hours: 5 }),
          played(2, '2026-02-10', { hours: 50 }),
          played(3, '2026-03-10')
        ],
        games: [game(1), game(2), game(3)],
        ratings: [
          { igdbId: 1, value: 5 },
          { igdbId: 2, value: 5 },
          { igdbId: 3, value: 0.5 }
        ]
      })
    )
    expect(r?.ratings.average).toBe(3.5)
    expect(r?.ratings.bins).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0, 2])
    expect(r?.ratings.top).toEqual([2, 1, 3])
  })

  it('corta a análise longa em 400 caracteres', () => {
    const r = buildWrapped(
      input({
        played: [played(1, '2026-01-10')],
        games: [game(1)],
        reviews: [
          {
            igdbId: 1,
            text: 'a'.repeat(500),
            createdAt: new Date('2026-05-01')
          }
        ]
      })
    )
    expect(r?.review?.text).toHaveLength(401)
    expect(r?.review?.text.endsWith('…')).toBe(true)
  })

  it('destaca a análise mais recente mesmo com a lista fora de ordem', () => {
    const r = buildWrapped(
      input({
        played: [played(1, '2026-01-10'), played(2, '2026-02-10')],
        games: [game(1), game(2)],
        reviews: [
          { igdbId: 1, text: 'antiga', createdAt: new Date('2026-03-01') },
          { igdbId: 2, text: 'nova', createdAt: new Date('2026-09-01') }
        ]
      })
    )
    expect(r?.review).toMatchObject({ igdbId: 2, text: 'nova', count: 2 })
  })

  it('mantém a análise de exatamente 400 caracteres sem cortar', () => {
    const text = 'b'.repeat(400)
    const r = buildWrapped(
      input({
        played: [played(1, '2026-01-10')],
        games: [game(1)],
        reviews: [{ igdbId: 1, text, createdAt: new Date('2026-05-01') }]
      })
    )
    expect(r?.review?.text).toBe(text)
  })

  it('corta a análise de 401 caracteres', () => {
    const r = buildWrapped(
      input({
        played: [played(1, '2026-01-10')],
        games: [game(1)],
        reviews: [
          {
            igdbId: 1,
            text: 'c'.repeat(401),
            createdAt: new Date('2026-05-01')
          }
        ]
      })
    )
    expect(r?.review?.text).toBe(`${'c'.repeat(400)}…`)
  })

  it('devolve só as 6 melhores notas', () => {
    const ids = [1, 2, 3, 4, 5, 6, 7, 8]
    const r = buildWrapped(
      input({
        played: ids.map(id => played(id, '2026-01-10')),
        games: ids.map(id => game(id)),
        ratings: ids.map(id => ({ igdbId: id, value: id / 2 }))
      })
    )
    expect(r?.ratings.top).toEqual([8, 7, 6, 5, 4, 3])
  })

  it('o gigante nunca fica abaixo de 1% do total', () => {
    const ids = Array.from({ length: 250 }, (_, i) => i + 1)
    const r = buildWrapped(
      input({
        played: ids.map(id => played(id, '2026-01-10', { hours: 1 })),
        games: []
      })
    )
    expect(r?.hours.giant?.percent).toBe(1)
  })

  it('lista no máximo 500 jogos mas informa o total', () => {
    const many = Array.from({ length: 520 }, (_, i) =>
      played(i + 1, '2026-06-01')
    )
    const r = buildWrapped(input({ played: many, games: [] }))
    expect(r?.total).toBe(520)
    expect(r?.games).toHaveLength(500)
  })

  it('mantém na lista cortada todos os jogos que a resposta cita', () => {
    const many = Array.from({ length: 600 }, (_, i) =>
      played(i + 1, '2026-02-01', { hours: 1 })
    )
    for (let id = 594; id <= 600; id++) {
      many[id - 1] = played(
        id,
        `2026-11-${String(id - 570).padStart(2, '0')}`,
        {
          hours: id === 599 ? 500 : 1
        }
      )
    }
    const games = Array.from({ length: 600 }, (_, i) =>
      game(i + 1, {
        genres: i === 593 ? ['Puzzle'] : ['Action'],
        releaseDate: unix(
          i === 595 ? '1990-01-01' : i === 594 ? '2026-06-01' : '2020-01-01'
        )
      })
    )
    const r = buildWrapped(
      input({
        played: many,
        games,
        ratings: [{ igdbId: 598, value: 5 }],
        reviews: [
          { igdbId: 597, text: 'Gostei', createdAt: new Date('2026-12-02') }
        ]
      })
    )
    const ids = new Set(r?.games.map(g => g.igdbId))
    expect(r?.hours.giant?.igdbId).toBe(599)
    expect(r?.review?.igdbId).toBe(597)
    expect(r?.releases.oldestIgdbId).toBe(596)
    expect(r?.releases.newestIgdbId).toBe(595)
    expect(r?.ratings.top).toEqual([598])
    expect(r?.genres.map(g => g.igdbId)).toContain(594)
    for (const id of [594, 595, 596, 597, 598, 599, 600]) {
      expect(ids.has(id)).toBe(true)
    }
    expect(r?.games).toHaveLength(500)
    const dates = r?.games.map(g => g.completedAt) ?? []
    expect(dates).toEqual([...dates].sort())
  })

  it('first e last vêm da lista inteira, mesmo com mais de 500 jogos', () => {
    const many = Array.from({ length: 520 }, (_, i) =>
      played(i + 1, i < 519 ? '2026-02-01' : '2026-12-30')
    )
    const r = buildWrapped(input({ played: many, games: [] }))
    expect(r?.first.igdbId).toBe(1)
    expect(r?.last.igdbId).toBe(520)
    expect(r?.last.completedAt).toBe('2026-12-30')
  })
})

describe('WrappedService.get', () => {
  function build(rows = [played(1, '2026-03-10')]) {
    const repository = {
      playedBetween: vi.fn().mockResolvedValue(rows),
      games: vi.fn().mockResolvedValue([game(1)]),
      ratings: vi.fn().mockResolvedValue([]),
      reviews: vi.fn().mockResolvedValue([])
    }
    const snapshots = { find: vi.fn().mockResolvedValue(null) }
    const service = new WrappedService(
      repository as unknown as WrappedRepository,
      () => NOW,
      snapshots
    )
    return { service, repository, snapshots }
  }

  it('serve o snapshot quando existe, sem recalcular', async () => {
    const { service, repository, snapshots } = build()
    const frozen = { year: 2026, total: 99 }
    snapshots.find.mockResolvedValue(frozen)
    expect(await service.get('user-1', 2026)).toBe(frozen)
    expect(snapshots.find).toHaveBeenCalledWith('user-1', 2026)
    expect(repository.playedBetween).not.toHaveBeenCalled()
  })

  it('sem snapshot, calcula na hora', async () => {
    const { service, repository } = build()
    expect((await service.get('user-1', 2026)).total).toBe(1)
    expect(repository.playedBetween).toHaveBeenCalledTimes(1)
  })

  it('consulta o ano pedido em UTC para o próprio usuário', async () => {
    const { service, repository } = build()
    const r = await service.get('user-1', 2026)

    expect(r.total).toBe(1)
    expect(repository.playedBetween).toHaveBeenCalledWith(
      'user-1',
      new Date('2026-01-01T00:00:00.000Z'),
      new Date('2027-01-01T03:00:00.000Z')
    )
    expect(repository.ratings).toHaveBeenCalledWith('user-1', [1])
    expect(repository.reviews).toHaveBeenCalledWith('user-1', [1])
  })

  it.each([2025, 2027])(
    'ano %i fora da janela dá 404 sem consultar',
    async year => {
      const { service, repository } = build()
      await expect(service.get('user-1', year)).rejects.toMatchObject({
        statusCode: 404
      })
      expect(repository.playedBetween).not.toHaveBeenCalled()
    }
  )

  it('sem zerado no ano dá 404', async () => {
    const { service } = build([])
    await expect(service.get('user-1', 2026)).rejects.toMatchObject({
      statusCode: 404
    })
  })
})

describe('WrappedService no dia de Brasília', () => {
  const at = (igdbId: number, completedAt: string) => ({
    ...played(igdbId, '2026-01-01'),
    completedAt: new Date(completedAt)
  })

  function build(rows: ReturnType<typeof at>[], now = NOW) {
    const repository = {
      playedBetween: vi.fn().mockResolvedValue(rows),
      games: vi.fn().mockResolvedValue(rows.map(r => game(r.igdbId))),
      ratings: vi.fn().mockResolvedValue([]),
      reviews: vi.fn().mockResolvedValue([])
    }
    const service = new WrappedService(
      repository as unknown as WrappedRepository,
      () => now,
      { find: vi.fn().mockResolvedValue(null) }
    )
    return { service, repository }
  }

  it('põe no ano só o que é do ano, na ordem do dia', async () => {
    const { service, repository } = build([
      at(1, '2026-12-30T23:00:00Z'),
      at(2, '2026-12-31T00:00:00Z'),
      at(3, '2026-12-31T02:00:00Z'),
      at(4, '2027-01-01T00:00:00Z'),
      at(5, '2027-01-01T01:00:00Z')
    ])

    const r = await service.get('user-1', 2026)

    expect(r.games.map(g => [g.igdbId, g.completedAt])).toEqual([
      [1, '2026-12-30'],
      [3, '2026-12-30'],
      [2, '2026-12-31'],
      [5, '2026-12-31']
    ])
    expect(repository.ratings).toHaveBeenCalledWith('user-1', [1, 3, 2, 5])
  })

  it('só abre o ano novo quando ele chega em Brasília', async () => {
    const { service } = build(
      [at(1, '2027-01-01T00:00:00Z')],
      new Date('2027-01-01T01:00:00Z')
    )

    await expect(service.get('user-1', 2027)).rejects.toMatchObject({
      statusCode: 404
    })
  })
})
