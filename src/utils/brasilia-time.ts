const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const BRASILIA_OFFSET_MS = 3 * HOUR_MS

export function startOfBrasiliaDay(now: Date): Date {
  const shifted = now.getTime() - BRASILIA_OFFSET_MS
  const dayStart = Math.floor(shifted / DAY_MS) * DAY_MS
  return new Date(dayStart + BRASILIA_OFFSET_MS)
}

export function daysAgo(now: Date, days: number): Date {
  return new Date(now.getTime() - days * DAY_MS)
}

export function brasiliaDay(instant: Date): string {
  return new Date(instant.getTime() - BRASILIA_OFFSET_MS)
    .toISOString()
    .slice(0, 10)
}

/**
 * Dia (AAAA-MM-DD) de uma finalização. A coluna guarda dois tipos de valor: o
 * dia digitado, como meia-noite UTC exata, e o instante (marcar "Jogado" ou
 * importar de uma loja), que vale pelo dia de Brasília. A mesma regra em SQL
 * é `completedInYear`, em
 * `wrapped.repository.ts`.
 */
export function completionDay(date: Date): string {
  return date.getTime() % DAY_MS === 0
    ? date.toISOString().slice(0, 10)
    : brasiliaDay(date)
}

/** Um horário à meia-noite UTC exata seria lido como dia digitado. */
export function asInstant(date: Date): Date {
  return date.getTime() % DAY_MS === 0 ? new Date(date.getTime() + 1) : date
}
