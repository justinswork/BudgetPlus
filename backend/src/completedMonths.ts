import type { Database } from './db.ts'

// Months the user has checked over and marked complete: every transaction is in and categorized.
// It's only a marker for the user's own record keeping; nothing else in the app depends on it.

export type CompletedMonthStore = {
  // Every month marked complete, oldest first (YYYY-MM)
  list(userId: string): Promise<string[]>
  // Marking a month that's already complete, or unmarking one that isn't, changes nothing
  mark(userId: string, month: string): Promise<void>
  unmark(userId: string, month: string): Promise<void>
}

export function createCompletedMonthStore(db: Database): CompletedMonthStore {
  return {
    list: async (userId) => {
      const rows = await db.completedMonth.findMany({ where: { userId }, orderBy: { month: 'asc' }, select: { month: true } })
      return rows.map((r) => r.month)
    },
    mark: async (userId, month) => {
      await db.completedMonth.createMany({ data: [{ userId, month }], skipDuplicates: true })
    },
    unmark: async (userId, month) => {
      await db.completedMonth.deleteMany({ where: { userId, month } })
    },
  }
}
