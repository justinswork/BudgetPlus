import type { AuthenticatedUser, FindOrCreateUser, FirebaseIdentity } from './auth.ts'
import type { Database } from './db.ts'
import { isUniqueViolation, normalizeEmail } from './sharing.ts'

type LoginRow = { id: string; userId: string; email: string | null }

const toUser = (login: LoginRow, identity: FirebaseIdentity): AuthenticatedUser => ({
  id: login.userId,
  loginId: login.id,
  firebaseUid: identity.uid,
  email: login.email,
  emailVerified: identity.emailVerified === true,
})

// Finds the budget a person signs in to. The first time, they join the budget their verified email
// was invited to, or else start a new one of their own. Keeps the stored email in sync with Firebase.
export function createFindOrCreateUser(db: Database): FindOrCreateUser {
  const find = async (identity: FirebaseIdentity) => {
    const login = await db.login.findUnique({ where: { firebaseUid: identity.uid } })
    if (!login) return null
    const email = identity.email ?? null
    if (login.email !== email) await db.login.update({ where: { id: login.id }, data: { email } })
    return toUser({ ...login, email }, identity)
  }

  const create = (identity: FirebaseIdentity) =>
    db.$transaction(async (tx) => {
      const email = identity.email ?? null
      const invite = email && identity.emailVerified ? await tx.invite.findUnique({ where: { email: normalizeEmail(email) } }) : null
      let userId: string
      if (invite) {
        await tx.invite.delete({ where: { id: invite.id } })
        userId = invite.userId
      } else {
        userId = (await tx.user.create({ data: {}, select: { id: true } })).id
      }
      const login = await tx.login.create({ data: { firebaseUid: identity.uid, email, userId } })
      return toUser(login, identity)
    })

  return async (identity) => {
    const found = await find(identity)
    if (found) return found
    try {
      return await create(identity)
    } catch (error) {
      // The first page load sends several requests at once; another one created the login first
      if (!isUniqueViolation(error)) throw error
      const created = await find(identity)
      if (!created) throw error
      return created
    }
  }
}
