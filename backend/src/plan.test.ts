import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from './app.ts'
import { netWorthByMonth, parsePaycheckPlan, type PaycheckPlan } from './plan.ts'
import { createFakePlanStore, fakeDependencies, OTHER_USER_TOKEN, otherUser, testUser, VALID_TOKEN, type StoredAccount } from './test/fakes.ts'
import { currentMonth } from './validation.ts'

const config = { corsOrigin: 'http://localhost:5173' }
const auth = { Authorization: `Bearer ${VALID_TOKEN}` }
const otherAuth = { Authorization: `Bearer ${OTHER_USER_TOKEN}` }

const plan: PaycheckPlan = {
  scenarios: [
    { name: 'Current', salaryCents: 101_000_00, paychecksPerYear: 24, traditional401kPercent: 0, roth401kPercent: 5, insuranceCents: 0 },
    { name: 'New job', salaryCents: 140_000_00, paychecksPerYear: 26, traditional401kPercent: 3, roth401kPercent: 2.5, insuranceCents: 0 },
  ],
  rates: { socialSecurityPercent: 6.2, medicarePercent: 1.5314, filingStatus: 'SINGLE', statePercent: 4.25 },
  housingCents: 241300,
}

describe('parsePaycheckPlan', () => {
  it('accepts a valid plan as is', () => {
    expect(parsePaycheckPlan(plan)).toEqual(plan)
  })

  it('treats a missing housing payment as none', () => {
    const { housingCents: _housing, ...rest } = plan
    expect(parsePaycheckPlan(rest).housingCents).toBeNull()
  })

  const scenario = plan.scenarios[0]
  it.each([
    ['no salaries', { ...plan, scenarios: [] }, 'A paycheck plan needs at least one salary'],
    ['too many salaries', { ...plan, scenarios: Array(7).fill(scenario) }, 'A paycheck plan can compare at most 6 salaries'],
    ['a salary in dollars', { ...plan, scenarios: [{ ...scenario, salaryCents: 1010.5 }] }, 'Salary 1: Salary must be a whole number of cents'],
    ['an odd pay schedule', { ...plan, scenarios: [{ ...scenario, paychecksPerYear: 10 }] }, 'Salary 1: Paychecks per year must be one of'],
    ['negative insurance', { ...plan, scenarios: [{ ...scenario, insuranceCents: -100 }] }, 'Salary 1: Insurance must be a whole number of cents, zero or more'],
    ['401(k) over 100%', { ...plan, scenarios: [{ ...scenario, traditional401kPercent: 60, roth401kPercent: 50, insuranceCents: 0 }] }, "Salary 1: 401(k) contributions can't add up to more than 100%"],
    ['a rate over 100%', { ...plan, rates: { ...plan.rates, statePercent: 120 } }, 'State must be a percent from 0 to 100'],
    ['an unknown filing status', { ...plan, rates: { ...plan.rates, filingStatus: 'WIDOWED' } }, 'Filing status must be one of: SINGLE, JOINT, HEAD'],
    ['a rate with too many decimals', { ...plan, rates: { ...plan.rates, medicarePercent: 1.53145 } }, 'Medicare can have at most four decimal places'],
    ['a blank name', { ...plan, scenarios: [{ ...scenario, name: ' ' }] }, 'Salary 1: Name'],
  ])('rejects %s', (_case, raw, message) => {
    expect(() => parsePaycheckPlan(raw)).toThrow(message)
  })
})

