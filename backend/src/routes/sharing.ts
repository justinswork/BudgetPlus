import { Router } from 'express'
import { currentUser } from '../auth.ts'
import { NotFoundError } from '../errors.ts'
import { INVITE_NOT_FOUND, MEMBER_NOT_FOUND, requireEmail, type SharingStore } from '../sharing.ts'
import { requireIdParam, requireObject } from '../validation.ts'

// /api/sharing: who signs in to the signed-in user's budget, invitations it sent, and an invitation
// the user received to join someone else's.
export function createSharingRouter(store: SharingStore) {
  const router = Router()

  // GET /api/sharing: { members, invites }
  router.get('/', async (_req, res) => {
    res.json(await store.load(currentUser(res)))
  })

  // POST /api/sharing/invites { email }: invite someone to this budget
  router.post('/invites', async (req, res) => {
    const body = requireObject(req.body)
    res.status(201).json(await store.invite(currentUser(res), requireEmail(body.email)))
  })

  // DELETE /api/sharing/invites/:id: take back an invitation that hasn't been used
  router.delete('/invites/:id', async (req, res) => {
    const id = requireIdParam(req.params.id)
    if (!(await store.cancelInvite(currentUser(res).id, id))) throw new NotFoundError(INVITE_NOT_FOUND)
    res.status(204).end()
  })

  // DELETE /api/sharing/members/:id: stop someone signing in to this budget, or leave it (your own
  // id). The last one can't leave.
  router.delete('/members/:id', async (req, res) => {
    const id = requireIdParam(req.params.id)
    if (!(await store.removeMember(currentUser(res).id, id))) throw new NotFoundError(MEMBER_NOT_FOUND)
    res.status(204).end()
  })

  // GET /api/sharing/received: { invite } inviting the user to someone else's budget, or null
  router.get('/received', async (_req, res) => {
    res.json({ invite: await store.received(currentUser(res)) })
  })

  // POST /api/sharing/received/accept: join that budget. If nobody else signs in to the user's own
  // budget, it's deleted.
  router.post('/received/accept', async (_req, res) => {
    if (!(await store.accept(currentUser(res)))) throw new NotFoundError(INVITE_NOT_FOUND)
    res.status(204).end()
  })

  // DELETE /api/sharing/received: turn the invitation down
  router.delete('/received', async (_req, res) => {
    if (!(await store.decline(currentUser(res)))) throw new NotFoundError(INVITE_NOT_FOUND)
    res.status(204).end()
  })

  return router
}
