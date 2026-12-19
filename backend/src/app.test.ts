import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from './app.ts'
import { fakeDependencies } from './test/fakes.ts'

const config = { corsOrigin: 'http://localhost:5173' }

describe('GET /api/health', () => {
  it('reports ok when the database is reachable', async () => {
    const app = createApp(config, fakeDependencies())

    const response = await request(app).get('/api/health')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ status: 'ok', database: 'ok' })
  })

  it('reports degraded when the database is unreachable', async () => {
    const app = createApp(config, fakeDependencies({ checkDatabase: async () => false }))

    const response = await request(app).get('/api/health')

    expect(response.status).toBe(503)
    expect(response.body).toEqual({ status: 'degraded', database: 'unavailable' })
  })
})

describe('error responses', () => {
  it('reject a body that is not valid JSON with a 400', async () => {
    const app = createApp(config, fakeDependencies())

    const response = await request(app).post('/api/health').set('Content-Type', 'application/json').send('{not json')

    expect(response.status).toBe(400)
    expect(response.body).toEqual({ error: 'Request body must be valid JSON' })
  })
})

describe('unknown API routes', () => {
  it('return 404 as JSON', async () => {
    const app = createApp(config, fakeDependencies())

    const response = await request(app).get('/api/does-not-exist')

    expect(response.status).toBe(404)
    expect(response.body).toEqual({ error: 'Not found' })
  })
})

describe('serving the built frontend', () => {
  function frontendBuild() {
    const dir = mkdtempSync(path.join(tmpdir(), 'budget-plus-frontend-'))
    mkdirSync(path.join(dir, 'assets'))
    writeFileSync(path.join(dir, 'index.html'), '<!doctype html><title>Budget+</title>')
    writeFileSync(path.join(dir, 'assets', 'index-abc123.js'), 'console.log("hi")')
    writeFileSync(path.join(dir, 'favicon.svg'), '<svg></svg>')
    return dir
  }

  it('is off unless a frontend folder is configured', async () => {
    const app = createApp(config, fakeDependencies())

    const response = await request(app).get('/')

    expect(response.status).toBe(404)
  })

  it('serves index.html at the root and for app paths, without caching it', async () => {
    const app = createApp({ ...config, frontendDir: frontendBuild() }, fakeDependencies())

    for (const url of ['/', '/plan', '/settings/sharing']) {
      const response = await request(app).get(url)

      expect(response.status).toBe(200)
      expect(response.type).toBe('text/html')
      expect(response.text).toContain('<title>Budget+</title>')
      expect(response.headers['cache-control']).toBe('no-cache')
    }
  })

  it('serves hashed assets with a long cache life', async () => {
    const app = createApp({ ...config, frontendDir: frontendBuild() }, fakeDependencies())

    const response = await request(app).get('/assets/index-abc123.js')

    expect(response.status).toBe(200)
    expect(response.headers['cache-control']).toContain('immutable')
  })

  it('serves other files from the build folder', async () => {
    const app = createApp({ ...config, frontendDir: frontendBuild() }, fakeDependencies())

    const response = await request(app).get('/favicon.svg')

    expect(response.status).toBe(200)
    expect(response.type).toBe('image/svg+xml')
  })

  it('answers 404 for a missing asset instead of sending the page', async () => {
    const app = createApp({ ...config, frontendDir: frontendBuild() }, fakeDependencies())

    const response = await request(app).get('/assets/index-old999.js')

    expect(response.status).toBe(404)
  })

  it('keeps unknown API routes as JSON 404s', async () => {
    const app = createApp({ ...config, frontendDir: frontendBuild() }, fakeDependencies())

    const response = await request(app).get('/api/does-not-exist')

    expect(response.status).toBe(404)
    expect(response.body).toEqual({ error: 'Not found' })
  })
})
