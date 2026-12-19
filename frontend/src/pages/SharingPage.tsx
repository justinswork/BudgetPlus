import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { ApiError, apiGet, apiSend } from '../api/client'
import type { Sharing } from '../api/types'
import { useAuth } from '../auth/useAuth'
import './SharingPage.css'

// Share budget: who signs in to this budget, inviting someone else (a partner) to it, and
// leaving it. Everyone who shares a budget sees and changes the same data.
export function SharingPage() {
  const { getToken } = useAuth()
  const [sharing, setSharing] = useState<Sharing | null>(null)
  const [email, setEmail] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  const fetchSharing = useCallback(async () => apiGet<Sharing>('/sharing', await getToken()), [getToken])

  useEffect(() => {
    let current = true
    fetchSharing()
      .then((loaded) => {
        if (current) setSharing(loaded)
      })
      .catch(() => {
        if (current) setError('Couldn’t load who shares this budget. Please refresh the page.')
      })
    return () => {
      current = false
    }
  }, [fetchSharing])

  // After a change
  const load = async () => setSharing(await fetchSharing())

  // Sends one change, then reloads. Returns whether it worked.
  const send = async (method: 'POST' | 'DELETE', path: string, body?: unknown) => {
    setSaving(true)
    setError(null)
    setNotice(null)
    try {
      await apiSend(method, path, await getToken(), body)
      return true
    } catch (sendError) {
      setError(sendError instanceof ApiError ? sendError.message : 'Saving failed. Please try again.')
      return false
    } finally {
      setSaving(false)
    }
  }

  const invite = async (event: FormEvent) => {
    event.preventDefault()
    const address = email.trim()
    if (!address) return setError('Enter the email of the Google account they sign in with.')
    if (await send('POST', '/sharing/invites', { email: address })) {
      setEmail('')
      setNotice(`Invited ${address}. Budget+ doesn’t send an email: ask them to sign in at ${window.location.origin} with that Google account.`)
      await load()
    }
  }

  const cancel = async (id: string, address: string) => {
    if (!window.confirm(`Cancel the invitation for ${address}?`)) return
    if (await send('DELETE', `/sharing/invites/${id}`)) await load()
  }

  const remove = async (id: string, address: string | null) => {
    if (!window.confirm(`Stop ${address ?? 'this person'} from using this budget? If they sign in again, they’ll start a budget of their own.`)) return
    if (await send('DELETE', `/sharing/members/${id}`)) await load()
  }

  const leave = async (id: string) => {
    if (!window.confirm('Leave this budget? You’ll no longer see its data, and the next time you sign in you’ll start a new, empty budget.')) return
    // Reloading signs in again, which starts the new budget
    if (await send('DELETE', `/sharing/members/${id}`)) window.location.assign('/')
  }

  const shared = (sharing?.members.length ?? 0) > 1

  return (
    <>
      <h1 className="page-title">Share budget</h1>
      <p className="page-intro">
        Invite someone, like a partner, to sign in with their own Google account and see the same budget. Everyone who shares it
        can change anything, and sees the others’ changes when they open or refresh a page.
      </p>

      <section className="card" aria-labelledby="members-heading">
        <h2 id="members-heading">Who uses this budget</h2>
        {!sharing ? (
          !error && <p className="muted">Loading…</p>
        ) : (
          <ul className="sharing-list">
            {sharing.members.map((member) => (
              <li key={member.id}>
                <span>
                  {member.email ?? 'Unknown email'}
                  {member.you && <span className="muted"> (you)</span>}
                </span>
                {shared &&
                  (member.you ? (
                    <button type="button" className="link-button" onClick={() => leave(member.id)} disabled={saving}>
                      Leave
                    </button>
                  ) : (
                    <button type="button" className="link-button" onClick={() => remove(member.id, member.email)} disabled={saving}>
                      Remove
                    </button>
                  ))}
              </li>
            ))}
            {sharing.invites.map((pending) => (
              <li key={pending.id}>
                <span>
                  {pending.email} <span className="muted">(invited, hasn’t signed in yet)</span>
                </span>
                <button type="button" className="link-button" onClick={() => cancel(pending.id, pending.email)} disabled={saving}>
                  Cancel invitation
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="card" aria-labelledby="invite-heading">
        <h2 id="invite-heading">Invite someone</h2>
        <p className="muted small">
          Enter the email of their Google account. When they sign in to Budget+ with it, they’ll see this budget.
        </p>
        <form className="form-row" onSubmit={invite} aria-label="Invite someone">
          <div className="field field-grow">
            <label htmlFor="invite-email">Email</label>
            <input
              id="invite-email"
              type="email"
              autoComplete="off"
              placeholder="e.g. partner@gmail.com"
              maxLength={254}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <button type="submit" className="button button-primary" disabled={saving}>
            Invite
          </button>
        </form>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="success" role="status">
            {notice}
          </p>
        )}
      </section>
    </>
  )
}
