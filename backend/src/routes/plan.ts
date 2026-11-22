import { Router } from 'express'
import { currentUser } from '../auth.ts'
import { netWorthByMonth, parseNetWorthGoal, parsePaycheckPlan, type PlanStore } from '../plan.ts'
import { currentMonth } from '../validation.ts'

// /api/plan: the Plan tab's paycheck calculator, net worth, and net worth goal
export function createPlanRouter(store: PlanStore) {
  const router = Router()

  // GET /api/plan: the saved paycheck calculator and net worth goal (each null until it's saved)
  router.get('/', async (_req, res) => {
    const userId = currentUser(res).id
    const [paycheck, netWorthGoal] = await Promise.all([store.getPaycheck(userId), store.getNetWorthGoal(userId)])
    res.json({ paycheck, netWorthGoal })
  })

  // PUT /api/plan/net-worth-goal { amountCents, date } or { amountCents: null }: set or clear the
  // net worth goal
  router.put('/net-worth-goal', async (req, res) => {
    const body = req.body ?? {}
    const goal = body.amountCents === null ? null : parseNetWorthGoal(body)
    res.json(await store.saveNetWorthGoal(currentUser(res).id, goal))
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