describe('netWorthByMonth', () => {
  const checking = { id: 'checking', type: 'BANK' as const, startingBalanceCents: 100000, startDate: '2026-09-01' }
  const card = { id: 'card', type: 'CREDIT_CARD' as const, startingBalanceCents: -20000, startDate: '2026-10-01' }

  it("adds up each month's balances, with what's owed on cards as debts", () => {
    const transactions = [
      { date: '2026-09-15', amountCents: 30000, accountId: 'checking', transferAccountId: null }, // spent
      { date: '2026-10-05', amountCents: 5000, accountId: 'card', transferAccountId: null }, // on the card
      { date: '2026-10-25', amountCents: 25000, accountId: 'checking', transferAccountId: 'card' }, // paid it off
    ]

    expect(netWorthByMonth([checking, card], transactions, '2026-11')).toEqual([
      { month: '2026-09', assetsCents: 70000, debtsCents: 0, netWorthCents: 70000 },
      { month: '2026-10', assetsCents: 45000, debtsCents: 0, netWorthCents: 45000 },
      { month: '2026-11', assetsCents: 45000, debtsCents: 0, netWorthCents: 45000 },
    ])
  })

  it('counts a card balance as a debt until it is paid', () => {
    expect(netWorthByMonth([checking, card], [], '2026-10').at(-1)).toEqual({ month: '2026-10', assetsCents: 100000, debtsCents: 20000, netWorthCents: 80000 })
  })

  it('works backward from the starting balance through transactions before the start date', () => {
    const transactions = [
      { date: '2026-07-10', amountCents: 40000, accountId: 'checking', transferAccountId: null }, // spent $400 in July
      { date: '2026-08-20', amountCents: 10000, accountId: 'checking', transferAccountId: null }, // and $100 in August
      { date: '2026-09-15', amountCents: 30000, accountId: 'checking', transferAccountId: null }, // after the start
    ]

    expect(netWorthByMonth([checking], transactions, '2026-09').map((m) => [m.month, m.netWorthCents])).toEqual([
      ['2026-07', 110000], // $1,000 at the start of September, plus the $100 and $400 spent before it, less July's $400
      ['2026-08', 100000],
      ['2026-09', 70000],
    ])
  })

  it('adds what is owned and owed, each value holding until the next', () => {
    const home = { kind: 'OWN' as const, values: [{ date: '2026-10-15', valueCents: 30_000_000 }, { date: '2026-08-01', valueCents: 29_000_000 }] }
    const mortgage = { kind: 'OWE' as const, values: [{ date: '2026-09-01', valueCents: 20_000_000 }] }

    expect(netWorthByMonth([checking], [], '2026-11', [home, mortgage]).map((m) => [m.month, m.assetsCents, m.debtsCents])).toEqual([
      ['2026-08', 29_000_000, 0], // the home's first value, before the account starts
      ['2026-09', 29_100_000, 20_000_000],
      ['2026-10', 30_100_000, 20_000_000],
      ['2026-11', 30_100_000, 20_000_000],
    ])
  })

  it('is empty without accounts', () => {
    expect(netWorthByMonth([], [], '2026-11')).toEqual([])
  })
})

describe('/api/plan', () => {
  it('starts with no paycheck plan, then saves one for the signed-in user only', async () => {
    const app = createApp(config, fakeDependencies())

    expect((await request(app).get('/api/plan').set(auth)).body).toEqual({ paycheck: null, netWorthGoal: null })
    const saved = await request(app).put('/api/plan/paycheck').set(auth).send(plan)
    expect(saved.status).toBe(200)
    expect((await request(app).get('/api/plan').set(auth)).body).toEqual({ paycheck: plan, netWorthGoal: null })
    expect((await request(app).get('/api/plan').set(otherAuth)).body).toEqual({ paycheck: null, netWorthGoal: null })
  })

  it('rejects an invalid paycheck plan', async () => {
    const app = createApp(config, fakeDependencies())

    const response = await request(app).put('/api/plan/paycheck').set(auth).send({ ...plan, scenarios: [] })

    expect(response.status).toBe(400)
    expect(response.body.error).toBe('A paycheck plan needs at least one salary')
  })

  it("lists the user's net worth by month through this month", async () => {
    const month = currentMonth()
    const accounts: StoredAccount[] = [
      { id: 'a1', userId: testUser.id, name: 'Checking', type: 'BANK', startingBalanceCents: 50000, startDate: `${month}-01` },
      { id: 'a2', userId: otherUser.id, name: 'Savings', type: 'BANK', startingBalanceCents: 999, startDate: `${month}-01` },
    ]
    const app = createApp(config, fakeDependencies({ plan: createFakePlanStore(accounts, []) }))

    const response = await request(app).get('/api/plan/net-worth').set(auth)

    expect(response.body).toEqual({ months: [{ month, assetsCents: 50000, debtsCents: 0, netWorthCents: 50000 }] })
  })

  it('sets and clears the net worth goal', async () => {
    const app = createApp(config, fakeDependencies())

    const set = await request(app).put('/api/plan/net-worth-goal').set(auth).send({ amountCents: 100_000_000, date: '2045-06-01' })
    expect(set.body).toEqual({ amountCents: 100_000_000, date: '2045-06-01' })
    expect((await request(app).get('/api/plan').set(auth)).body.netWorthGoal).toEqual({ amountCents: 100_000_000, date: '2045-06-01' })

    await request(app).put('/api/plan/net-worth-goal').set(auth).send({ amountCents: null })
    expect((await request(app).get('/api/plan').set(auth)).body.netWorthGoal).toBeNull()
  })

  it.each([
    ['a goal below zero', { amountCents: -5 }, 'Goal must be more than zero'],
    ['a goal of zero', { amountCents: 0 }, "Goal can't be zero"],
    ['a date that is not real', { amountCents: 500, date: '2045-02-30' }, 'Goal date is not a real date'],
  ])('rejects %s', async (_case, body, message) => {
    const app = createApp(config, fakeDependencies())

    const response = await request(app).put('/api/plan/net-worth-goal').set(auth).send(body)

    expect(response.status).toBe(400)
    expect(response.body.error).toBe(message)
  })

  it('needs a signed-in user', async () => {
    const app = createApp(config, fakeDependencies())
    expect((await request(app).get('/api/plan')).status).toBe(401)
  })
})

