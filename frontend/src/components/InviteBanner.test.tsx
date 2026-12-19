import { fireEvent, render, screen } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ReceivedInvite } from '../api/types'
import { AuthContext, type AuthState } from '../auth/authContext'
import { InviteBanner } from './InviteBanner'

function renderBanner(invite: ReceivedInvite | null) {
  const fetchMock = vi.fn((url: string) =>
    Promise.resolve(url === '/api/sharing/received' ? Response.json({ invite }) : new Response(null, { status: 204 })),
  )
  vi.stubGlobal('fetch', fetchMock)
  const auth: AuthState = {
    user: { email: 'me@example.com', displayName: 'Me' },
    signInWithGoogle: vi.fn(),
    signOut: vi.fn(),
    getToken: vi.fn().mockResolvedValue('test-token'),
  }
  render(
    <MemoryRouter>
      <AuthContext.Provider value={auth}>
        <InviteBanner />
      </AuthContext.Provider>
    </MemoryRouter>,
  )
  return fetchMock
}

const invite: ReceivedInvite = { id: 'invite-1', from: 'partner@example.com', replacesYourBudget: true }

describe('InviteBanner', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('shows nothing without an invitation', async () => {
    const fetchMock = renderBanner(null)

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.queryByRole('region', { name: 'Invitation' })).not.toBeInTheDocument()
  })

  it('warns that joining deletes your own budget', async () => {
    renderBanner(invite)

    expect(await screen.findByText(/invited you to share their budget/)).toHaveTextContent('partner@example.com invited you')
    expect(screen.getByText(/Joining deletes your own budget/)).toBeInTheDocument()
  })

  it('does nothing if joining isn’t confirmed', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    const fetchMock = renderBanner(invite)

    fireEvent.click(await screen.findByRole('button', { name: 'Join their budget' }))

    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('will be deleted'))
    expect(fetchMock).not.toHaveBeenCalledWith('/api/sharing/received/accept', expect.anything())
  })

  it('goes away when turned down', async () => {
    const fetchMock = renderBanner(invite)

    fireEvent.click(await screen.findByRole('button', { name: 'No thanks' }))

    await vi.waitFor(() => expect(screen.queryByRole('button', { name: 'No thanks' })).not.toBeInTheDocument())
    expect(fetchMock).toHaveBeenCalledWith('/api/sharing/received', expect.objectContaining({ method: 'DELETE' }))
  })
})
