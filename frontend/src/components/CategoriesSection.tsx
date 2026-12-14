import { useEffect, useState, type FormEvent } from 'react'
import { apiGet, apiSend } from '../api/client'
import type { Category, CategoryChanges, CategoryKind } from '../api/types'
import { useAuth } from '../auth/useAuth'
import {
  budgetErrors,
  changedBudgetFields,
  effectiveBudgetType,
  EMPTY_BUDGET_VALUES,
  percentTotal,
  readBudgetValues,
  type BudgetFormValues,
} from '../budgetForm'
import { describeBudget, formatLongDate } from '../budgetText'
import { useLiveErrors } from '../useLiveErrors'
import { BudgetInputs } from './BudgetInputs'
import { HelpTip } from './HelpTip'
import { PercentSlider } from './PercentSlider'
import { EditCategoryRow } from './EditCategoryRow'
import { formatMonth, monthOf, today } from '../dates'

const KIND_LABELS: Record<CategoryKind, string> = { BILL: 'Bill', EXPENSE: 'Expense' }

// The user's categories and their budgets: add, edit in place, and delete.
// Budget setup is always for this month: changes start now, so past months keep their budgets
const thisMonth = monthOf(today())

export function CategoriesSection() {
  const { getToken } = useAuth()
  const [categories, setCategories] = useState<Category[] | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  // Bumped after a change, so the list reloads
  const [version, setVersion] = useState(0)

  const [name, setName] = useState('')
  const [kind, setKind] = useState<CategoryKind>('EXPENSE')
  const [budget, setBudget] = useState(EMPTY_BUDGET_VALUES)
  const [adding, setAdding] = useState(false)

  useEffect(() => {
    let current = true
    getToken()
      .then((token) => apiGet<Category[]>(`/categories?month=${thisMonth}`, token))
      .then((loaded) => {
        if (!current) return
        setCategories(loaded)
        setLoadError(null)
      })
      .catch(() => {
        if (current) setLoadError("Couldn't load your categories. Please refresh the page.")
      })
    return () => {
      current = false
    }
  }, [getToken, version])

  // Only one category can be the remainder
  const remainder = categories?.find((c) => c.budgetType === 'REMAINDER')

  const addErrors = useLiveErrors({
    name: name.trim() ? undefined : 'Enter a name.',
    ...budgetErrors(kind, budget, percentTotal(categories ?? [])),
  })

  const changeBudget = (next: BudgetFormValues) => {
    addErrors.touch(...changedBudgetFields(budget, next))
    setBudget(next)
  }

  const add = async (event: FormEvent) => {
    event.preventDefault()
    if (!addErrors.trySubmit()) return
    setAdding(true)
    try {
      await apiSend('POST', '/categories', await getToken(), { name: name.trim(), kind, ...readBudgetValues(kind, budget), month: thisMonth })
      setName('')
      setBudget(EMPTY_BUDGET_VALUES)
      addErrors.reset()
      setVersion((v) => v + 1)
    } catch (error) {
      addErrors.setServerError(error instanceof Error ? error.message : 'Adding failed. Please try again.')
    } finally {
      setAdding(false)
    }
  }

  const update = async (id: string, changes: CategoryChanges) => {
    await apiSend('PATCH', `/categories/${id}`, await getToken(), { ...changes, month: thisMonth })
    setEditingId(null)
    setVersion((v) => v + 1)
  }

  const remove = async (category: Category) => {
    // Removes it from this month on; earlier months keep it and its transactions
    const confirmed = window.confirm(`Remove "${category.name}" from ${formatMonth(thisMonth)} on? Earlier months keep it.`)
    if (!confirmed) return
    try {
      await apiSend('DELETE', `/categories/${category.id}?month=${thisMonth}`, await getToken())
      setVersion((v) => v + 1)
    } catch {
      setLoadError("Couldn't delete that category. Please try again.")
    }
  }

  return (
    <section className="card" aria-labelledby="categories-heading">
      <h2 id="categories-heading">Categories</h2>

      <form className="form-row" onSubmit={add} aria-label="Add a category">
        <div className="field field-grow">
          <label htmlFor="new-category-name">Name</label>
          <input
            id="new-category-name"
            placeholder="e.g. Groceries"
            maxLength={100}
            value={name}
            onChange={(e) => {
              addErrors.touch('name')
              setName(e.target.value)
            }}
          />
        </div>
        <div className="field">
          <div className="label-with-help">
            <label htmlFor="new-category-kind">Kind</label>
            <HelpTip label="What are bills and expenses?">
              <ul className="help-tip-list">
                <li>
                  <strong>Bill:</strong> costs what it costs, like rent or electric. It's compared to an estimate and
                  always shown neutrally.
                </li>
                <li>
                  <strong>Expense:</strong> spending you choose, like groceries or eating out. It has a limit and shows
                  green when under it and red when over.
                </li>
              </ul>
            </HelpTip>
          </div>
          <select
            id="new-category-kind"
            title={budget.budgetType === 'REMAINDER' ? 'The remainder is always an expense' : undefined}
            disabled={budget.budgetType === 'REMAINDER'}
            value={kind}
            onChange={(e) => {
              addErrors.touch()
              setKind(e.target.value as CategoryKind)
            }}
          >
            <option value="EXPENSE">Expense</option>
            <option value="BILL">Bill</option>
          </select>
        </div>
        <BudgetInputs
          kind={kind}
          values={budget}
          onChange={changeBudget}
          layout="form"
          labelSuffix="new-category"
          remainderTaken={remainder !== undefined}
        />
        <button type="submit" className="button button-primary" disabled={adding}>
          Add
        </button>
        {effectiveBudgetType(kind, budget) === 'PERCENT_OF_INCOME' && (
          <div className="form-row-full">
            <PercentSlider
              otherTotal={percentTotal(categories ?? [])}
              value={budget.percent}
              onChange={(percent) => changeBudget({ ...budget, percent })}
              label="Percent of income slider for new-category"
            />
          </div>
        )}
      </form>
      {addErrors.error && (
        <p className="error" role="alert">
          {addErrors.error}
        </p>
      )}

      {loadError && (
        <p className="error" role="alert">
          {loadError}
        </p>
      )}

      {categories === null ? (
        !loadError && <p className="muted">Loading…</p>
      ) : categories.length === 0 ? (
        <p className="muted">No categories yet. Add your bills (rent, electric) and expenses (groceries, gas).</p>
      ) : (
        <div className="table-scroll">
          <table className="table table-navy table-compact table-stack">
            <thead>
              <tr>
                <th scope="col">Name</th>
                <th scope="col">Kind</th>
                <th scope="col">Budget</th>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {categories.map((category) =>
                category.id === editingId ? (
                  <EditCategoryRow
                    key={category.id}
                    category={category}
                    remainderTaken={remainder !== undefined && remainder.id !== category.id}
                    otherPercentTotal={percentTotal(categories, category.id)}
                    onSave={(changes) => update(category.id, changes)}
                    onCancel={() => setEditingId(null)}
                  />
                ) : (
                  <tr key={category.id}>
                    <td>{category.name}</td>
                    <td>
                      <span className={`badge badge-${category.kind.toLowerCase()}`}>{KIND_LABELS[category.kind]}</span>
                    </td>
                    <td>
                      {describeBudget(category) ?? <span className="muted">Not set</span>}
                      {category.nextDueDate && (
                        <div className="muted small">Next due {formatLongDate(category.nextDueDate)}</div>
                      )}
                    </td>
                    <td className="row-actions">
                      <button
                        type="button"
                        className="link-button"
                        aria-label={`Edit ${category.name}`}
                        onClick={() => setEditingId(category.id)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="link-button"
                        aria-label={`Delete ${category.name}`}
                        onClick={() => remove(category)}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ),
              )}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
