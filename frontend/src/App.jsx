import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Activity,
  AlertCircle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  IndianRupee,
  Loader2,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  TrendingUp,
  Users,
  Wallet,
  X,
} from 'lucide-react'

const API = (import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000').replace(/\/$/, '')

const inrFormatter = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
})

function money(value) {
  const num = Number(value ?? 0)
  return inrFormatter.format(Number.isFinite(num) ? num : 0)
}

function toPaise(value) {
  const str = String(value ?? '').trim()
  if (!str) return null
  if (!/^\d+(\.\d{1,2})?$/.test(str)) return null
  const [rupees, paise = ''] = str.split('.')
  return Number(rupees) * 100 + Number(paise.padEnd(2, '0'))
}

function formatDateTime(iso) {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  return date.toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  })
}

function extractErrorMessage(data, fallback) {
  if (!data) return fallback
  if (typeof data.detail === 'string' && data.detail.trim()) return data.detail
  if (Array.isArray(data.detail) && data.detail.length > 0) {
    return data.detail
      .map(err => {
        const msg = err?.msg || 'Invalid value'
        return msg.replace(/^Value error,\s*/i, '')
      })
      .join('; ')
  }
  if (typeof data.message === 'string' && data.message.trim()) return data.message
  return fallback
}

async function request(path, options = {}) {
  let response
  try {
    response = await fetch(`${API}${path}`, {
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    })
  } catch {
    throw new Error(`Cannot reach SmartLedger API at ${API}. Make sure the backend server is running.`)
  }
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    throw new Error(extractErrorMessage(data, `Request failed (${response.status})`))
  }
  return data
}

