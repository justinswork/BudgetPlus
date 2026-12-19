import { Router } from 'express'
import { currentUser } from '../auth.ts'
import type { CompletedMonthStore } from '../completedMonths.ts'
import { requireMonth } from '../validation.ts'

// /api/months: months the user has marked complete
export function createMonthsRouter(store: CompletedMonthStore) {
  const router = Router()

  // GET /api/months/completed: { months: ['2026-01', ...] }, oldest first
  router.get('/completed', async (_req, res) => {
    res.json({ months: await store.list(currentUser(res).id) })
  })

  // PUT /api/months/completed/2026-11: mark the month complete. Answers with every complete month.
  router.put('/completed/:month', async (req, res) => {
    const userId = currentUser(res).id
    await store.mark(userId, requireMonth(req.params.month, 'Month'))
    res.json({ months: await store.list(userId) })
  })

  // DELETE /api/months/completed/2026-11: mark the month not complete. Answers with every complete month.
  router.delete('/completed/:month', async (req, res) => {
    const userId = currentUser(res).id
    await store.unmark(userId, requireMonth(req.params.month, 'Month'))
    res.json({ months: await store.list(userId) })
  })

  return router
}