describe('/api/plan/assets', () => {
  const home = { name: 'Home', kind: 'OWN', valueCents: 30_000_000, date: '2026-01-01' }

  it("adds an asset, updates its value over time, and keeps it to the user's own", async () => {
    const app = createApp(config, fakeDependencies())

    const created = await request(app).post('/api/plan/assets').set(auth).send(home)
    expect(created.status).toBe(201)
    const id = created.body.id
    await request(app).put(`/api/plan/assets/${id}/values`).set(auth).send({ date: '2026-11-01', valueCents: 32_000_000 })
    const replaced = await request(app).put(`/api/plan/assets/${id}/values`).set(auth).send({ date: '2026-11-01', valueCents: 31_500_000 })

    expect(replaced.body).toEqual({
      id,
      name: 'Home',
      kind: 'OWN',
      closed: false,
      values: [
        { date: '2026-01-01', valueCents: 30_000_000 },
        { date: '2026-11-01', valueCents: 31_500_000 },
      ],
    })
    expect((await request(app).get('/api/plan/assets').set(otherAuth)).body).toEqual([])
    expect((await request(app).put(`/api/plan/assets/${id}/values`).set(otherAuth).send({ date: '2026-11-01', valueCents: 1 })).status).toBe(404)
  })

  it('renames an asset, removes a value, and removes the asset', async () => {
    const app = createApp(config, fakeDependencies())
    const { id } = (await request(app).post('/api/plan/assets').set(auth).send(home)).body
    await request(app).put(`/api/plan/assets/${id}/values`).set(auth).send({ date: '2026-06-01', valueCents: 31_000_000 })

    expect((await request(app).patch(`/api/plan/assets/${id}`).set(auth).send({ name: 'House' })).body.name).toBe('House')
    expect((await request(app).delete(`/api/plan/assets/${id}/values/2026-06-01`).set(auth)).body.values).toEqual([{ date: '2026-01-01', valueCents: 30_000_000 }])
    const last = await request(app).delete(`/api/plan/assets/${id}/values/2026-01-01`).set(auth)
    expect(last.status).toBe(400)
    expect(last.body.error).toBe('An asset needs at least one value. Remove the asset instead.')

    expect((await request(app).delete(`/api/plan/assets/${id}`).set(auth)).status).toBe(204)
    expect((await request(app).get('/api/plan/assets').set(auth)).body).toEqual([])
  })

  it('closes an asset and lists it after the open ones, then reopens it', async () => {
    const app = createApp(config, fakeDependencies())
    const car = (await request(app).post('/api/plan/assets').set(auth).send({ ...home, name: 'Car' })).body
    await request(app).post('/api/plan/assets').set(auth).send(home)

    expect((await request(app).patch(`/api/plan/assets/${car.id}`).set(auth).send({ closed: true })).body.closed).toBe(true)
    expect((await request(app).get('/api/plan/assets').set(auth)).body.map((a: { name: string }) => a.name)).toEqual(['Home', 'Car'])
    expect((await request(app).patch(`/api/plan/assets/${car.id}`).set(auth).send({ closed: 'yes' })).body.error).toBe('Closed must be true or false')
    expect((await request(app).patch(`/api/plan/assets/${car.id}`).set(auth).send({ closed: false })).body.closed).toBe(false)
  })

  it('counts assets and loans in net worth', async () => {
    const app = createApp(config, fakeDependencies())
    await request(app).post('/api/plan/assets').set(auth).send({ ...home, date: `${currentMonth()}-01` })
    await request(app).post('/api/plan/assets').set(auth).send({ name: 'Mortgage', kind: 'OWE', valueCents: 20_000_000, date: `${currentMonth()}-01` })

    const response = await request(app).get('/api/plan/net-worth').set(auth)

    expect(response.body.months).toEqual([{ month: currentMonth(), assetsCents: 30_000_000, debtsCents: 20_000_000, netWorthCents: 10_000_000 }])
  })

  it.each([
    ['no name', { ...home, name: '' }, 'Name is required'],
    ['an unknown kind', { ...home, kind: 'MAYBE' }, 'Kind must be one of: OWN, OWE'],
    ['a value below zero', { ...home, valueCents: -1 }, 'Value must be a whole number of cents, zero or more'],
    ['a date that is not real', { ...home, date: '2026-02-30' }, 'Date is not a real date'],
  ])('rejects an asset with %s', async (_case, body, message) => {
    const app = createApp(config, fakeDependencies())

    const response = await request(app).post('/api/plan/assets').set(auth).send(body)

    expect(response.status).toBe(400)
    expect(response.body.error).toBe(message)
  })
})
