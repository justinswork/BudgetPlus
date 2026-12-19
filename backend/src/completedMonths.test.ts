import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from './app.ts'
import { createFakeCompletedMonthStore, fakeDependencies, OTHER_USER_TOKEN, VALID_TOKEN } from './test/fakes.ts'

const config = { corsOrigin: 'http://localhost:5173' }

function setup() {
  const completedMonths = createFakeCompletedMonthStore()
  const app = createApp(config, fakeDependencies({ completedMonths }))
  const as = (token: string) => ({
    get: (path: string) => request(app).get(path).set('Authorization', `Bearer ${token}`),
    put: (path: string) => request(app).put(path).set('Authorization', `Bearer ${token}`),
    delete: (path: string) => request(app).delete(path).set('Authorization', `Bearer ${token}`),
  })
  return { me: as(VALID_TOKEN), other: as(OTHER_USER_TOKEN), app }
}

describe('/api/months/completed', () => {
  it('starts with no complete months', async () => {
    const { me } = setup()

    const response = await me.get('/api/months/completed')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ months: [] })
  })

  it('marks months complete and lists them oldest first', async () => {
    const { me } = setup()

    await me.put('/api/months/completed/2026-11')
    const response = await me.put('/api/months/completed/2019-03')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ months: ['2019-03', '2026-11'] })
    expect((await me.get('/api/months/completed')).body).toEqual({ months: ['2019-03', '2026-11'] })
  })

  it('marking a month twice keeps it once', async () => {
    const { me } = setup()

    await me.put('/api/months/completed/2026-11')
    const response = await me.put('/api/months/completed/2026-11')

    expect(response.body).toEqual({ months: ['2026-11'] })
  })

  it('unmarks a month, and unmarking one that is not complete changes nothing', async () => {
    const { me } = setup()
    await me.put('/api/months/completed/2026-10')
    await me.put('/api/months/completed/2026-11')

    const response = await me.delete('/api/months/completed/2026-10')
    const again = await me.delete('/api/months/completed/2026-10')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ months: ['2026-11'] })
    expect(again.body).toEqual({ months: ['2026-11'] })
  })

  it('keeps each budget’s complete months to itself', async () => {
    const { me, other } = setup()

    await me.put('/api/months/completed/2026-11')

    expect((await other.get('/api/months/completed')).body).toEqual({ months: [] })
  })

  it('rejects something that is not a month', async () => {
    const { me } = setup()

    for (const bad of ['2026-13', '2026-1', 'november', '2026-11-01']) {
      const response = await me.put(`/api/months/completed/${bad}`)
      expect(response.status).toBe(400)
      expect(response.body).toEqual({ error: 'Month must be a month like 2026-10' })
    }
  })

  it('needs sign-in', async () => {
    const { app } = setup()

    expect((await request(app).get('/api/months/completed')).status).toBe(401)
    expect((await request(app).put('/api/months/completed/2026-11')).status).toBe(401)
  })
})
