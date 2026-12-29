import { AlertTriangle, Check, CheckCircle2, Clock3, Download, ExternalLink, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { formatAppDateTime, isLate, waitText } from '../utils/emailTime.js'

function csvSafeCell(value) {
  const text = String(value ?? '')
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}

function breachMinutes(email, mailbox, now) {
  const dueAt = email.dueAt ? Date.parse(email.dueAt) : Date.parse(email.receivedAt) + (mailbox?.ackSlaSeconds ?? 300) * 1000
  return Math.max(1, Math.floor((now - dueAt) / 60000))
}

function formatOverMinutes(overMin) {
  if (!overMin) return '—'
  if (overMin < 60) return `+${overMin}m`
  if (overMin < 1440) return `+${Math.floor(overMin / 60)}h ${overMin % 60}m`
  return `+${Math.floor(overMin / 1440)}d ${Math.floor((overMin % 1440) / 60)}h`
}

export default function SlaBreachesView({
  mailboxes = [],
  emails = [],
  history = [],
  now,
  onAcknowledge,
  onOpen,
  onReadEmail,
  acknowledgingIds = [],
  permissions = {},
}) {
  const [search, setSearch] = useState('')
  const [mailboxFilter, setMailboxFilter] = useState('all')

  const mailboxMap = useMemo(
    () => Object.fromEntries(mailboxes.map((m) => [m.email, m])),
    [mailboxes],
  )

  const breachedEmails = useMemo(() => {
    const query = search.trim().toLowerCase()
    return emails
      .filter((email) => email.status === 'pending')
      .filter((email) => {
        const mb = mailboxMap[email.mailboxEmail]
        if (!mb) return false
        if (!isLate(email, mb, now)) return false
        if (mailboxFilter !== 'all' && mb.id !== mailboxFilter) return false
        if (query && !`${mb.name} ${email.subject} ${email.senderName} ${email.senderAddress}`.toLowerCase().includes(query)) {
          return false
        }
        return true
      })
      .sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt))
  }, [emails, mailboxMap, now, mailboxFilter, search])

  const mailboxBreachStats = useMemo(() => {
    const historicalByMailbox = new Map()
    for (const entry of history) {
      if (entry.breached) {
        historicalByMailbox.set(entry.mailboxId, (historicalByMailbox.get(entry.mailboxId) ?? 0) + 1)
      }
    }
    return mailboxes
      .filter((m) => mailboxFilter === 'all' || m.id === mailboxFilter)
      .map((m) => {
        const activeMine = breachedEmails.filter((e) => e.mailboxEmail === m.email)
        const maxOverMin = activeMine.length
          ? Math.max(...activeMine.map((e) => breachMinutes(e, m, now)))
          : 0
        const histCount = historicalByMailbox.get(m.id) ?? 0
        return {
          mailbox: m,
          activeCount: activeMine.length,
          historicalCount: histCount,
          totalBreaches: activeMine.length + histCount,
          longestBreach: formatOverMinutes(maxOverMin),
          slaMinutes: Math.round((m.ackSlaSeconds ?? 300) / 60),
        }
      })
      .sort((a, b) => b.totalBreaches - a.totalBreaches || b.activeCount - a.activeCount)
  }, [mailboxes, breachedEmails, history, mailboxFilter, now])

  const totalHistoricalBreaches = mailboxBreachStats.reduce((s, r) => s + r.historicalCount, 0)
  const oldestWait = breachedEmails.length ? waitText(breachedEmails[0], now) : 'None'

  const exportCsv = () => {
    const header = ['Mailbox', 'Subject', 'Sender', 'Received At', 'Waiting', 'Breach Duration']
    const rows = breachedEmails.map((email) => {
      const mb = mailboxMap[email.mailboxEmail]
      return [
        mb?.name ?? email.mailboxEmail,
        email.subject,
        `${email.senderName} <${email.senderAddress}>`,
        formatAppDateTime(email.receivedAt),
        waitText(email, now),
        `${formatOverMinutes(breachMinutes(email, mb, now))} over SLA`,
      ]
    })
    const csv = [header, ...rows].map((r) => r.map(csvSafeCell).join(',')).join('\r\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `sysnet-sla-breaches-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <section className="mv-page">
      <div className="page-intro">
        <div>
          <span className="eyebrow">SLA &amp; ALERTS</span>
          <h1>SLA Breaches</h1>
          <p>Per-mailbox breach counts, breach durations, and active overdue emails</p>
        </div>
        <button type="button" className="export-button" onClick={exportCsv} disabled={breachedEmails.length === 0}>
          <Download size={14} /> Export CSV
        </button>
      </div>

      <div className="rbac-summary-grid">
        <article className="panel rbac-summary" style={{ color: '#dc2626' }}>
          <AlertTriangle size={20} />
          <div><span>Active breached emails</span><b>{breachedEmails.length}</b></div>
        </article>
        <article className="panel rbac-summary" style={{ color: '#d97706' }}>
          <Clock3 size={20} />
          <div><span>Oldest breach waiting</span><b>{oldestWait}</b></div>
        </article>
        <article className="panel rbac-summary">
          <CheckCircle2 size={20} />
          <div><span>Total historical breaches</span><b>{breachedEmails.length + totalHistoricalBreaches}</b></div>
        </article>
      </div>

      <section className="panel mv-filter-card">
        <div className="mv-filter-grid" style={{ gridTemplateColumns: 'minmax(220px, 1.8fr) minmax(180px, 1fr) auto' }}>
          <label className="mv-filter-field mv-filter-search">
            <span>SEARCH BREACHED EMAILS</span>
            <div className="mv-input-icon">
              <Search size={15} />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search subject, sender, or mailbox..."
              />
            </div>
          </label>
          <label className="mv-filter-field">
            <span>MAILBOX</span>
            <select value={mailboxFilter} onChange={(event) => setMailboxFilter(event.target.value)}>
              <option value="all">All Mailboxes</option>
              {mailboxes.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
            </select>
          </label>
          <div className="mv-filter-clear">
            <button type="button" className="rbac-pill-btn" disabled={!search && mailboxFilter === 'all'} onClick={() => { setSearch(''); setMailboxFilter('all') }}>
              Clear
            </button>
          </div>
        </div>
      </section>

      <section className="panel connector-configured-list">
        <div className="panel-heading"><div><h2>SLA breach summary by mailbox</h2><p>How many times each mailbox breached SLA and longest active breach duration</p></div></div>
        <div className="table-scroll">
          <table className="attention-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>Mailbox</th>
                <th>Total Breaches</th>
                <th>Active Overdue</th>
                <th>Acknowledged Late</th>
                <th>Longest Breach</th>
                <th>SLA Target</th>
              </tr>
            </thead>
            <tbody>
              {mailboxBreachStats.map((row) => (
                <tr key={row.mailbox.id}>
                  <td><b>{row.mailbox.name}</b><br /><small style={{ color: '#64748b' }}>{row.mailbox.email}</small></td>
                  <td><b>{row.totalBreaches}</b></td>
                  <td style={{ color: row.activeCount ? '#dc2626' : 'inherit', fontWeight: row.activeCount ? 700 : 400 }}>{row.activeCount}</td>
                  <td>{row.historicalCount}</td>
                  <td>{row.longestBreach}</td>
                  <td>{row.slaMinutes} min</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel connector-configured-list">
        <div className="panel-heading"><div><h2>Active overdue emails</h2><p>Emails past their SLA target awaiting acknowledgement</p></div></div>
        <div className="table-scroll">
          <table className="attention-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>Mailbox</th>
                <th>Subject</th>
                <th>From</th>
                <th>Received</th>
                <th>SLA Breach</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {breachedEmails.map((email) => {
                const mb = mailboxMap[email.mailboxEmail]
                const mbPerms = (mb && permissions[mb.id]) || {}
                const acking = acknowledgingIds.includes(email.id)
                return (
                  <tr key={email.id}>
                    <td><span className="table-mailbox">{mb?.name ?? email.mailboxEmail}</span></td>
                    <td>
                      <button type="button" className="subject-link-btn table-subject" onClick={() => onReadEmail?.(email)}>
                        {email.subject || '(no subject)'}
                      </button>
                    </td>
                    <td>
                      <div>{email.senderName}</div>
                      <small style={{ color: '#64748b' }}>{email.senderAddress}</small>
                    </td>
                    <td>{formatAppDateTime(email.receivedAt)}</td>
                    <td>
                      <span className="mv-sla-pill overdue">
                        <AlertTriangle size={12} /> {formatOverMinutes(breachMinutes(email, mb, now))} over SLA
                      </span>
                    </td>
                    <td>
                      <div className="row-action-btns">
                        {mbPerms.canAcknowledge && (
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
                          onClick={() => onOpen(email)}
                        >
                          <ExternalLink size={12} /> Open
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
              {breachedEmails.length === 0 && (
                <tr>
                  <td colSpan={6} style={{ textAlign: 'center', color: '#64748b', padding: 32 }}>
                    <CheckCircle2 size={20} style={{ color: '#10b981', marginBottom: 6 }} />
                    <div><b>No active SLA breaches</b></div>
                    <small>All pending emails are currently within their acknowledgement SLA target.</small>
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </section>
  )
}
