import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Account } from '../api/types'
import { AuthContext, type AuthState } from '../auth/authContext'
import { AccountsPage } from './AccountsPage'

let accounts: Account[]
let fetchMock: ReturnType<typeof vi.fn>

const checking: Account = { id: 'acct-1', name: 'Checking', type: 'BANK', startingBalanceCents: 500000, startDate: '2026-10-01', closed: false, parentAccountId: null, targetCents: null, targetDate: null, balanceCents: 724367 }
const card: Account = { id: 'acct-2', name: 'Amazon Card', type: 'CREDIT_CARD', startingBalanceCents: -20000, startDate: '2026-10-01', closed: false, parentAccountId: null, targetCents: null, targetDate: null, balanceCents: -24000 }
const fund: Account = { id: 'acct-3', name: 'Mortgage fund', type: 'FUND', startingBalanceCents: 0, startDate: '2026-10-01', closed: false, parentAccountId: null, targetCents: null, targetDate: null, balanceCents: -211230 }

// A small stand-in for the API: lists accounts, and answers changes the way the real one does
function fakeApi(url: string, init?: RequestInit): Response {
  const method = init?.method ?? 'GET'
  if (method === 'GET') return Response.json(accounts)
  if (method === 'DELETE' && url.endsWith(card.id)) {
    return Response.json({ error: 'This account has transactions. Move or delete them first.' }, { status: 409 })
  }
  if (method === 'DELETE') return new Response(null, { status: 204 })
  return Response.json({}, { status: method === 'POST' ? 201 : 200 })
}

function renderPage() {
  const auth: AuthState = {
    user: { email: 'test@example.com', displayName: 'Test User' },
    signInWithGoogle: vi.fn(),
    signOut: vi.fn(),
    getToken: vi.fn().mockResolvedValue('test-token'),
  }
  return render(
    <AuthContext.Provider value={auth}>
      <AccountsPage />
    </AuthContext.Provider>,
  )
}

const row = (name: string) => screen.getByText(name, { selector: '.account-name' }).closest('tr')!
const sent = (method: string) => {
  const call = fetchMock.mock.calls.find(([, init]) => init?.method === method)!
  return { url: call[0], body: call[1].body ? JSON.parse(String(call[1].body)) : undefined }
}

