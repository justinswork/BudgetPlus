import { Router } from 'express'
import { currentUser } from '../auth.ts'
import { netWorthByMonth, parsePaycheckPlan, type PlanStore } from '../plan.ts'
import { currentMonth } from '../validation.ts'

// /api/plan: the Plan tab's paycheck calculator and net worth
export function createPlanRouter(store: PlanStore) {
  const router = Router()

  // GET /api/plan: the saved paycheck calculator (null until it's first saved)
  router.get('/', async (_req, res) => {
    res.json({ paycheck: await store.getPaycheck(currentUser(res).id) })
  })

  // PUT /api/plan/paycheck { scenarios, rates, housingCents }: save the paycheck calculator
  router.put('/paycheck', async (req, res) => {
    res.json(await store.savePaycheck(currentUser(res).id, parsePaycheckPlan(req.body)))
  })

  // GET /api/plan/net-worth: what every account held at the end of each month, through this month
  router.get('/net-worth', async (_req, res) => {
    const { accounts, transactions } = await store.loadWorth(currentUser(res).id)
    res.json({ months: netWorthByMonth(accounts, transactions, currentMonth()) })
  })

  return router
}
