import { fireEvent, render, screen, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Account, Transaction } from '../api/types'
import { AuthContext, type AuthState } from '../auth/authContext'
import { monthOf, shiftMonth, today } from '../dates'
import { makeCategory } from '../test/factories'
import { ForecastPage } from './ForecastPage'

const thisMonth = monthOf(today())
const checking: Account = { id: 'checking', name: 'Checking', type: 'BANK', startingBalanceCents: 0, startDate: '2020-01-01', closed: false, parentAccountId: null, targetCents: null, targetDate: null, balanceCents: 300000 }
const visa: Account = { id: 'visa', name: 'Visa', type: 'CREDIT_CARD', startingBalanceCents: 0, startDate: '2020-01-01', closed: false, parentAccountId: null, targetCents: null, targetDate: null, balanceCents: 0 }
const rent = makeCategory({ id: 'rent', name: 'Rent', kind: 'BILL' })

let n = 0
const tx = (date: string, amountCents: number, fields: Partial<Transaction> = {}): Transaction => ({
  id: `t${n++}`,
  date,
  description: 'X',
  amountCents,
  categoryId: null,
  accountId: 'checking',
  transferAccountId: null,
  incomeSourceId: null,
  isOtherIncome: false,
  ...fields,
})
// Rent of $900 on the 28th for the last three months, so it's expected again next month
const transactions = [1, 2, 3].map((back) => tx(`${shiftMonth(thisMonth, -back)}-28`, 90000, { description: 'Landlord', categoryId: 'rent' }))

function renderPage(accounts = [checking, visa], rows = transactions) {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      if (url.startsWith('/api/transactions')) return Promise.resolve(Response.json(rows))
      if (url.startsWith('/api/accounts')) return Promise.resolve(Response.json(accounts))
      if (url.startsWith('/api/categories')) return Promise.resolve(Response.json([rent]))
      return Promise.resolve(Response.json([]))
    }),
  )
  const auth: AuthState = {
    user: { email: 'test@example.com', displayName: 'Test User' },
    signInWithGoogle: vi.fn(),
    signOut: vi.fn(),
    getToken: vi.fn().mockResolvedValue('test-token'),
  }
  return render(
    <AuthContext.Provider value={auth}>
      <ForecastPage />
    </AuthContext.Provider>,
  )
}

const timeline = () => screen.getByRole('region', { name: /Transactions through/ })

describe('ForecastPage', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('fills in the estimated bills up to the fast-forward date, with the balance after each', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '2 months' }))

    const row = within(timeline()).getAllByText('Landlord')[0].closest('tr')!
    expect(row).toHaveTextContent('Estimated')
    expect(row).toHaveTextContent('$900.00')
    expect(screen.getByRole('status')).toHaveTextContent('Every account stays at or above zero')
  })

  it('warns about an account that is already below zero', async () => {
    renderPage([{ ...checking, balanceCents: -5000 }, visa], [])

    expect(await screen.findByRole('list', { name: 'Warnings' })).toHaveTextContent('Checking is already below zero (-$50.00).')
  })

  it('warns when a what-if would take an account below zero, and starts over', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '2 months' }))
    const form = screen.getByRole('form', { name: 'Add a what-if transaction' })

    fireEvent.change(within(form).getByLabelText('Description'), { target: { value: 'TV' } })
    fireEvent.change(within(form).getByLabelText('Amount ($)'), { target: { value: '5000' } })
    fireEvent.click(within(form).getByRole('button', { name: 'Add' }))

    expect(await within(timeline()).findByText('TV')).toBeInTheDocument()
    expect(within(screen.getByRole('list', { name: 'Warnings' })).getByRole('listitem')).toHaveTextContent(/Checking would drop to -\$/)

    fireEvent.click(screen.getByRole('button', { name: 'Start over' }))

    expect(within(timeline()).queryByText('TV')).not.toBeInTheDocument()
  })

  it('removes an estimate from the sandbox', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '2 months' }))
    const before = within(timeline()).getAllByText('Landlord').length

    fireEvent.click(within(timeline()).getAllByRole('button', { name: /^Remove Landlord/ })[0])

    expect(within(timeline()).queryAllByText('Landlord').length).toBe(before - 1)
  })

  it('changes an estimate into a what-if', async () => {
    renderPage()
    fireEvent.click(await screen.findByRole('button', { name: '2 months' }))

    fireEvent.click(within(timeline()).getAllByRole('button', { name: /^Change Landlord/ })[0])
    fireEvent.change(screen.getByLabelText('Amount for Landlord'), { target: { value: '950' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))

    const changed = (await within(timeline()).findByText('$950.00')).closest('tr')!
    expect(changed).toHaveTextContent('What if')
  })
})
