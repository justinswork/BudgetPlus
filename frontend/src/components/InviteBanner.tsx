import { useEffect, useState } from 'react'
import { Link } from 'react-router'
import { ApiError, apiGet, apiSend } from '../api/client'
import type { ReceivedInvite } from '../api/types'
import { useAuth } from '../auth/useAuth'
import './InviteBanner.css'

// Shown above every page when someone invited the signed-in user to share their budget, but the
// user already has a budget of their own: join theirs, or turn it down. (Someone signing in for
// the first time joins without being asked.)
export function InviteBanner() {
  const { getToken } = useAuth()
  const [invite, setInvite] = useState<ReceivedInvite | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    // Also lets the backend create the user's budget on their first visit
    getToken()
      .then((token) => apiGet<{ invite: ReceivedInvite | null }>('/sharing/received', token))
      .then((body) => setInvite(body.invite))
      .catch(() => {})
  }, [getToken])

  if (!invite) return null
  const from = invite.from ?? 'Someone'

  const answer = async (method: 'POST' | 'DELETE', path: string) => {
    setSaving(true)
    setError(null)
    try {
      await apiSend(method, path, await getToken())
      return true
    } catch (answerError) {
      setError(answerError instanceof ApiError ? answerError.message : 'That didn’t work. Please try again.')
      return false
    } finally {
      setSaving(false)
    }
  }

  const join = async () => {
    const question = invite.replacesYourBudget
      ? `Join ${from}’s budget? Your own budget and everything in it will be deleted. This can’t be undone.`
      : `Join ${from}’s budget? You’ll leave the budget you use now; the others who use it keep it.`
    if (!window.confirm(question)) return
    // Reload everything: every page now shows the other budget
    if (await answer('POST', '/sharing/received/accept')) window.location.assign('/')
  }

  const decline = async () => {
    if (await answer('DELETE', '/sharing/received')) setInvite(null)
  }

  return (
    <section className="invite-banner" aria-label="Invitation">
      <p>
        <strong>{from}</strong> invited you to share their budget.{' '}
        {invite.replacesYourBudget && (
          <>
            Joining deletes your own budget, so <Link to="/settings">export your data</Link> first if you want a copy.
          </>
        )}
      </p>
      <div className="invite-banner-actions">
        <button type="button" className="button button-primary" onClick={join} disabled={saving}>
          Join their budget
        </button>
        <button type="button" className="button" onClick={decline} disabled={saving}>
          No thanks
        </button>
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  )
}
