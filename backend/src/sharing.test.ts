import request from 'supertest'
import { describe, expect, it } from 'vitest'
import { createApp } from './app.ts'
import {
  ALREADY_INVITED,
  ALREADY_MEMBER,
  INVITED_ELSEWHERE,
  LAST_MEMBER,
  inviteProblem,
  normalizeEmail,
  requireEmail,
} from './sharing.ts'
import { createFakeSharingStore, fakeDependencies, OTHER_USER_TOKEN, otherUser, testUser, VALID_TOKEN, type StoredInvite } from './test/fakes.ts'

const config = { corsOrigin: 'http://localhost:5173' }

function setup(invites: StoredInvite[] = []) {
  const sharing = createFakeSharingStore(invites)
  const app = createApp(config, fakeDependencies({ sharing }))
  const as = (token: string) => ({
    get: (path: string) => request(app).get(path).set('Authorization', `Bearer ${token}`),
    post: (path: string, body?: object) => request(app).post(path).set('Authorization', `Bearer ${token}`).send(body),
    delete: (path: string) => request(app).delete(path).set('Authorization', `Bearer ${token}`),
  })
  return { sharing, me: as(VALID_TOKEN), other: as(OTHER_USER_TOKEN) }
}

const inviteFromOther = (email = testUser.email!): StoredInvite => ({
  id: '00000000-0000-0000-0000-0000000000f1',
  userId: otherUser.id,
  email,
  invitedBy: otherUser.email,
})

describe('sharing rules', () => {
  it('compares emails without case or spaces', () => {
    expect(normalizeEmail('  Jane.Doe@Gmail.COM ')).toBe('jane.doe@gmail.com')
  })

  it('accepts only email addresses', () => {
    expect(requireEmail(' Pat@Example.com')).toBe('pat@example.com')
    expect(() => requireEmail('')).toThrow('Email is required')
    expect(() => requireEmail(42)).toThrow('Email is required')
    expect(() => requireEmail('not an email')).toThrow('Enter an email address')
    expect(() => requireEmail('pat@example')).toThrow('Enter an email address')
  })

  it('refuses people who already use the budget or are already invited', () => {
    expect(inviteProblem('pat@example.com', ['Pat@Example.com'], null, 'budget-1')).toBe(ALREADY_MEMBER)
    expect(inviteProblem('pat@example.com', [null], { userId: 'budget-1' }, 'budget-1')).toBe(ALREADY_INVITED)
    expect(inviteProblem('pat@example.com', [], { userId: 'budget-2' }, 'budget-1')).toBe(INVITED_ELSEWHERE)
    expect(inviteProblem('pat@example.com', ['me@example.com'], null, 'budget-1')).toBeNull()
  })
})

describe('/api/sharing', () => {
  it('lists who uses the budget, marking you', async () => {
    const { me } = setup()

    const response = await me.get('/api/sharing')

    expect(response.status).toBe(200)
    expect(response.body).toEqual({ members: [{ id: testUser.loginId, email: testUser.email, you: true }], invites: [] })
  })

  it('invites an email, stored in lowercase', async () => {
    const { me, sharing } = setup()

    const response = await me.post('/api/sharing/invites', { email: ' Partner@Example.com ' })

    expect(response.status).toBe(201)
    expect(response.body).toEqual({ id: expect.any(String), email: 'partner@example.com' })
    expect(sharing.invites).toEqual([{ id: response.body.id, userId: testUser.id, email: 'partner@example.com', invitedBy: testUser.email }])
  })

  it('rejects an invalid email', async () => {
    const { me } = setup()

    const response = await me.post('/api/sharing/invites', { email: 'partner' })

    expect(response.status).toBe(400)
  })

  it('won’t invite yourself', async () => {
    const { me } = setup()

    const response = await me.post('/api/sharing/invites', { email: testUser.email })

    expect(response.status).toBe(409)
    expect(response.body).toEqual({ error: ALREADY_MEMBER })
  })

  it('cancels an invitation, but only on your own budget', async () => {
    const { me, other, sharing } = setup()
    const { body } = await me.post('/api/sharing/invites', { email: 'partner@example.com' })

    expect((await other.delete(`/api/sharing/invites/${body.id}`)).status).toBe(404)
    expect((await me.delete(`/api/sharing/invites/${body.id}`)).status).toBe(204)
    expect(sharing.invites).toEqual([])
  })

  it('won’t let the last person leave', async () => {
    const { me } = setup()

    const response = await me.delete(`/api/sharing/members/${testUser.loginId}`)

    expect(response.status).toBe(409)
    expect(response.body).toEqual({ error: LAST_MEMBER })
  })

  it('removes someone from the budget, but only from your own', async () => {
    const { me, other, sharing } = setup()
    sharing.logins.push({ id: '00000000-0000-0000-0000-0000000000a3', userId: testUser.id, email: 'partner@example.com' })

    expect((await other.delete('/api/sharing/members/00000000-0000-0000-0000-0000000000a3')).status).toBe(404)
    expect((await me.delete('/api/sharing/members/00000000-0000-0000-0000-0000000000a3')).status).toBe(204)
    expect(sharing.logins.filter((l) => l.userId === testUser.id)).toHaveLength(1)
  })

  describe('received invitations', () => {
    it('shows none when there isn’t one', async () => {
      const { me } = setup()

      const response = await me.get('/api/sharing/received')

      expect(response.status).toBe(200)
      expect(response.body).toEqual({ invite: null })
    })

    it('shows who invited you and that joining replaces your budget', async () => {
      const { me } = setup([inviteFromOther()])

      const response = await me.get('/api/sharing/received')

      expect(response.body).toEqual({ invite: { id: inviteFromOther().id, from: otherUser.email, replacesYourBudget: true } })
    })

    it('joins the other budget when accepted', async () => {
      const { me, sharing } = setup([inviteFromOther()])

      const response = await me.post('/api/sharing/received/accept')

      expect(response.status).toBe(204)
      expect(sharing.logins.find((l) => l.id === testUser.loginId)?.userId).toBe(otherUser.id)
      expect(sharing.invites).toEqual([])
    })

    it('turns an invitation down', async () => {
      const { me, sharing } = setup([inviteFromOther()])

      expect((await me.delete('/api/sharing/received')).status).toBe(204)
      expect(sharing.invites).toEqual([])
      expect((await me.post('/api/sharing/received/accept')).status).toBe(404)
    })
  })
})
