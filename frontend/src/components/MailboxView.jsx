import {
  AlertTriangle,
  Check,
  ChevronDown,
  ChevronRight,
  MailOpen,
  Search,
  Trash2,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { formatAppDateTime, isLate, isPendingWindow, waitText } from '../utils/emailTime.js'

function isWithinDateFilter(isoTimestamp, datePreset, dateFrom, dateTo, timeFrom, timeTo, now) {
  const ts = Date.parse(isoTimestamp)
  if (Number.isNaN(ts)) return true

  if (datePreset === 'today') {
    const start = new Date(now)
    start.setHours(0, 0, 0, 0)
    if (ts < start.getTime()) return false
  } else if (datePreset === '24h') {
    if (ts < now - 24 * 3600 * 1000) return false
  } else if (datePreset === '7d') {
    if (ts < now - 7 * 24 * 3600 * 1000) return false
  } else if (datePreset === 'custom') {
    if (dateFrom) {
      const fromTs = Date.parse(`${dateFrom}T00:00:00`)
      if (!Number.isNaN(fromTs) && ts < fromTs) return false
    }
    if (dateTo) {
      const toTs = Date.parse(`${dateTo}T23:59:59.999`)
      if (!Number.isNaN(toTs) && ts > toTs) return false
    }
  }

  if (timeFrom || timeTo) {
    const dt = new Date(ts)
    const hhmm = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`
    if (timeFrom && hhmm < timeFrom) return false
    if (timeTo && hhmm > timeTo) return false
  }

  return true
}

const KPI_LABELS = {
  received_today: 'Received today',
  pending: 'Pending emails',
  overdue: 'Overdue emails',
  mailboxes_pending: 'Mailboxes pending',
  connected: 'Connected sources',
}

export default function MailboxView({
  mailboxes,
  emails,
  detailEmails,
  now,
  onSelect,
  onConnect,
  onAcknowledge,
  onReadEmail,
  onDeleteEmail,
  onBulkAcknowledge,
  onBulkDelete,
  acknowledgingIds = [],
  permissions = {},
  filterMode = 'all',
  drilldownMailboxId = '',
  onFilterChange,
}) {
  const [search, setSearch] = useState('')
  const [mailboxFilter, setMailboxFilter] = useState(() => drilldownMailboxId || 'all')
  const [connectionFilter, setConnectionFilter] = useState('connected')
  const [statusTab, setStatusTab] = useState(() => (
    filterMode === 'pending' || filterMode === 'mailboxes_pending'
      ? 'pending'
      : filterMode === 'overdue'
        ? 'overdue'
        : 'all'
  ))
  const [datePreset, setDatePreset] = useState(() => (filterMode === 'received_today' ? 'today' : 'all'))
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [timeFrom, setTimeFrom] = useState('')
  const [timeTo, setTimeTo] = useState('')
  const [sortOrder, setSortOrder] = useState('desc')
  const [selectedRowIds, setSelectedRowIds] = useState(() => new Set())

  const toggleRowSelection = (id) => {
    setSelectedRowIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const toggleGroupSelection = (groupEmails) => {
    const selectableIds = groupEmails.map((e) => e.id)
    if (selectableIds.length === 0) return
    setSelectedRowIds((prev) => {
      const next = new Set(prev)
      const allSelected = selectableIds.every((id) => next.has(id))
      if (allSelected) selectableIds.forEach((id) => next.delete(id))
      else selectableIds.forEach((id) => next.add(id))
      return next
    })
  }

  const clearSelection = () => setSelectedRowIds(new Set())
  const [expandedIds, setExpandedIds] = useState(() => (
    drilldownMailboxId ? new Set([drilldownMailboxId]) : new Set()
  ))

  const allEmails = useMemo(() => {
    const byId = new Map()
    for (const item of emails) byId.set(item.id, item)
    for (const item of detailEmails) byId.set(item.id, item)
    return [...byId.values()]
  }, [emails, detailEmails])

  const clearFilters = () => {
    setSearch('')
    setMailboxFilter('all')
    setConnectionFilter('connected')
    setStatusTab('all')
    setDatePreset('all')
    setDateFrom('')
    setDateTo('')
    setTimeFrom('')
    setTimeTo('')
    setSortOrder('desc')
    onFilterChange?.('all', '')
  }

  const hasActiveFilters = Boolean(
    search.trim() ||
    mailboxFilter !== 'all' ||
    connectionFilter !== 'connected' ||
    statusTab !== 'all' ||
    datePreset !== 'all' ||
    timeFrom ||
    timeTo ||
    sortOrder !== 'desc',
  )

  const groupedData = useMemo(() => {
    const query = search.trim().toLowerCase()
    return mailboxes
      .filter((mailbox) => {
        if (mailboxFilter !== 'all' && mailbox.id !== mailboxFilter) return false
        const isConnected = mailbox.healthStatus === 'healthy'
        if (connectionFilter === 'connected' && !isConnected) return false
        if (connectionFilter === 'not_connected' && isConnected) return false
        return true
      })
      .map((mailbox) => {
        const mailboxEmails = allEmails
          .filter((email) => email.mailboxEmail === mailbox.email)
          .filter((email) => isWithinDateFilter(email.receivedAt, datePreset, dateFrom, dateTo, timeFrom, timeTo, now))
          .filter((email) => {
            if (!query) return true
            return `${mailbox.name} ${mailbox.email} ${email.folderName ?? ''} ${email.subject} ${email.senderName} ${email.senderAddress}`
              .toLowerCase()
              .includes(query)
          })
          .sort((a, b) => (
            sortOrder === 'asc'
              ? Date.parse(a.receivedAt) - Date.parse(b.receivedAt)
              : Date.parse(b.receivedAt) - Date.parse(a.receivedAt)
          ))

        const visibleEmails = mailboxEmails.filter((email) => {
          if (statusTab === 'pending') return isPendingWindow(email, mailbox, now)
          if (statusTab === 'overdue') return email.status === 'pending' && isLate(email, mailbox, now)
          return true
        })

        const pendingCount = datePreset === 'all' && !query && !timeFrom && !timeTo
          ? (mailbox.pendingCount ?? 0)
          : mailboxEmails.filter((email) => isPendingWindow(email, mailbox, now)).length
        const overdueCount = datePreset === 'all' && !query && !timeFrom && !timeTo
          ? (mailbox.overdueCount ?? 0)
          : mailboxEmails.filter((email) => email.status === 'pending' && isLate(email, mailbox, now)).length

        return {
          mailbox,
          emails: visibleEmails,
          pendingCount,
          overdueCount,
          isConnected: mailbox.healthStatus === 'healthy',
        }
      })
      .filter((group) => {
        if (statusTab === 'overdue' && group.overdueCount === 0 && group.emails.length === 0) return false
        if (statusTab === 'pending' && group.pendingCount === 0 && group.emails.length === 0) return false
        if (query && group.emails.length === 0 && !`${group.mailbox.name} ${group.mailbox.email}`.toLowerCase().includes(query)) return false
        return true
      })
  }, [mailboxes, allEmails, mailboxFilter, connectionFilter, statusTab, datePreset, dateFrom, dateTo, timeFrom, timeTo, search, sortOrder, now])

  const tabCounts = useMemo(() => {
    const baseMailboxes = mailboxes.filter((m) => (
      (mailboxFilter === 'all' || m.id === mailboxFilter) &&
      (connectionFilter === 'connected' ? m.healthStatus === 'healthy' : connectionFilter === 'not_connected' ? m.healthStatus !== 'healthy' : true)
    ))
    return {
      all: baseMailboxes.reduce((sum, m) => sum + (m.pendingCount ?? 0) + (m.overdueCount ?? 0), 0),
      pending: baseMailboxes.reduce((sum, m) => sum + (m.pendingCount ?? 0), 0),
      overdue: baseMailboxes.reduce((sum, m) => sum + (m.overdueCount ?? 0), 0),
    }
  }, [mailboxes, mailboxFilter, connectionFilter])

  const totalVisibleEmails = groupedData.reduce((sum, g) => sum + g.emails.length, 0)

  const toggleExpand = (id) => {
    onSelect?.(id)
    setExpandedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const expandAll = () => setExpandedIds(new Set(groupedData.map((g) => g.mailbox.id)))
  const collapseAll = () => setExpandedIds(new Set())

  if (!mailboxes.length) {
    return (
      <div className="panel" style={{ padding: 36, textAlign: 'center' }}>
        <b>No mailboxes available</b>
        <p style={{ color: '#64748b' }}>No mailboxes are currently assigned to your account.</p>
        {onConnect && <button className="export-button" type="button" onClick={onConnect}>Open Mailbox Connector</button>}
      </div>
    )
  }

  return (
    <section className="mv-page">
      <div className="mv-summary-strip">
        <div className="mv-summary-pill">
          <span>Visible Mailboxes</span>
          <b>{groupedData.length}</b>
        </div>
        <div className="mv-summary-pill">
          <span>Total Shown</span>
          <b>{totalVisibleEmails}</b>
        </div>
        <div className="mv-summary-pill warn">
          <span>Pending (10–20m)</span>
          <b>{tabCounts.pending}</b>
        </div>
        <div className="mv-summary-pill danger">
          <span>Overdue (20m+)</span>
          <b>{tabCounts.overdue}</b>
        </div>
      </div>

      <section className="panel mv-filter-card">
        {filterMode !== 'all' && KPI_LABELS[filterMode] && (
          <div className="mv-active-kpi-banner">
            <span>Active KPI filter: <b>{KPI_LABELS[filterMode]}</b>{drilldownMailboxId ? ` · ${mailboxes.find((m) => m.id === drilldownMailboxId)?.name ?? ''}` : ''}</span>
            <button type="button" onClick={clearFilters}>Reset</button>
          </div>
        )}

        <div className="mv-filter-grid mv-filter-grid-extended">
          <label className="mv-filter-field mv-filter-search">
            <span>SEARCH MAILBOXES &amp; EMAILS</span>
            <div className="mv-input-icon">
              <Search size={15} />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search by mailbox, folder, subject, sender..."
              />
            </div>
          </label>

          <label className="mv-filter-field">
            <span>MAILBOX</span>
            <select value={mailboxFilter} onChange={(event) => setMailboxFilter(event.target.value)}>
              <option value="all">All Mailboxes</option>
              {mailboxes.map((mailbox) => (
                <option key={mailbox.id} value={mailbox.id}>{mailbox.name}</option>
              ))}
            </select>
          </label>

          <label className="mv-filter-field">
            <span>STATUS</span>
            <select value={statusTab} onChange={(event) => setStatusTab(event.target.value)}>
              <option value="all">All Statuses</option>
              <option value="pending">Pending (10–20m)</option>
              <option value="overdue">Overdue (20m+)</option>
            </select>
          </label>

          <label className="mv-filter-field">
            <span>CONNECTION</span>
            <select value={connectionFilter} onChange={(event) => setConnectionFilter(event.target.value)}>
              <option value="connected">Connected (Default)</option>
              <option value="not_connected">Not Connected</option>
              <option value="all">All Sources</option>
            </select>
          </label>

          <label className="mv-filter-field">
            <span>DATE / RANGE</span>
            <select value={datePreset} onChange={(event) => setDatePreset(event.target.value)}>
              <option value="all">All Dates</option>
              <option value="today">Today</option>
              <option value="24h">Last 24 Hours</option>
              <option value="7d">Last 7 Days</option>
              <option value="custom">Custom Range</option>
            </select>
          </label>

          <label className="mv-filter-field">
            <span>FROM TIME</span>
            <input type="time" value={timeFrom} onChange={(event) => setTimeFrom(event.target.value)} aria-label="From time" />
          </label>

          <label className="mv-filter-field">
            <span>TO TIME</span>
            <input type="time" value={timeTo} onChange={(event) => setTimeTo(event.target.value)} aria-label="To time" />
          </label>

          <label className="mv-filter-field">
            <span>SORT ARRIVAL</span>
            <select value={sortOrder} onChange={(event) => setSortOrder(event.target.value)} aria-label="Sort by arrival time">
              <option value="desc">Newest first</option>
              <option value="asc">Oldest first</option>
            </select>
          </label>
        </div>

        {datePreset === 'custom' && (
          <div className="mv-custom-range-row">
            <label>From Date<input type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} /></label>
            <label>To Date<input type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} /></label>
          </div>
        )}

        <div className="mv-toolbar-bottom">
          <div className="mv-segmented-tabs" role="tablist" aria-label="Mailbox status filter">
            <button type="button" className={statusTab === 'all' ? 'active' : ''} onClick={() => setStatusTab('all')}>
              All <span>{tabCounts.all}</span>
            </button>
            <button type="button" className={statusTab === 'pending' ? 'active' : ''} onClick={() => setStatusTab('pending')}>
              Pending <span>{tabCounts.pending}</span>
            </button>
            <button type="button" className={statusTab === 'overdue' ? 'active' : ''} onClick={() => setStatusTab('overdue')}>
              Overdue <span>{tabCounts.overdue}</span>
            </button>
          </div>

          <div className="mv-expand-controls">
            <span><b>{totalVisibleEmails}</b> emails in <b>{groupedData.length}</b> mailboxes</span>
            <button
              type="button"
              onClick={() => setSelectedRowIds(new Set(groupedData.flatMap((g) => g.emails.map((e) => e.id))))}
              disabled={totalVisibleEmails === 0}
            >
              Select all
            </button>
            <em>|</em>
            <button type="button" onClick={expandAll}>Expand all</button>
            <em>|</em>
            <button type="button" onClick={collapseAll}>Collapse all</button>
            {hasActiveFilters && (
              <>
                <em>|</em>
                <button type="button" onClick={clearFilters}>Clear filters</button>
              </>
            )}
          </div>
        </div>
      </section>

      {selectedRowIds.size > 0 && (
        <div className="panel mv-bulk-bar" role="region" aria-label="Group actions">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span className="mv-bulk-badge">{selectedRowIds.size}</span>
            <span className="mv-bulk-count"><b>{selectedRowIds.size}</b> email{selectedRowIds.size === 1 ? '' : 's'} selected for group action</span>
          </div>
          <div className="row-action-btns">
            {onBulkAcknowledge && (
              <button
                type="button"
                className="ack-button"
                style={{ height: 32, padding: '0 14px', fontSize: 12.5 }}
                onClick={async () => {
                  await onBulkAcknowledge([...selectedRowIds])
                  clearSelection()
                }}
              >
                <Check size={14} /> Group Acknowledge
              </button>
            )}
            {onBulkDelete && (
              <button
                type="button"
                className="connector-btn danger"
                style={{ height: 32, padding: '0 14px', fontSize: 12.5 }}
                onClick={async () => {
                  await onBulkDelete([...selectedRowIds])
                  clearSelection()
                }}
              >
                <Trash2 size={14} /> Group Delete
              </button>
            )}
            <button type="button" className="rbac-pill-btn" onClick={clearSelection}>
              Clear
            </button>
          </div>
        </div>
      )}

      <div className="mv-group-list">
        {groupedData.map(({ mailbox, emails: groupEmails, pendingCount, overdueCount, isConnected }) => {
          const isExpanded = expandedIds.has(mailbox.id)
          const initials = mailbox.name.split(/[\s_-]+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || 'MB'
          const mailboxPerms = permissions[mailbox.id] ?? {}

          return (
            <article className="panel mv-group-card" key={mailbox.id}>
              <button
                type="button"
                className="mv-group-header"
                aria-expanded={isExpanded}
                onClick={() => toggleExpand(mailbox.id)}
              >
                <div className="mv-group-left">
                  <span className="mv-chevron">
                    {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                  </span>
                  <span className="mv-avatar">{initials}</span>
                  <div className="mv-group-title">
                    <b>{mailbox.name}</b>
                    <small>{mailbox.email} · {mailbox.category} · {groupEmails.length} shown</small>
                  </div>
                </div>
                <div className="mv-group-badges">
                  <span className={`mv-badge ${isConnected ? 'connected' : 'offline'}`}>
                    <i /> {isConnected ? 'Connected' : 'Not connected'}
                  </span>
                  <span className="mv-badge pending">{pendingCount} pending</span>
                  <span className={`mv-badge ${overdueCount > 0 ? 'overdue' : 'neutral'}`}>
                    {overdueCount} overdue
                  </span>
                </div>
              </button>

              {isExpanded && (
                <div className="mv-group-body">
                  {groupEmails.length > 0 ? (
                    <div className="table-scroll">
                      <table className="attention-table" style={{ width: '100%' }}>
                        <thead>
                          <tr>
                            <th style={{ width: 34 }}>
                              <input
                                type="checkbox"
                                aria-label={`Select all in ${mailbox.name}`}
                                checked={
                                  groupEmails.length > 0
                                  && groupEmails.every((e) => selectedRowIds.has(e.id))
                                }
                                onChange={() => toggleGroupSelection(groupEmails)}
                              />
                            </th>
                            <th>Subject</th>
                            <th>Subfolder</th>
                            <th>From</th>
                            <th>Received</th>
                            <th>Waiting</th>
                            <th>SLA</th>
                            <th>Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          {groupEmails.map((email) => {
                            const late = isLate(email, mailbox, now)
                            const inPending = isPendingWindow(email, mailbox, now)
                            const acking = acknowledgingIds.includes(email.id)
                            const isRowSelected = selectedRowIds.has(email.id)
                            return (
                              <tr key={email.id} className={isRowSelected ? 'mv-row-selected' : ''}>
                                <td>
                                  <input
                                    type="checkbox"
                                    aria-label={`Select ${email.subject || 'email'}`}
                                    checked={isRowSelected}
                                    onChange={() => toggleRowSelection(email.id)}
                                  />
                                </td>
                                <td>
                                  <button
                                    type="button"
                                    className="subject-link-btn table-subject"
                                    onClick={() => onReadEmail?.(email)}
                                  >
                                    {email.subject || '(no subject)'}
                                  </button>
                                </td>
                                <td>
                                  <span className="mv-badge neutral">{email.folderName || 'Inbox'}</span>
                                </td>
                                <td>
                                  <div>{email.senderName}</div>
                                  <small style={{ color: '#64748b' }}>{email.senderAddress}</small>
                                </td>
                                <td>{formatAppDateTime(email.receivedAt)}</td>
                                <td style={{ color: late ? '#dc2626' : 'inherit', fontWeight: late ? 600 : 400 }}>{waitText(email, now)}</td>
                                <td>
                                  {late ? (
                                    <span className="mv-sla-pill overdue"><AlertTriangle size={12} /> Overdue</span>
                                  ) : inPending ? (
                                    <span className="mv-badge pending">Pending</span>
                                  ) : (
                                    <span className="mv-sla-pill ok">Within 10m</span>
                                  )}
                                </td>
                                <td>
                                  <div className="row-action-btns">
                                    {mailboxPerms.canAcknowledge && email.status === 'pending' && (
                                      <button
                                        type="button"
                                        className="ack-button"
                                        style={{ height: 28, padding: '0 10px', fontSize: 12 }}
                                        disabled={acking}
                                        onClick={() => onAcknowledge(email)}
                                      >
                                        <Check size={13} /> {acking ? 'Saving…' : 'Acknowledge'}
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      className="export-button"
                                      style={{ height: 28, padding: '0 10px', fontSize: 12 }}
                                      onClick={() => onReadEmail?.(email)}
                                    >
                                      <MailOpen size={12} /> Open
                                    </button>
                                    <button
                                      type="button"
                                      className="connector-btn danger"
                                      style={{ height: 28, padding: '0 9px', fontSize: 12 }}
                                      onClick={() => onDeleteEmail?.(email)}
                                      title="Delete email from monitor"
                                    >
                                      <Trash2 size={12} /> Delete
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            )
                          })}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="mv-group-empty">
                      No emails match the current filters in this mailbox.
                    </div>
                  )}
                </div>
              )}
            </article>
          )
        })}

        {groupedData.length === 0 && (
          <div className="panel" style={{ padding: 36, textAlign: 'center', color: '#64748b' }}>
            <b>No mailboxes match your filters</b>
            <p style={{ margin: '6px 0 14px' }}>
              {connectionFilter === 'connected'
                ? 'Try switching Connection to "Not Connected" or "All Sources", or clear your filters.'
                : 'Try adjusting your search, date, time, or status filters.'}
            </p>
            <button type="button" className="export-button" onClick={clearFilters}>Reset filters</button>
          </div>
        )}
      </div>
    </section>
  )
}
