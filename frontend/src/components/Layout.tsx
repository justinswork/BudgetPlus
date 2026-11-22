import { useEffect } from 'react'
import { Link, NavLink, Outlet } from 'react-router'
import { apiGet } from '../api/client'
import { useAuth } from '../auth/useAuth'
import { UserMenu } from './UserMenu'

// Pages that aren't about one month. Budget+ itself opens the month view (Dashboard, Transactions, Bills).
const tabs = [
  { to: '/trends', label: 'Trends' },
  { to: '/plan', label: 'Plan' },
  { to: '/accounts', label: 'Accounts' },
  { to: '/budget-setup', label: 'Budget setup' },
]

// Header with the page tabs, shared by every signed-in page.
export function Layout() {
  const { getToken } = useAuth()

  useEffect(() => {
    // Lets the backend create the user's record on their first visit
    getToken()
      .then((token) => apiGet('/me', token))
      .catch(() => {})
  }, [getToken])

  return (
    <>
      <header className="site-header">
        <nav aria-label="Main" className="site-nav">
          <Link to="/" className="site-name">
            Budget<span className="site-plus">+</span>
          </Link>
          <div className="nav-tabs">
            {tabs.map((tab) => (
              <NavLink key={tab.to} to={tab.to} className="nav-tab">
                {tab.label}
              </NavLink>
            ))}
          </div>
          <UserMenu />
        </nav>
      </header>
      <main className="page">
        <Outlet />
      </main>
    </>
  )
}