export default function App() {
  const [activeView, setActiveView] = useState('overview')
  const [customers, setCustomers] = useState([])
  const [dashboard, setDashboard] = useState(null)
  const [recentTx, setRecentTx] = useState([])
  const [selectedId, setSelectedId] = useState(null)
  const [transactions, setTransactions] = useState([])
  const [search, setSearch] = useState('')
  const [balanceFilter, setBalanceFilter] = useState('all')

  const [loading, setLoading] = useState(true)
  const [ledgerLoading, setLedgerLoading] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [busy, setBusy] = useState(false)

  const [error, setError] = useState('')
  const [formError, setFormError] = useState('')
  const [toast, setToast] = useState('')

  const [showCustomer, setShowCustomer] = useState(false)
  const [showEntry, setShowEntry] = useState(false)

  const [customerForm, setCustomerForm] = useState({ name: '', phone: '' })
  const [entryForm, setEntryForm] = useState({ transaction_type: 'CREDIT', amount: '', note: '' })

  const toastTimer = useRef(null)
  const ledgerReqId = useRef(0)
  const showToast = useCallback((message) => {
    setToast(message)
    if (toastTimer.current) clearTimeout(toastTimer.current)
    toastTimer.current = setTimeout(() => setToast(''), 3600)
  }, [])

  useEffect(() => {
    return () => {
      if (toastTimer.current) clearTimeout(toastTimer.current)
    }
  }, [])

  const selected = useMemo(
    () => customers.find(c => c.id === selectedId) || null,
    [customers, selectedId]
  )

  const loadLedger = useCallback(async (customerId) => {
    const reqId = ++ledgerReqId.current
    setLedgerLoading(true)
    try {
      const txList = await request(`/customers/${customerId}/transactions`)
      if (reqId === ledgerReqId.current) {
        setTransactions(txList)
      }
    } catch (err) {
      if (reqId === ledgerReqId.current) {
        setError(err.message)
        setTransactions([])
      }
    } finally {
      if (reqId === ledgerReqId.current) {
        setLedgerLoading(false)
      }
    }
  }, [])

  const refreshAll = useCallback(async ({ targetCustomerId = undefined, isInitial = false } = {}) => {
    if (isInitial) setLoading(true)
    else setRefreshing(true)

    try {
      const [people, summary, recent] = await Promise.all([
        request('/customers'),
        request('/dashboard'),
        request('/transactions?limit=8'),
      ])
      setCustomers(people)
      setDashboard(summary)
      setRecentTx(recent)
      setError('')

      const idToLoad = targetCustomerId !== undefined ? targetCustomerId : selectedId
      if (idToLoad && people.some(p => p.id === idToLoad)) {
        setSelectedId(idToLoad)
        await loadLedger(idToLoad)
      } else if (people.length > 0) {
        const fallbackId = people[0].id
        setSelectedId(fallbackId)
        await loadLedger(fallbackId)
      } else {
        setSelectedId(null)
        setTransactions([])
      }
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [selectedId, loadLedger])

  useEffect(() => {
    refreshAll({ isInitial: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  async function openCustomer(customerOrId) {
    const id = typeof customerOrId === 'number' ? customerOrId : customerOrId.id
    setSelectedId(id)
    setError('')
    await loadLedger(id)
  }

  function openCustomerModal() {
    setFormError('')
    setCustomerForm({ name: '', phone: '' })
    setShowCustomer(true)
  }

  function openEntryModal(type = 'CREDIT') {
    if (!selected) return
    setFormError('')
    setEntryForm({ transaction_type: type, amount: '', note: '' })
    setShowEntry(true)
  }

  async function addCustomer(event) {
    event.preventDefault()
    const cleanName = customerForm.name.trim()
    const cleanPhone = customerForm.phone.trim()
    if (!cleanName) {
      setFormError('Please enter a customer name.')
      return
    }
    if (cleanPhone && (!/^[+\d\s\-()]{5,30}$/.test(cleanPhone) || (cleanPhone.match(/\d/g) || []).length < 5)) {
      setFormError('Phone number should be 5–30 characters with at least 5 digits, using only digits, spaces, +, -, or parentheses.')
      return
    }

    setBusy(true)
    setFormError('')
    try {
      const created = await request('/customers', {
        method: 'POST',
        body: JSON.stringify({
          name: cleanName,
          phone: cleanPhone || null,
        }),
      })
      setCustomerForm({ name: '', phone: '' })
      setShowCustomer(false)
      showToast(`Added ${created.name} to your ledger.`)
      await refreshAll({ targetCustomerId: created.id })
    } catch (err) {
      setFormError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const enteredPaise = toPaise(entryForm.amount)
  const selectedBalancePaise = selected ? (toPaise(selected.balance) ?? 0) : 0
  const isOverpayment =
    entryForm.transaction_type === 'PAYMENT' &&
    enteredPaise !== null &&
    enteredPaise > selectedBalancePaise
  const projectedBalancePaise =
    enteredPaise === null
      ? selectedBalancePaise
      : entryForm.transaction_type === 'CREDIT'
        ? selectedBalancePaise + enteredPaise
        : selectedBalancePaise - enteredPaise

  async function addEntry(event) {
    event.preventDefault()
    if (!selected) return

    const amountStr = String(entryForm.amount).trim()
    const paise = toPaise(amountStr)
    if (paise === null || paise <= 0) {
      setFormError('Enter a valid amount greater than 0 (up to 2 decimal places).')
      return
    }
    if (entryForm.transaction_type === 'PAYMENT' && paise > selectedBalancePaise) {
      setFormError(`Payment cannot exceed the outstanding balance of ${money(selected.balance)}.`)
      return
    }

    setBusy(true)
    setFormError('')
    try {
      await request(`/customers/${selected.id}/transactions`, {
        method: 'POST',
        body: JSON.stringify({
          transaction_type: entryForm.transaction_type,
          amount: amountStr,
          note: entryForm.note.trim() || null,
        }),
      })
      const label = entryForm.transaction_type === 'CREDIT' ? 'Credit' : 'Payment'
      setEntryForm({ transaction_type: 'CREDIT', amount: '', note: '' })
      setShowEntry(false)
      showToast(`${label} of ${money(amountStr)} recorded for ${selected.name}.`)
      await refreshAll({ targetCustomerId: selected.id })
    } catch (err) {
      setFormError(err.message)
    } finally {
      setBusy(false)
    }
  }

  const filteredCustomers = useMemo(() => {
    const q = search.trim().toLowerCase()
    return customers.filter(c => {
      const matchesSearch =
        !q ||
        c.name.toLowerCase().includes(q) ||
        (c.phone || '').toLowerCase().includes(q)
      if (!matchesSearch) return false
      const balPaise = toPaise(c.balance) ?? 0
      if (balanceFilter === 'owing') return balPaise > 0
      if (balanceFilter === 'settled') return balPaise <= 0
      return true
    })
  }, [customers, search, balanceFilter])

  const owingCount = useMemo(
    () => customers.filter(c => (toPaise(c.balance) ?? 0) > 0).length,
    [customers]
  )

  return (
    <div className="app-shell">
      <aside className="sidebar" aria-label="Primary navigation">
        <div className="brand">
          <div className="brand-mark">
            <Wallet size={20} />
          </div>
          <div>
            <span className="brand-name">smartledger</span>
            <small className="brand-tag">Credit &amp; Payment Book</small>
          </div>
        </div>

        <div className="side-label">WORKSPACE</div>
        <nav className="side-nav">
          <button
            type="button"
            className={`side-link ${activeView === 'overview' ? 'active' : ''}`}
            onClick={() => setActiveView('overview')}
          >
            <Activity size={17} /> Overview
          </button>
          <button
            type="button"
            className={`side-link ${activeView === 'customers' ? 'active' : ''}`}
            onClick={() => setActiveView('customers')}
          >
            <Users size={17} /> Customers
            <span className="side-badge">{customers.length}</span>
          </button>
        </nav>

        <div className="sidebar-note">
          <ShieldAlert size={16} />
          <p>Payments are manually recorded by you and are not bank- or UPI-verified.</p>
        </div>

        <div className="sidebar-bottom">
          <div className="avatar">SL</div>
          <div>
            <b>Small business</b>
            <small>Local SQLite ledger</small>
          </div>
        </div>
      </aside>

      <main className="main">
        <header className="topbar">
          <div>
            <span className="eyebrow">
              WORKSPACE / {activeView === 'overview' ? 'OVERVIEW' : 'CUSTOMERS'}
            </span>
            <h1>{activeView === 'overview' ? 'Payment overview' : 'Customer directory'}</h1>
          </div>
          <div className="topbar-actions">
            <button
              type="button"
              className="secondary-btn icon-text"
              onClick={() => refreshAll()}
              disabled={refreshing || loading}
              aria-label="Refresh ledger data"
            >
              <RefreshCw size={15} className={refreshing ? 'spin' : ''} />
              <span className="hide-xs">Refresh</span>
            </button>
            <button type="button" className="primary" onClick={openCustomerModal}>
              <Plus size={17} /> Add customer
            </button>
          </div>
        </header>

        {error && (
          <div className="alert error" role="alert">
            <div className="alert-body">
              <AlertCircle size={17} />
              <span>{error}</span>
            </div>
            <div className="alert-actions">
              <button type="button" className="link-btn" onClick={() => refreshAll()}>
                Retry
              </button>
              <button
                type="button"
                className="icon-button"
                onClick={() => setError('')}
                aria-label="Dismiss error"
              >
                <X size={15} />
              </button>
            </div>
          </div>
        )}

        {toast && (
          <div className="toast" role="status" aria-live="polite">
            <CheckCircle2 size={17} />
            <span>{toast}</span>
            <button
              type="button"
              className="icon-button"
              onClick={() => setToast('')}
              aria-label="Dismiss notification"
            >
              <X size={14} />
            </button>
          </div>
        )}

        {activeView === 'overview' && (
          <section className="stats" aria-label="Dashboard summary">
            <Stat
              icon={<Wallet size={18} />}
              label="Total outstanding"
              value={loading ? '—' : money(dashboard?.outstanding)}
              tone="purple"
              note={`${owingCount} customer${owingCount === 1 ? '' : 's'} with balance due`}
            />
            <Stat
              icon={<ArrowDownLeft size={18} />}
              label="Total collected"
              value={loading ? '—' : money(dashboard?.total_collected)}
              tone="green"
              note="Payments recorded manually"
            />
            <Stat
              icon={<TrendingUp size={18} />}
              label="Total credit given"
              value={loading ? '—' : money(dashboard?.total_credit)}
              tone="amber"
              note="All recorded credit entries"
            />
            <Stat
              icon={<Users size={18} />}
              label="Total customers"
              value={loading ? '—' : (dashboard?.customer_count ?? 0)}
              tone="blue"
              note="Active accounts in ledger"
            />
          </section>
        )}

        <section className="content-grid">
          <div className="panel customer-panel">
            <div className="panel-head">
              <div>
                <h2>Customers</h2>
                <p>Search and select a customer to manage their ledger</p>
              </div>
              <span className="count">{customers.length} total</span>
            </div>

            <div className="search-wrap">
              <div className="search">
                <Search size={16} />
                <input
                  value={search}
                  onChange={e => setSearch(e.target.value)}
                  placeholder="Search by name or phone…"
                  aria-label="Search customers by name or phone"
                />
                {search && (
                  <button
                    type="button"
                    className="icon-button small"
                    onClick={() => setSearch('')}
                    aria-label="Clear search"
                  >
                    <X size={14} />
                  </button>
                )}
              </div>

              <div className="filter-pills" role="tablist" aria-label="Filter customers">
                <button
                  type="button"
                  role="tab"
                  aria-selected={balanceFilter === 'all'}
                  className={`pill ${balanceFilter === 'all' ? 'active' : ''}`}
                  onClick={() => setBalanceFilter('all')}
                >
                  All ({customers.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={balanceFilter === 'owing'}
                  className={`pill ${balanceFilter === 'owing' ? 'active' : ''}`}
                  onClick={() => setBalanceFilter('owing')}
                >
                  Due ({owingCount})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={balanceFilter === 'settled'}
                  className={`pill ${balanceFilter === 'settled' ? 'active' : ''}`}
                  onClick={() => setBalanceFilter('settled')}
                >
                  Settled ({customers.length - owingCount})
                </button>
              </div>
            </div>

            <div className="customer-list">
              {loading ? (
                <div className="state-box">
                  <Loader2 size={22} className="spin" />
                  <span>Loading customers…</span>
                </div>
              ) : customers.length === 0 ? (
                <div className="empty">
                  <p>No customers yet.</p>
                  <button type="button" className="primary small" onClick={openCustomerModal}>
                    <Plus size={15} /> Add your first customer
                  </button>
                </div>
              ) : filteredCustomers.length === 0 ? (
                <div className="empty">
                  <p>No customers match your filter.</p>
                  <button
                    type="button"
                    className="secondary-btn small"
                    onClick={() => {
                      setSearch('')
                      setBalanceFilter('all')
                    }}
                  >
                    Clear filters
                  </button>
                </div>
              ) : (
                filteredCustomers.map(customer => {
                  const hasDue = (toPaise(customer.balance) ?? 0) > 0
                  return (
                    <button
                      type="button"
                      key={customer.id}
                      className={`customer-row ${selected?.id === customer.id ? 'chosen' : ''}`}
                      onClick={() => openCustomer(customer)}
                    >
                      <div className="customer-avatar">
                        {customer.name.slice(0, 1).toUpperCase()}
                      </div>
                      <div className="customer-meta">
                        <b>{customer.name}</b>
                        <small>{customer.phone || 'No phone added'}</small>
                      </div>
                      <div className="balance">
                        <b className={hasDue ? 'due-text' : 'settled-text'}>
                          {money(customer.balance)}
                        </b>
                        <small>{hasDue ? 'Due' : 'Settled'}</small>
                      </div>
                    </button>
                  )
                })
              )}
            </div>
          </div>

          <div className="panel detail-panel">
            {!selected ? (
              <div className="select-empty">
                <div className="empty-icon">
                  <Users size={24} />
                </div>
                <h2>Select a customer</h2>
                <p>
                  Choose a customer from the list to view their balance, full transaction history,
                  and record credits or payments.
                </p>
                {customers.length === 0 && !loading && (
                  <button type="button" className="primary small" onClick={openCustomerModal}>
                    <Plus size={15} /> Add customer
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="panel-head detail-head">
                  <div>
                    <span className="eyebrow">CUSTOMER LEDGER</span>
                    <div className="detail-title-row">
                      <h2>{selected.name}</h2>
                      <span
                        className={`status-badge ${selectedBalancePaise > 0 ? 'due' : 'settled'}`}
                      >
                        {selectedBalancePaise > 0 ? 'Balance due' : 'Settled'}
                      </span>
                    </div>
                    <p>{selected.phone || 'No phone number added'}</p>
                  </div>
                  <div className="ledger-actions">
                    <button
                      type="button"
                      className="credit-btn"
                      onClick={() => openEntryModal('CREDIT')}
                    >
                      <ArrowUpRight size={16} /> Add credit
                    </button>
                    <button
                      type="button"
                      className="payment-btn"
                      onClick={() => openEntryModal('PAYMENT')}
                      disabled={selectedBalancePaise <= 0}
                      title={
                        selectedBalancePaise <= 0
                          ? 'No outstanding balance to collect'
                          : 'Record a payment received'
                      }
                    >
                      <ArrowDownLeft size={16} /> Record payment
                    </button>
                  </div>
                </div>

                <div className="balance-card">
                  <div className="balance-main">
                    <span>Current outstanding balance</span>
                    <strong>{money(selected.balance)}</strong>
                    <small>Calculated from all recorded credits and payments</small>
                  </div>
                  <div className="balance-breakdown">
                    <div>
                      <span>Credit given</span>
                      <b>{money(selected.total_credit)}</b>
                    </div>
                    <div>
                      <span>Paid so far</span>
                      <b className="positive">{money(selected.total_paid)}</b>
                    </div>
                  </div>
                </div>

                <div className="ledger-title">
                  <h3>Transaction history</h3>
                  <span>
                    {transactions.length} {transactions.length === 1 ? 'entry' : 'entries'}
                  </span>
                </div>

                <div className="transactions">
                  {ledgerLoading ? (
                    <div className="state-box">
                      <Loader2 size={20} className="spin" />
                      <span>Loading transactions…</span>
                    </div>
                  ) : transactions.length === 0 ? (
                    <div className="empty">
                      <p>No transactions recorded for {selected.name} yet.</p>
                      <button
                        type="button"
                        className="credit-btn small"
                        onClick={() => openEntryModal('CREDIT')}
                      >
                        <ArrowUpRight size={15} /> Record first credit
                      </button>
                    </div>
                  ) : (
                    transactions.map(t => (
                      <div className="transaction" key={t.id}>
                        <div className={`transaction-icon ${t.transaction_type.toLowerCase()}`}>
                          {t.transaction_type === 'CREDIT' ? (
                            <ArrowUpRight size={17} />
                          ) : (
                            <ArrowDownLeft size={17} />
                          )}
                        </div>
                        <div className="transaction-meta">
                          <b>{t.transaction_type === 'CREDIT' ? 'Credit added' : 'Payment received'}</b>
                          <small>
                            {formatDateTime(t.created_at)}
                            {t.note ? ` · ${t.note}` : ''}
                          </small>
                        </div>
                        <strong className={t.transaction_type === 'CREDIT' ? 'negative' : 'positive'}>
                          {t.transaction_type === 'CREDIT' ? '+' : '−'}
                          {money(t.amount)}
                        </strong>
                      </div>
                    ))
                  )}
                </div>
              </>
            )}
          </div>
        </section>

        {activeView === 'overview' && (
          <section className="panel recent-panel" aria-label="Recent transactions">
            <div className="panel-head">
              <div>
                <h2>Recent transactions</h2>
                <p>Latest credit and payment entries across all customers</p>
              </div>
              <span className="count">
                <Clock size={12} /> Latest {recentTx.length}
              </span>
            </div>

            {loading ? (
              <div className="state-box">
                <Loader2 size={20} className="spin" />
                <span>Loading recent activity…</span>
              </div>
            ) : recentTx.length === 0 ? (
              <div className="empty">
                <p>No transactions yet. Select a customer and record a credit entry to get started.</p>
              </div>
            ) : (
              <div className="recent-table-wrap">
                <table className="recent-table">
                  <thead>
                    <tr>
                      <th>Customer</th>
                      <th>Type</th>
                      <th>Note</th>
                      <th>Date</th>
                      <th className="align-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody>
                    {recentTx.map(tx => (
                      <tr
                        key={tx.id}
                        className="clickable-row"
                        tabIndex={0}
                        aria-label={`Open ${tx.customer_name}'s ledger`}
                        onClick={() => openCustomer(tx.customer_id)}
                        onKeyDown={e => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault()
                            openCustomer(tx.customer_id)
                          }
                        }}
                      >
                        <td>
                          <span className="row-customer">{tx.customer_name}</span>
                        </td>
                        <td>
                          <span className={`type-badge ${tx.transaction_type.toLowerCase()}`}>
                            {tx.transaction_type === 'CREDIT' ? (
                              <>
                                <ArrowUpRight size={13} /> Credit
                              </>
                            ) : (
                              <>
                                <ArrowDownLeft size={13} /> Payment
                              </>
                            )}
                          </span>
                        </td>
                        <td className="muted-cell">{tx.note || '—'}</td>
                        <td className="muted-cell">{formatDateTime(tx.created_at)}</td>
                        <td className={`align-right amount-cell ${tx.transaction_type === 'CREDIT' ? 'negative' : 'positive'}`}>
                          {tx.transaction_type === 'CREDIT' ? '+' : '−'}
                          {money(tx.amount)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        <footer>
          <span>SmartLedger · Small-business payment &amp; credit tracking</span>
          <span>Manual ledger only — payments are not automatically bank- or UPI-verified.</span>
        </footer>
      </main>

      {showCustomer && (
        <Modal
          title="Add customer"
          disabled={busy}
          close={() => {
            setShowCustomer(false)
            setFormError('')
          }}
        >
          <form onSubmit={addCustomer} className="form" noValidate>
            {formError && (
              <div className="form-error" role="alert">
                <AlertCircle size={15} />
                <span>{formError}</span>
              </div>
            )}
            <label htmlFor="customer-name">
              <span className="label-text">Customer name *</span>
              <input
                id="customer-name"
                required
                autoFocus
                maxLength={120}
                value={customerForm.name}
                onChange={e => setCustomerForm({ ...customerForm, name: e.target.value })}
                placeholder="e.g. Rahul Sharma"
              />
            </label>
            <label htmlFor="customer-phone">
              <span className="label-text">
                Phone number <span className="muted">(optional)</span>
              </span>
              <input
                id="customer-phone"
                type="tel"
                maxLength={30}
                value={customerForm.phone}
                onChange={e => setCustomerForm({ ...customerForm, phone: e.target.value })}
                placeholder="e.g. 98765 43210"
              />
            </label>
            <div className="modal-actions">
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setShowCustomer(false)}
                disabled={busy}
              >
                Cancel
              </button>
              <button type="submit" className="primary" disabled={busy}>
                {busy ? 'Saving…' : 'Save customer'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {showEntry && selected && (
        <Modal
          title={
            entryForm.transaction_type === 'CREDIT'
              ? `Add credit · ${selected.name}`
              : `Record payment · ${selected.name}`
          }
          disabled={busy}
          close={() => {
            setShowEntry(false)
            setFormError('')
          }}
        >
          <form onSubmit={addEntry} className="form" noValidate>
            {formError && (
              <div className="form-error" role="alert">
                <AlertCircle size={15} />
                <span>{formError}</span>
              </div>
            )}

            <div className="segmented" role="group" aria-label="Entry type">
              <button
                type="button"
                className={`seg-btn credit ${entryForm.transaction_type === 'CREDIT' ? 'active' : ''}`}
                onClick={() => {
                  setFormError('')
                  setEntryForm({ ...entryForm, transaction_type: 'CREDIT' })
                }}
              >
                <ArrowUpRight size={15} /> Credit (owed)
              </button>
              <button
                type="button"
                className={`seg-btn payment ${entryForm.transaction_type === 'PAYMENT' ? 'active' : ''}`}
                onClick={() => {
                  setFormError('')
                  setEntryForm({ ...entryForm, transaction_type: 'PAYMENT' })
                }}
                disabled={selectedBalancePaise <= 0}
              >
                <ArrowDownLeft size={15} /> Payment received
              </button>
            </div>

            <div className="modal-balance-info">
              <span>Current balance</span>
              <strong>{money(selected.balance)}</strong>
            </div>

            <div className="field-group">
              <div className="label-row">
                <label htmlFor="entry-amount">Amount (INR) *</label>
                {entryForm.transaction_type === 'PAYMENT' && selectedBalancePaise > 0 && (
                  <button
                    type="button"
                    className="link-btn"
                    onClick={() => {
                      setFormError('')
                      setEntryForm({ ...entryForm, amount: String(selected.balance) })
                    }}
                  >
                    Pay full ({money(selected.balance)})
                  </button>
                )}
              </div>
              <div className="currency-input">
                <IndianRupee size={15} />
                <input
                  id="entry-amount"
                  required
                  autoFocus
                  type="number"
                  min="0.01"
                  step="0.01"
                  value={entryForm.amount}
                  onChange={e => {
                    setFormError('')
                    setEntryForm({ ...entryForm, amount: e.target.value })
                  }}
                  placeholder="0.00"
                />
              </div>
            </div>

            {enteredPaise !== null && enteredPaise > 0 && (
              <div className={`preview-box ${isOverpayment ? 'danger' : ''}`}>
                {isOverpayment ? (
                  <span>
                    Exceeds current balance by{' '}
                    <strong>{money((enteredPaise - selectedBalancePaise) / 100)}</strong>
                  </span>
                ) : (
                  <span>
                    New balance after entry:{' '}
                    <strong>{money(projectedBalancePaise / 100)}</strong>
                  </span>
                )}
              </div>
            )}

            <label htmlFor="entry-note">
              <span className="label-text">
                Note <span className="muted">(optional)</span>
              </span>
              <input
                id="entry-note"
                maxLength={250}
                value={entryForm.note}
                onChange={e => setEntryForm({ ...entryForm, note: e.target.value })}
                placeholder={
                  entryForm.transaction_type === 'CREDIT'
                    ? 'e.g. Monthly groceries, Invoice #12'
                    : 'e.g. Cash received, UPI ref noted manually'
                }
              />
            </label>

            {entryForm.transaction_type === 'PAYMENT' && (
              <div className="manual-notice">
                <ShieldAlert size={15} />
                <span>
                  Only record this payment after confirming receipt. SmartLedger does not verify
                  UPI or bank transfers automatically.
                </span>
              </div>
            )}

            <div className="modal-actions">
              <button
                type="button"
                className="secondary-btn"
                onClick={() => setShowEntry(false)}
                disabled={busy}
              >
                Cancel
              </button>
              <button
                type="submit"
                className={entryForm.transaction_type === 'CREDIT' ? 'credit-btn' : 'payment-btn'}
                disabled={busy || isOverpayment}
              >
                {busy
                  ? 'Saving…'
                  : entryForm.transaction_type === 'CREDIT'
                    ? 'Save credit'
                    : 'Save payment'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}

function Stat({ icon, label, value, tone, note }) {
  return (
    <div className="stat-card">
      <div className={`stat-icon ${tone}`}>{icon}</div>
      <span className="stat-label">{label}</span>
      <strong className="stat-value">{value}</strong>
      <small className="stat-note">{note}</small>
    </div>
  )
}

function Modal({ title, close, disabled = false, children }) {
  useEffect(() => {
    const previouslyFocused = document.activeElement
    const onKeyDown = e => {
      if (e.key === 'Escape' && !disabled) close()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      if (previouslyFocused && typeof previouslyFocused.focus === 'function') {
        previouslyFocused.focus()
      }
    }
  }, [close, disabled])

  return (
    <div
      className="modal-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onMouseDown={e => e.target === e.currentTarget && !disabled && close()}
    >
      <div className="modal">
        <div className="modal-head">
          <h2>{title}</h2>
          <button
            type="button"
            className="icon-button"
            onClick={close}
            disabled={disabled}
            aria-label="Close modal"
          >
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}