describe('AccountsPage', () => {
  beforeEach(() => {
    accounts = [checking, card, fund]
    fetchMock = vi.fn((url: string, init?: RequestInit) => Promise.resolve(fakeApi(url, init)))
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(window, 'confirm').mockReturnValue(true)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it('shows each account with its balance, a card as what you owe, and the total', async () => {
    renderPage()

    expect(await screen.findByText('Checking')).toBeInTheDocument()
    expect(row('Checking')).toHaveTextContent('Bank account')
    expect(row('Checking')).toHaveTextContent('$7,243.67')
    expect(row('Amazon Card')).toHaveTextContent('$240.00 owed')
    expect(row('Mortgage fund')).toHaveTextContent('-$2,112.30')
    expect(row('Mortgage fund')).toHaveTextContent('Oct 1, 2026')
    expect(screen.getByText('Total').closest('tr')).toHaveTextContent(`$${(7243.67 - 240 - 2112.3).toLocaleString('en-US', { minimumFractionDigits: 2 })}`)
  })

  it('suggests adding accounts when there are none', async () => {
    accounts = []
    renderPage()

    expect(await screen.findByText(/Add each place you keep money/)).toBeInTheDocument()
  })

  it("adds a credit card, sending what's owed as a negative balance", async () => {
    renderPage()
    await screen.findByText('Checking')

    const form = screen.getByRole('form', { name: 'Add an account' })
    fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Meijer Card' } })
    fireEvent.change(within(form).getByLabelText('Type'), { target: { value: 'CREDIT_CARD' } })
    fireEvent.change(within(form).getByLabelText('Amount owed'), { target: { value: '493.26' } })
    fireEvent.change(within(form).getByLabelText('On'), { target: { value: '2026-11-01' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Add account' }))

    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true))
    expect(sent('POST')).toEqual({
      url: '/api/accounts',
      body: { name: 'Meijer Card', type: 'CREDIT_CARD', startingBalanceCents: -49326, startDate: '2026-11-01' },
    })
  })

  it('asks for a name before adding', async () => {
    renderPage()
    await screen.findByText('Checking')

    fireEvent.click(screen.getByRole('button', { name: 'Add account' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('Give the account a name')
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false)
  })

  it('edits an account in place', async () => {
    renderPage()
    await screen.findByText('Checking')

    fireEvent.click(screen.getByRole('button', { name: 'Edit Amazon Card' }))
    const amount = screen.getByLabelText('Amount owed for Amazon Card')
    expect(amount).toHaveValue('200.00')
    fireEvent.change(amount, { target: { value: '150' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true))
    expect(sent('PATCH')).toEqual({
      url: `/api/accounts/${card.id}`,
      body: { name: 'Amazon Card', type: 'CREDIT_CARD', startingBalanceCents: -15000, startDate: '2026-10-01' },
    })
  })

  it('closes an account after confirming, mentioning what it still holds', async () => {
    renderPage()
    await screen.findByText('Checking')

    fireEvent.click(screen.getByRole('button', { name: 'Close Mortgage fund' }))

    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('It still has -$2,112.30.'))
    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true))
    expect(sent('PATCH')).toEqual({ url: `/api/accounts/${fund.id}`, body: { closed: true } })
  })

  it('lists closed accounts apart, leaving them out of the total, and reopens them', async () => {
    accounts = [checking, card, { ...fund, closed: true }]
    renderPage()
    await screen.findByText('Checking')

    const section = screen.getByRole('region', { name: 'Closed accounts' })
    expect(within(section).getByText('Mortgage fund')).toBeInTheDocument()
    expect(screen.getByText('Total').closest('tr')).toHaveTextContent('$7,003.67')

    fireEvent.click(within(section).getByRole('button', { name: 'Reopen Mortgage fund' }))

    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true))
    expect(sent('PATCH').body).toEqual({ closed: false })
  })

  it("says why an account with transactions can't be deleted", async () => {
    renderPage()
    await screen.findByText('Checking')

    fireEvent.click(screen.getByRole('button', { name: 'Delete Amazon Card' }))

    expect(await screen.findByRole('alert')).toHaveTextContent('This account has transactions. Move or delete them first.')
  })

  it("shows buckets under their bank account, with the bank's total and what's not in a bucket", async () => {
    const funMoney: Account = { ...fund, id: 'acct-4', name: 'Fun money', startingBalanceCents: 50000, balanceCents: 50000, parentAccountId: checking.id }
    accounts = [checking, card, funMoney]
    renderPage()
    await screen.findByText('Fun money')

    expect(row('Checking')).toHaveTextContent('$7,743.67') // $7,243.67 of its own plus the bucket's $500
    expect(row('Fun money')).toHaveClass('bucket-row')
    expect(screen.getByText('Not in a bucket').closest('tr')).toHaveTextContent('$7,243.67')
  })

  it('adds a bucket under a bank account, and only offers bank accounts and cards in the add form', async () => {
    renderPage()
    await screen.findByText('Checking')
    const types = within(screen.getByRole('form', { name: 'Add an account' })).getByLabelText('Type')
    expect(within(types).getAllByRole('option').map((o) => o.textContent)).toEqual(['Bank account', 'Credit card'])

    fireEvent.click(screen.getByRole('button', { name: '+ Add bucket to Checking' }))
    fireEvent.change(screen.getByLabelText('New bucket name in Checking'), { target: { value: 'Fun money' } })
    fireEvent.change(screen.getByLabelText('New bucket starting balance in Checking'), { target: { value: '500' } })
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))

    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(true))
    expect(sent('POST').body).toMatchObject({ name: 'Fun money', type: 'FUND', startingBalanceCents: 50000, parentAccountId: checking.id })
  })

  it('moves a bucket that is not in an account into a bank account', async () => {
    renderPage()
    await screen.findByText('Mortgage fund')

    fireEvent.click(screen.getByRole('button', { name: 'Edit Mortgage fund' }))
    fireEvent.change(screen.getByLabelText('Bank account for Mortgage fund'), { target: { value: checking.id } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    await vi.waitFor(() => expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(true))
    expect(sent('PATCH').body).toMatchObject({ parentAccountId: checking.id })
  })
})
