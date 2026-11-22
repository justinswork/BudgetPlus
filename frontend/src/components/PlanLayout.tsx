import { NavLink, Outlet } from 'react-router'
import './PageBand.css'

const tabs = [
  { to: '/plan/paycheck', label: 'Paycheck' },
  { to: '/plan/net-worth', label: 'Net worth' },
  { to: '/plan/forecast', label: 'Forecast' },
  { to: '/plan/goals', label: 'Goals' },
]

// The Plan tab: looking ahead (and back) beyond one month, with a tab for each tool
export function PlanLayout() {
  return (
    <>
      <div className="page-band">
        <h1>Plan</h1>
        <nav aria-label="Plan views" className="page-tabs">
          {tabs.map((tab) => (
            <NavLink key={tab.to} to={tab.to} className="page-tab">
              {tab.label}
            </NavLink>
          ))}
        </nav>
      </div>
      <Outlet />
    </>
  )
}
