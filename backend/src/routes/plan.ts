import { Router } from 'express'
import { currentUser } from '../auth.ts'
import { NotFoundError, ValidationError } from '../errors.ts'
import { ASSET_NOT_FOUND, type AssetChanges, netWorthByMonth, parseAssetKind, parseAssetName, parseAssetValue, parseNetWorthGoal, parsePaycheckPlan, type Asset, type PlanStore } from '../plan.ts'
import { currentMonth, requireDate, requireIdParam, requireObject } from '../validation.ts'

const found = (asset: Asset | null): Asset => {
  if (!asset) throw new NotFoundError(ASSET_NOT_FOUND)
  return asset
}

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

  // GET /api/plan/net-worth: what every account, asset, and loan was worth at the end of each
  // month, through this month
  router.get('/net-worth', async (_req, res) => {
    const { accounts, transactions, assets } = await store.loadWorth(currentUser(res).id)
    res.json({ months: netWorthByMonth(accounts, transactions, currentMonth(), assets) })
  })

  // GET /api/plan/assets: things owned or owed outside of accounts, each with its values
  router.get('/assets', async (_req, res) => {
    res.json(await store.listAssets(currentUser(res).id))
  })

  // POST /api/plan/assets { name, kind, valueCents, date }: add a home, a car, a mortgage, ...
  router.post('/assets', async (req, res) => {
    const body = requireObject(req.body)
    const asset = await store.createAsset(currentUser(res).id, { name: parseAssetName(body.name), kind: parseAssetKind(body.kind), value: parseAssetValue(body) })
    res.status(201).json(asset)
  })

  // PATCH /api/plan/assets/:id { name?, kind?, closed? }: rename an asset, change whether it's owned
  // or owed, or close or reopen it
  router.patch('/assets/:id', async (req, res) => {
    const id = requireIdParam(req.params.id)
    const body = requireObject(req.body)
    const changes: AssetChanges = {}
    if (body.name !== undefined) changes.name = parseAssetName(body.name)
    if (body.kind !== undefined) changes.kind = parseAssetKind(body.kind)
    if (body.closed !== undefined) {
      if (typeof body.closed !== 'boolean') throw new ValidationError('Closed must be true or false')
      changes.closed = body.closed
    }
    if (Object.keys(changes).length === 0) throw new ValidationError('Nothing to change: send a name, kind, or closed')
    res.json(found(await store.updateAsset(currentUser(res).id, id, changes)))
  })

  // DELETE /api/plan/assets/:id: remove an asset and all its values
  router.delete('/assets/:id', async (req, res) => {
    const id = requireIdParam(req.params.id)
    if (!(await store.deleteAsset(currentUser(res).id, id))) throw new NotFoundError(ASSET_NOT_FOUND)
    res.status(204).end()
  })

  // PUT /api/plan/assets/:id/values { date, valueCents }: what it's worth as of a date (replaces
  // a value already on that date)
  router.put('/assets/:id/values', async (req, res) => {
    const id = requireIdParam(req.params.id)
    res.json(found(await store.setAssetValue(currentUser(res).id, id, parseAssetValue(requireObject(req.body)))))
  })

  // DELETE /api/plan/assets/:id/values/:date: remove one value (not the only one)
  router.delete('/assets/:id/values/:date', async (req, res) => {
    const id = requireIdParam(req.params.id)
    const date = requireDate(req.params.date, 'Date')
    res.json(found(await store.deleteAssetValue(currentUser(res).id, id, date)))
  })

  return router
}
