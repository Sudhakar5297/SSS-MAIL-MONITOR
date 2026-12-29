import {
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  Forward,
  MailOpen,
  MailPlus,
  Reply,
  RotateCcw,
  Search,
  Ticket,
} from 'lucide-react'
import { useMemo, useState } from 'react'
import { formatAppDateTime } from '../utils/emailTime.js'

function csvSafeCell(value) {
  const text = String(value ?? '')
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}

function eventLabel(eventType) {
  if (eventType === 'mail.email.received') return 'Received'
  if (eventType === 'mail.email.reopened') return 'Reopened'
  if (eventType === 'mail.email.acknowledged') return 'Acknowledged'
  if (eventType === 'email_replied') return 'Replied'
  if (eventType === 'email_forwarded') return 'Forwarded'
  if (eventType === 'ticket_created') return 'Ticket Created'
  if (eventType === 'email_claimed') return 'Claimed'
  if (eventType === 'email_released') return 'Released'
  return eventType
}

function eventHoverSummary(entry) {
  const label = eventLabel(entry.eventType)
  const when = formatAppDateTime(entry.occurredAt, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
  return `${label} by ${entry.actor} · ${when}`
}

function isWithinDateFilter(isoTimestamp, datePreset, dateFrom, dateTo, timeFrom, timeTo) {
  const ts = Date.parse(isoTimestamp)
  if (Number.isNaN(ts)) return true

  const now = Date.now()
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

export default function AuditHistoryView({ history, onReopen, onReadEmail, mailboxPermissions = {}, canExport = false }) {
  const [query, setQuery] = useState('')
  const [mailboxFilter, setMailboxFilter] = useState('all')
  const [eventTab, setEventTab] = useState('all')
  const [datePreset, setDatePreset] = useState('all')
  const [dateFrom, setDateFrom] = useState('')
  const [dateTo, setDateTo] = useState('')
  const [timeFrom, setTimeFrom] = useState('')
  const [timeTo, setTimeTo] = useState('')
  const [expandedIds, setExpandedIds] = useState(() => new Set())

  const latestEventByDelivery = useMemo(() => {
    const latest = new Map()
    history.forEach((entry) => {
      if (!latest.has(entry.deliveryId)) latest.set(entry.deliveryId, entry.id)
    })
    return latest
  }, [history])

  const mailboxOptions = useMemo(() => {
    const map = new Map()
    for (const entry of history) {
      if (!map.has(entry.mailboxId)) {
        map.set(entry.mailboxId, entry.mailboxName || entry.mailboxId)
      }
    }
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
  }, [history])

  const baseFiltered = useMemo(() => {
    const text = query.trim().toLowerCase()
    return history.filter((entry) => {
      if (mailboxFilter !== 'all' && entry.mailboxId !== mailboxFilter) return false
      if (!isWithinDateFilter(entry.occurredAt, datePreset, dateFrom, dateTo, timeFrom, timeTo)) return false
      if (!text) return true
      const haystack = `${entry.subject} ${entry.actor} ${entry.mailboxName} ${entry.reason ?? ''} ${eventLabel(entry.eventType)}`.toLowerCase()
      return haystack.includes(text)
    })
  }, [history, mailboxFilter, datePreset, dateFrom, dateTo, timeFrom, timeTo, query])

  const filtered = useMemo(() => (
    eventTab === 'all'
      ? baseFiltered
      : baseFiltered.filter((entry) => entry.eventType === eventTab)
  ), [baseFiltered, eventTab])

  const groupedHistory = useMemo(() => {
    const groups = new Map()
    for (const entry of filtered) {
      let group = groups.get(entry.mailboxId)
      if (!group) {
        group = {
          mailboxId: entry.mailboxId,
          mailboxName: entry.mailboxName || 'Mailbox',
          entries: [],
          receivedCount: 0,
          ackCount: 0,
          reopenCount: 0,
        }
        groups.set(entry.mailboxId, group)
      }
      group.entries.push(entry)
      if (entry.eventType === 'mail.email.received') group.receivedCount += 1
      else if (entry.eventType === 'mail.email.acknowledged') group.ackCount += 1
      else if (entry.eventType === 'mail.email.reopened') group.reopenCount += 1
    }
    return [...groups.values()]
  }, [filtered])

  const tabCounts = useMemo(() => ({
    all: baseFiltered.length,
    received: baseFiltered.filter((e) => e.eventType === 'mail.email.received').length,
    acknowledged: baseFiltered.filter((e) => e.eventType === 'mail.email.acknowledged').length,
    reopened: baseFiltered.filter((e) => e.eventType === 'mail.email.reopened').length,
  }), [baseFiltered])

  const clearFilters = () => {
    setQuery('')
    setMailboxFilter('all')
    setEventTab('all')
    setDatePreset('all')
    setDateFrom('')
    setDateTo('')
    setTimeFrom('')
    setTimeTo('')
  }

  const hasActiveFilters = Boolean(
    query.trim() ||
    mailboxFilter !== 'all' ||
    eventTab !== 'all' ||
    datePreset !== 'all' ||
    timeFrom ||
    timeTo,
  )

  const toggleExpand = (id) => {
    setExpandedIds((current) => {
      const next = new Set(current)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const expandAll = () => setExpandedIds(new Set(groupedHistory.map((g) => g.mailboxId)))
  const collapseAll = () => setExpandedIds(new Set())

  const exportCsv = () => {
    const header = ['Mailbox', 'Subject', 'Actor', 'Event', 'Occurred At', 'SLA Breached', 'Reason']
    const rows = filtered.map((entry) => [
      entry.mailboxName,
      entry.subject,
      entry.actor,
      eventLabel(entry.eventType),
      entry.occurredAt,
      entry.breached ? 'Yes' : 'No',
      entry.reason || '',
    ])
    const csv = [header, ...rows].map((row) => row.map(csvSafeCell).join(',')).join('\r\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `mail-monitor-audit-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <section className="mv-page">
      <div className="page-intro">
        <div>
          <span className="eyebrow">AUDIT &amp; COMPLIANCE</span>
          <h1>History &amp; audit</h1>
          <p>Acknowledgements, supervisor reopen events, actors, timestamps, and reasons</p>
        </div>
        {canExport && (
          <button className="export-button" type="button" onClick={exportCsv} disabled={filtered.length === 0}>
            <Download size={14} /> Export CSV
          </button>
        )}
      </div>

      <section className="panel mv-filter-card">
        <div className="mv-filter-grid mv-filter-grid-extended">
          <label className="mv-filter-field mv-filter-search">
            <span>SEARCH AUDIT EVENTS</span>
            <div className="mv-input-icon">
              <Search size={15} />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search subject, mailbox, actor or reason..."
              />
            </div>
          </label>

          <label className="mv-filter-field">
            <span>MAILBOX</span>
            <select value={mailboxFilter} onChange={(event) => setMailboxFilter(event.target.value)}>
              <option value="all">All Mailboxes</option>
              {mailboxOptions.map((mb) => (
                <option key={mb.id} value={mb.id}>{mb.name}</option>
              ))}
            </select>
          </label>

          <label className="mv-filter-field">
            <span>EVENT</span>
            <select value={eventTab} onChange={(event) => setEventTab(event.target.value)}>
              <option value="all">All Events</option>
              <option value="mail.email.received">Received</option>
              <option value="mail.email.acknowledged">Acknowledged</option>
              <option value="mail.email.reopened">Reopened</option>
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

          <div className="mv-filter-clear">
            <button type="button" className="rbac-pill-btn" disabled={!hasActiveFilters} onClick={clearFilters}>
              Clear Filters
            </button>
          </div>
        </div>

        {datePreset === 'custom' && (
          <div className="mv-custom-range-row">
            <label>From Date<input type="date" value={dateFrom} onChange={(event) => setDateFrom(event.target.value)} /></label>
            <label>To Date<input type="date" value={dateTo} onChange={(event) => setDateTo(event.target.value)} /></label>
          </div>
        )}

        <div className="mv-toolbar-bottom">
          <div className="mv-segmented-tabs" role="tablist" aria-label="Audit event filter">
            <button type="button" className={eventTab === 'all' ? 'active' : ''} onClick={() => setEventTab('all')}>
              All <span>{tabCounts.all}</span>
            </button>
            <button type="button" className={eventTab === 'mail.email.received' ? 'active' : ''} onClick={() => setEventTab('mail.email.received')}>
              Received <span>{tabCounts.received}</span>
            </button>
            <button type="button" className={eventTab === 'mail.email.acknowledged' ? 'active' : ''} onClick={() => setEventTab('mail.email.acknowledged')}>
              Acknowledged <span>{tabCounts.acknowledged}</span>
            </button>
            <button type="button" className={eventTab === 'mail.email.reopened' ? 'active' : ''} onClick={() => setEventTab('mail.email.reopened')}>
              Reopened <span>{tabCounts.reopened}</span>
            </button>
          </div>

          <div className="mv-expand-controls">
            <span><b>{filtered.length}</b> events in <b>{groupedHistory.length}</b> mailboxes</span>
            <button type="button" onClick={expandAll}>Expand all</button>
            <em>|</em>
            <button type="button" onClick={collapseAll}>Collapse all</button>
          </div>
        </div>
      </section>

      <div className="mv-group-list">
        {groupedHistory.map((group) => {
          const isExpanded = expandedIds.has(group.mailboxId)
          const initials = group.mailboxName.split(/[\s_-]+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || 'MB'
          return (
            <article className="panel mv-group-card" key={group.mailboxId}>
              <button
                type="button"
                className="mv-group-header"
                aria-expanded={isExpanded}
                onClick={() => toggleExpand(group.mailboxId)}
              >
                <div className="mv-group-left">
                  <span className="mv-chevron">
                    {isExpanded ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                  </span>
                  <span className="mv-avatar">{initials}</span>
                  <div className="mv-group-title">
                    <b>{group.mailboxName}</b>
                    <small>{group.entries.length} audit {group.entries.length === 1 ? 'event' : 'events'}</small>
                  </div>
                </div>
                <div className="mv-group-badges">
                  <span className="mv-badge neutral">{group.receivedCount} received</span>
                  <span className="mv-badge connected">{group.ackCount} acknowledged</span>
                  {group.reopenCount > 0 && <span className="mv-badge pending">{group.reopenCount} reopened</span>}
                </div>
              </button>

              {isExpanded && (
                <div className="mv-group-body">
                  <div className="table-scroll">
                    <table className="attention-table history-table" style={{ width: '100%' }}>
                      <thead>
                        <tr>
                          <th>Subject</th>
                          <th>Actor</th>
                          <th>Event</th>
                          <th>Occurred at</th>
                          <th>Reason / SLA</th>
                          <th>Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {group.entries.map((entry) => {
                          const canOfferReopen = entry.eventType === 'mail.email.acknowledged' && latestEventByDelivery.get(entry.deliveryId) === entry.id
                          const canReopen = Boolean(mailboxPermissions[entry.mailboxId]?.canReopen)
                          const hoverText = eventHoverSummary(entry)
                          const openable = Boolean(onReadEmail && entry.deliveryId && !entry.deletedAt)
                          const openPayload = {
                            id: entry.deliveryId,
                            mailboxId: entry.mailboxId,
                            mailboxName: entry.mailboxName,
                            mailboxEmail: entry.mailboxEmail || '',
                            subject: entry.subject,
                            senderName: entry.senderName || entry.actor,
                            senderAddress: entry.senderAddress || '',
                            toRecipients: entry.toRecipients || '',
                            ccRecipients: entry.ccRecipients || '',
                            receivedAt: entry.receivedAt || entry.occurredAt,
                            status: entry.status || 'acknowledged',
                            folderName: entry.folderName || 'Inbox',
                            providerMessageId: entry.providerMessageId || '',
                            readOnly: true,
                          }
                          return (
                            <tr key={entry.id}>
                              <td>
                                {openable ? (
                                  <button type="button" className="subject-link-btn table-subject" onClick={() => onReadEmail(openPayload)}>
                                    {entry.subject}
                                  </button>
                                ) : (
                                  <span className="table-subject">{entry.subject}</span>
                                )}
                              </td>
                              <td>
                                <span className="audit-engineer" title={hoverText}>
                                  <span className="audit-avatar">{entry.actor.split(' ').map((word) => word[0]).join('').slice(0, 2)}</span>
                                  {entry.actor}
                                </span>
                              </td>
                              <td>
                                <span
                                  className={`audit-tooltip-badge ${
                                    entry.eventType === 'mail.email.reopened'
                                      ? 'audit-reopened'
                                      : entry.eventType === 'mail.email.received'
                                        ? 'audit-received'
                                        : 'audit-success'
                                  }`}
                                  title={hoverText}
                                  data-tooltip={hoverText}
                                >
                                  {entry.eventType === 'mail.email.reopened' ? (
                                    <RotateCcw size={14} />
                                  ) : entry.eventType === 'mail.email.received' ? (
                                    <MailPlus size={14} />
                                  ) : entry.eventType === 'email_replied' ? (
                                    <Reply size={14} />
                                  ) : entry.eventType === 'email_forwarded' ? (
                                    <Forward size={14} />
                                  ) : entry.eventType === 'ticket_created' ? (
                                    <Ticket size={14} />
                                  ) : (
                                    <CheckCircle2 size={14} />
                                  )}
                                  {eventLabel(entry.eventType)}
                                </span>
                              </td>
                              <td>{formatAppDateTime(entry.occurredAt, { month: 'short', day: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' })}</td>
                              <td><span className={entry.breached ? 'audit-breach' : ''}>{entry.reason || (entry.breached ? 'Acknowledged after SLA due time' : '—')}</span></td>
                              <td>
                                <div className="row-action-btns">
                                  {openable && (
                                    <button
                                      type="button"
                                      className="export-button"
                                      style={{ height: 28, padding: '0 10px', fontSize: 12 }}
                                      onClick={() => onReadEmail(openPayload)}
                                      title="View email (read-only)"
                                    >
                                      <MailOpen size={12} /> Open
                                    </button>
                                  )}
                                  {canOfferReopen && (
                                    <button
                                      className="table-reopen"
                                      disabled={!canReopen}
                                      title={canReopen ? `Acknowledged by ${entry.actor} — click to reopen` : 'A supervisor grant for this mailbox is required to reopen'}
                                      onClick={() => onReopen(entry)}
                                    >
                                      <RotateCcw size={12} /> Reopen
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          )
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </article>
          )
        })}

        {groupedHistory.length === 0 && (
          <div className="panel" style={{ padding: 36, textAlign: 'center', color: '#64748b' }}>
            <CheckCircle2 size={20} style={{ color: '#94a3b8', marginBottom: 6 }} />
            <div><b>{history.length ? 'No matching audit records' : 'No audit records yet'}</b></div>
            <p style={{ margin: '6px 0 0' }}>{history.length ? 'Try adjusting your search, date, time, or event filters.' : 'Acknowledgement and reopen events will be recorded here.'}</p>
          </div>
        )}
      </div>
    </section>
  )
}
