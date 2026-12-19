import { fireEvent, render, screen, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Sharing } from '../api/types'
import { AuthContext, type AuthState } from '../auth/authContext'
import { SharingPage } from './SharingPage'

const justMe: Sharing = { members: [{ id: 'login-1', email: 'me@example.com', you: true }], invites: [] }

// Answers GET /api/sharing with `states` in turn (the page reloads after each change) and
// anything else with `reply`
function renderSharing(states: Sharing[], reply: (url: string, init?: RequestInit) => Response = () => new Response(null, { status: 204 })) {
  let loads = 0
  const fetchMock = vi.fn((url: string, init?: RequestInit) =>
    Promise.resolve(url === '/api/sharing' ? Response.json(states[Math.min(loads++, states.length - 1)]) : reply(url, init)),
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
        <SharingPage />
      </AuthContext.Provider>
    </MemoryRouter>,
  )
  return fetchMock
}

describe('SharingPage', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('lists who uses the budget, without a Leave button when you’re the only one', async () => {
    renderSharing([justMe])

    expect(await screen.findByText('me@example.com')).toBeInTheDocument()
    expect(screen.getByText('(you)')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Leave' })).not.toBeInTheDocument()
  })

  it('invites an email and says how they get in', async () => {
    const invited: Sharing = { ...justMe, invites: [{ id: 'invite-1', email: 'partner@example.com' }] }
    const fetchMock = renderSharing([justMe, invited], () => Response.json({ id: 'invite-1', email: 'partner@example.com' }, { status: 201 }))
    await screen.findByText('me@example.com')

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'partner@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Invite' }))

    expect(await screen.findByRole('status')).toHaveTextContent('ask them to sign in')
    expect(fetchMock).toHaveBeenCalledWith('/api/sharing/invites', expect.objectContaining({ method: 'POST', body: JSON.stringify({ email: 'partner@example.com' }) }))
    expect(screen.getByText('partner@example.com')).toBeInTheDocument()
    expect(screen.getByLabelText('Email')).toHaveValue('')
  })

  it('shows why an invitation was refused', async () => {
    renderSharing([justMe], () => Response.json({ error: 'That email is already invited to another budget' }, { status: 409 }))
    await screen.findByText('me@example.com')

    fireEvent.change(screen.getByLabelText('Email'), { target: { value: 'partner@example.com' } })
    fireEvent.click(screen.getByRole('button', { name: 'Invite' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('already invited to another budget')
  })

  it('removes someone after confirming', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    const two: Sharing = { members: [...justMe.members, { id: 'login-2', email: 'partner@example.com', you: false }], invites: [] }
    const fetchMock = renderSharing([two, justMe])
    const partner = (await screen.findByText('partner@example.com')).closest('li')!

    fireEvent.click(within(partner).getByRole('button', { name: 'Remove' }))

    expect(await screen.findByText('me@example.com')).toBeInTheDocument()
    await vi.waitFor(() => expect(screen.queryByText('partner@example.com')).not.toBeInTheDocument())
    expect(fetchMock).toHaveBeenCalledWith('/api/sharing/members/login-2', expect.objectContaining({ method: 'DELETE' }))
  })
})
