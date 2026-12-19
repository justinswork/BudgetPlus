import type { AuthenticatedUser } from './auth.ts'
import type { Database } from './db.ts'
import { ConflictError, ValidationError } from './errors.ts'

// Sharing a budget: more than one Google account can sign in to the same budget and see the same
// data. Someone already using the budget invites an email; whoever signs in with a verified Google
// account for that email joins it. Budget+ doesn't send the invitation: they're told to sign in.

// Someone who signs in to this budget
export type Member = { id: string; email: string | null; you: boolean }

// An invitation this budget sent that hasn't been used yet
export type SentInvite = { id: string; email: string }

export type Sharing = { members: Member[]; invites: SentInvite[] }

// An invitation to someone who already has a budget of their own
export type ReceivedInvite = {
  id: string
  // The email of whoever sent it
  from: string | null
  // Joining deletes their own budget, since nobody else signs in to it
  replacesYourBudget: boolean
}

export type SharingStore = {
  load: (user: AuthenticatedUser) => Promise<Sharing>
  invite: (user: AuthenticatedUser, email: string) => Promise<SentInvite>
  // false if there's no such invitation on this budget
  cancelInvite: (userId: string, inviteId: string) => Promise<boolean>
  // false if nobody with that login id uses this budget. Throws if they're the last one.
  removeMember: (userId: string, loginId: string) => Promise<boolean>
  received: (user: AuthenticatedUser) => Promise<ReceivedInvite | null>
  // false if there's no invitation for the user
  accept: (user: AuthenticatedUser) => Promise<boolean>
  decline: (user: AuthenticatedUser) => Promise<boolean>
}

export const ALREADY_MEMBER = 'That person already uses this budget'
export const ALREADY_INVITED = 'That email is already invited'
export const INVITED_ELSEWHERE = 'That email is already invited to another budget'
export const LAST_MEMBER = 'Nobody else uses this budget, so it can’t be left'
export const INVITE_NOT_FOUND = 'Invitation not found'
export const MEMBER_NOT_FOUND = 'That person doesn’t use this budget'

const MAX_EMAIL_LENGTH = 254

// Emails are compared without case or surrounding spaces
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase()
}

export function requireEmail(value: unknown): string {
  if (typeof value !== 'string') throw new ValidationError('Email is required')
  const email = normalizeEmail(value)
  if (email.length === 0) throw new ValidationError('Email is required')
  if (email.length > MAX_EMAIL_LENGTH || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new ValidationError('Enter an email address, like name@gmail.com')
  }
  return email
}

// Why `email` can't be invited to the budget `userId`, or null if it can. `existing` is the
// invitation that email already has, if any.
export function inviteProblem(
  email: string,
  memberEmails: (string | null)[],
  existing: { userId: string } | null,
  userId: string,
): string | null {
  if (memberEmails.some((m) => m !== null && normalizeEmail(m) === email)) return ALREADY_MEMBER
  if (existing) return existing.userId === userId ? ALREADY_INVITED : INVITED_ELSEWHERE
  return null
}

export const isUniqueViolation = (error: unknown) => (error as { code?: string })?.code === 'P2002'

// The invitation for the user's email, if Google verified it
const receivedEmail = (user: AuthenticatedUser) => (user.email && user.emailVerified ? normalizeEmail(user.email) : null)

export function createSharingStore(db: Database): SharingStore {
  return {
    load: async (user) => {
      const [logins, invites] = await Promise.all([
        db.login.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'asc' }, select: { id: true, email: true } }),
        db.invite.findMany({ where: { userId: user.id }, orderBy: { createdAt: 'asc' }, select: { id: true, email: true } }),
      ])
      return { members: logins.map((l) => ({ ...l, you: l.id === user.loginId })), invites }
    },

    invite: async (user, email) => {
      const [logins, existing] = await Promise.all([
        db.login.findMany({ where: { userId: user.id }, select: { email: true } }),
        db.invite.findUnique({ where: { email }, select: { userId: true } }),
      ])
      const problem = inviteProblem(
        email,
        logins.map((l) => l.email),
        existing,
        user.id,
      )
      if (problem) throw new ConflictError(problem)
      try {
        return await db.invite.create({ data: { userId: user.id, email, invitedBy: user.email }, select: { id: true, email: true } })
      } catch (error) {
        if (isUniqueViolation(error)) throw new ConflictError(INVITED_ELSEWHERE)
        throw error
      }
    },

    cancelInvite: async (userId, inviteId) => (await db.invite.deleteMany({ where: { id: inviteId, userId } })).count > 0,

    removeMember: (userId, loginId) =>
      db.$transaction(async (tx) => {
        const login = await tx.login.findFirst({ where: { id: loginId, userId }, select: { id: true } })
        if (!login) return false
        if ((await tx.login.count({ where: { userId } })) === 1) throw new ConflictError(LAST_MEMBER)
        // The next time they sign in, they start a budget of their own
        await tx.login.delete({ where: { id: login.id } })
        return true
      }),

    received: async (user) => {
      const email = receivedEmail(user)
      if (!email) return null
      const invite = await db.invite.findUnique({ where: { email } })
      if (!invite || invite.userId === user.id) return null
      const members = await db.login.count({ where: { userId: user.id } })
      return { id: invite.id, from: invite.invitedBy, replacesYourBudget: members === 1 }
    },

    accept: async (user) => {
      const email = receivedEmail(user)
      if (!email) return false
      return db.$transaction(async (tx) => {
        const invite = await tx.invite.findUnique({ where: { email } })
        if (!invite) return false
        await tx.invite.delete({ where: { id: invite.id } })
        if (invite.userId === user.id) return true
        await tx.login.update({ where: { id: user.loginId }, data: { userId: invite.userId } })
        if ((await tx.login.count({ where: { userId: user.id } })) === 0) {
          // Nobody signs in to their old budget anymore. Transactions go first: an account with
          // transactions can't be deleted.
          await tx.transaction.deleteMany({ where: { userId: user.id } })
          await tx.user.delete({ where: { id: user.id } })
        }
        return true
      })
    },

    decline: async (user) => {
      const email = receivedEmail(user)
      if (!email) return false
      return (await db.invite.deleteMany({ where: { email, NOT: { userId: user.id } } })).count > 0
    },
  }
}
