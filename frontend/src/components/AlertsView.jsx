import { AlertCircle, BellRing, CheckCircle2, Clock3, Download, Search } from 'lucide-react'
import { useMemo, useState } from 'react'
import { formatAppDateTime } from '../utils/emailTime.js'

function csvSafeCell(value) {
  const text = String(value ?? '')
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}

function formatDuration(seconds) {
  if (seconds === null || seconds === undefined) return '—'
  const min = Math.floor(seconds / 60)
  if (min < 60) return `${min}m`
  if (min < 1440) return `${Math.floor(min / 60)}h ${min % 60}m`
  return `${Math.floor(min / 1440)}d ${Math.floor((min % 1440) / 60)}h`
}

export default function AlertsView({ alerts = [], mailboxes = [] }) {
  const [search, setSearch] = useState('')
  const [mailboxFilter, setMailboxFilter] = useState('all')
  const [statusFilter, setStatusFilter] = useState('all')

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    return alerts.filter((item) => {
      if (mailboxFilter !== 'all' && item.mailboxId !== mailboxFilter) return false
      if (statusFilter !== 'all' && item.status !== statusFilter) return false
      if (query && !`${item.mailboxName} ${item.mailboxEmail} ${item.subject} ${item.senderAddress} ${item.lastError ?? ''}`.toLowerCase().includes(query)) {
        return false
      }
      return true
    })
  }, [alerts, mailboxFilter, statusFilter, search])

  const mailboxSummary = useMemo(() => {
    const map = new Map()
    for (const item of filtered) {
      let row = map.get(item.mailboxId)
      if (!row) {
        row = {
          mailboxId: item.mailboxId,
          mailboxName: item.mailboxName,
          mailboxEmail: item.mailboxEmail,
          total: 0,
          dispatched: 0,
          active: 0,
          resolved: 0,
          durationSum: 0,
          fixSum: 0,
          fixCount: 0,
        }
        map.set(item.mailboxId, row)
      }
      row.total += 1
      if (item.status === 'dispatched') row.dispatched += 1
      if (item.status === 'pending' || item.status === 'retrying') row.active += 1
      if (item.deliveryStatus === 'acknowledged') row.resolved += 1
      row.durationSum += item.alertDurationSeconds ?? 0
      if (item.fixSeconds !== null && item.fixSeconds !== undefined) {
        row.fixSum += item.fixSeconds
        row.fixCount += 1
      }
    }
    return [...map.values()].sort((a, b) => b.total - a.total)
  }, [filtered])

  const stats = useMemo(() => {
    const dispatched = filtered.filter((a) => a.status === 'dispatched').length
    const active = filtered.filter((a) => a.status === 'pending' || a.status === 'retrying').length
    const fixed = filtered.filter((a) => a.fixSeconds !== null && a.fixSeconds !== undefined)
    const avgFix = fixed.length ? Math.round(fixed.reduce((s, a) => s + a.fixSeconds, 0) / fixed.length) : null
    return { total: filtered.length, dispatched, active, avgFix }
  }, [filtered])

  const exportCsv = () => {
    const header = [
      'Mailbox',
      'Email',
      'Subject',
      'First-Level Supervisor',
      'Higher-Level Supervisor',
      'Higher-Level Escalated',
      'Channel',
      'Status',
      'Alerts Sent',
      'Alert Duration',
      'Time to Fix',
      'First Sent At',
      'Acknowledged By',
      'Error',
    ]
    const rows = filtered.map((a) => [
      a.mailboxName,
      a.mailboxEmail,
      a.subject,
      a.firstLevelSupervisorEmail || '—',
      a.higherLevelSupervisorEmail || '—',
      a.higherLevelNotified ? 'Yes' : 'No',
      (a.channel || 'mail').toUpperCase(),
      a.status,
      a.attempts,
      formatDuration(a.alertDurationSeconds),
      formatDuration(a.fixSeconds),
      formatAppDateTime(a.dispatchedAt || a.dueAt),
      a.acknowledgedBy || '',
      a.lastError || '',
    ])
    const csv = [header, ...rows].map((r) => r.map(csvSafeCell).join(',')).join('\r\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `sysnet-alerts-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <section className="mv-page">
      <div className="page-intro">
        <div>
          <span className="eyebrow">SLA &amp; ALERTS</span>
          <h1>Alerts</h1>
          <p>Track which mailboxes received alerts, alert duration, and time taken to resolve</p>
        </div>
        <button type="button" className="export-button" onClick={exportCsv} disabled={filtered.length === 0}>
          <Download size={14} /> Export CSV
        </button>
      </div>

      <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
        <article className="kpi-card kpi-blue">
          <div className="kpi-top"><span>Total alerts</span><span className="kpi-icon"><BellRing size={16} /></span></div>
          <div className="kpi-value">{stats.total}</div>
          <div className="kpi-detail">Across {mailboxSummary.length} mailboxes</div>
        </article>
        <article className="kpi-card kpi-amber">
          <div className="kpi-top"><span>Active / Retrying</span><span className="kpi-icon"><AlertCircle size={16} /></span></div>
          <div className="kpi-value">{stats.active}</div>
          <div className="kpi-detail">Awaiting dispatch or resolution</div>
        </article>
        <article className="kpi-card kpi-purple">
          <div className="kpi-top"><span>Dispatched</span><span className="kpi-icon"><CheckCircle2 size={16} /></span></div>
          <div className="kpi-value">{stats.dispatched}</div>
          <div className="kpi-detail">Escalation alerts sent</div>
        </article>
        <article className="kpi-card kpi-green">
          <div className="kpi-top"><span>Avg time to fix</span><span className="kpi-icon"><Clock3 size={16} /></span></div>
          <div className="kpi-value">{formatDuration(stats.avgFix)}</div>
          <div className="kpi-detail">From alert to acknowledgement</div>
        </article>
      </div>

      <section className="panel mv-filter-card">
        <div className="mv-filter-grid" style={{ gridTemplateColumns: 'minmax(220px, 1.8fr) repeat(2, minmax(160px, 1fr)) auto' }}>
          <label className="mv-filter-field mv-filter-search">
            <span>SEARCH ALERTS</span>
            <div className="mv-input-icon">
              <Search size={15} />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search mailbox, subject, or error..."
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
          <label className="mv-filter-field">
            <span>ALERT STATUS</span>
            <select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
              <option value="all">All Statuses</option>
              <option value="pending">Pending</option>
              <option value="dispatched">Dispatched</option>
              <option value="retrying">Retrying</option>
              <option value="cancelled">Cancelled</option>
              <option value="failed">Failed</option>
            </select>
          </label>
          <div className="mv-filter-clear">
            <button type="button" className="rbac-pill-btn" disabled={!search && mailboxFilter === 'all' && statusFilter === 'all'} onClick={() => { setSearch(''); setMailboxFilter('all'); setStatusFilter('all') }}>
              Clear
            </button>
          </div>
        </div>
      </section>

      <section className="panel connector-configured-list">
        <div className="panel-heading"><div><h2>Alerts by mailbox</h2><p>Summary of alerts sent, active duration, and average resolution time per mailbox</p></div></div>
        <div className="table-scroll">
          <table className="attention-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>Mailbox</th>
                <th>Total Alerts</th>
                <th>Dispatched</th>
                <th>Active</th>
                <th>Resolved</th>
                <th>Avg Alert Duration</th>
                <th>Avg Time to Fix</th>
              </tr>
            </thead>
            <tbody>
              {mailboxSummary.map((row) => (
                <tr key={row.mailboxId}>
                  <td><b>{row.mailboxName}</b><br /><small style={{ color: '#64748b' }}>{row.mailboxEmail}</small></td>
                  <td><b>{row.total}</b></td>
                  <td>{row.dispatched}</td>
                  <td style={{ color: row.active ? '#d97706' : 'inherit', fontWeight: row.active ? 600 : 400 }}>{row.active}</td>
                  <td style={{ color: '#059669', fontWeight: 600 }}>{row.resolved}</td>
                  <td>{formatDuration(row.total ? Math.round(row.durationSum / row.total) : null)}</td>
                  <td>{formatDuration(row.fixCount ? Math.round(row.fixSum / row.fixCount) : null)}</td>
                </tr>
              ))}
              {mailboxSummary.length === 0 && (
                <tr><td colSpan={7} style={{ textAlign: 'center', color: '#64748b', padding: 24 }}>No alert schedules recorded yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      <section className="panel connector-configured-list">
        <div className="panel-heading"><div><h2>Sent alerts log</h2><p>Only emails for which supervisor or higher-level alerts were actually dispatched</p></div></div>
        <div className="table-scroll">
          <table className="attention-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>Mailbox</th>
                <th>Subject</th>
                <th>First-Level Supervisor</th>
                <th>Higher-Level Supervisor</th>
                <th>Channel</th>
                <th>Alerts Sent</th>
                <th>Alert Duration</th>
                <th>Time to Fix</th>
                <th>First Sent At</th>
                <th>Resolution / Note</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => (
                <tr key={item.id}>
                  <td><span className="table-mailbox">{item.mailboxName}</span></td>
                  <td><span className="table-subject">{item.subject || '(no subject)'}</span></td>
                  <td>{item.firstLevelSupervisorEmail || '—'}</td>
                  <td>
                    {item.higherLevelNotified ? (
                      <div>
                        <span className="mv-badge overdue" style={{ marginRight: 6 }}>Escalated</span>
                        <small style={{ color: '#0f172a', fontWeight: 600 }}>{item.higherLevelSupervisorEmail || 'Teams'}</small>
                      </div>
                    ) : (
                      <span style={{ color: '#94a3b8' }}>—</span>
                    )}
                  </td>
                  <td><span className="mv-badge neutral" style={{ textTransform: 'uppercase' }}>{item.channel || 'mail'}</span></td>
                  <td>
                    <span className={`mv-badge ${(item.attempts ?? 0) >= 3 ? 'overdue' : 'pending'}`}>
                      {item.attempts}
                    </span>
                  </td>
                  <td>{formatDuration(item.alertDurationSeconds)}</td>
                  <td>{formatDuration(item.fixSeconds)}</td>
                  <td>{formatAppDateTime(item.dispatchedAt || item.dueAt)}</td>
                  <td>
                    {item.acknowledgedBy
                      ? `Fixed by ${item.acknowledgedBy}`
                      : item.lastError || (item.deliveryStatus === 'acknowledged' ? 'Resolved' : 'Pending acknowledgement')}
                  </td>
                </tr>
              ))}
              {filtered.length === 0 && (
                <tr><td colSpan={10} style={{ textAlign: 'center', color: '#64748b', padding: 24 }}>No alerts have been sent yet matching your filters.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </section>
  )
}
