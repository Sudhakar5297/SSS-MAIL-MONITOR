import { BarChart3, BellRing, CheckCircle2, Download, PieChart, Printer, TrendingUp } from 'lucide-react'
import { useMemo, useState } from 'react'
import { formatAppDate } from '../utils/emailTime.js'

function csvSafeCell(value) {
  const text = String(value ?? '')
  const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}

function SlaDonutChart({ onTimePending, overdue, healthyMailboxes, totalMailboxes }) {
  const [hovered, setHovered] = useState(null)
  const total = Math.max(1, onTimePending + overdue)
  const onTimePct = Math.round((onTimePending / total) * 100)
  const overduePct = 100 - onTimePct

  const segments = [
    { key: 'ontime', label: 'Pending (Within SLA)', value: onTimePending, pct: onTimePct, color: '#f59e0b' },
    { key: 'overdue', label: 'Overdue (SLA Breached)', value: overdue, pct: overduePct, color: '#ef4444' },
  ]

  const radius = 58
  const circumference = 2 * Math.PI * radius
  const onTimeDash = onTimePending + overdue === 0 ? circumference : (onTimePending / total) * circumference
  const overdueDash = onTimePending + overdue === 0 ? 0 : (overdue / total) * circumference

  return (
    <div className="report-donut-wrap">
      <div className="report-donut-svg-box">
        <svg viewBox="0 0 150 150" className="report-donut-svg" aria-label="SLA status breakdown">
          <circle cx="75" cy="75" r={radius} fill="none" stroke="#e2e8f0" strokeWidth="18" />
          {onTimePending + overdue === 0 ? (
            <circle cx="75" cy="75" r={radius} fill="none" stroke="#10b981" strokeWidth="18" />
          ) : (
            <>
              <circle
                cx="75"
                cy="75"
                r={radius}
                fill="none"
                stroke="#f59e0b"
                strokeWidth={hovered === 'ontime' ? '22' : '18'}
                strokeDasharray={`${onTimeDash} ${circumference}`}
                transform="rotate(-90 75 75)"
                style={{ transition: 'all 0.2s ease', cursor: 'pointer' }}
                onMouseEnter={() => setHovered('ontime')}
                onMouseLeave={() => setHovered(null)}
              />
              <circle
                cx="75"
                cy="75"
                r={radius}
                fill="none"
                stroke="#ef4444"
                strokeWidth={hovered === 'overdue' ? '22' : '18'}
                strokeDasharray={`${overdueDash} ${circumference}`}
                strokeDashoffset={-onTimeDash}
                transform="rotate(-90 75 75)"
                style={{ transition: 'all 0.2s ease', cursor: 'pointer' }}
                onMouseEnter={() => setHovered('overdue')}
                onMouseLeave={() => setHovered(null)}
              />
            </>
          )}
        </svg>
        <div className="report-donut-center">
          <b>{onTimePending + overdue}</b>
          <span>Open</span>
        </div>
      </div>

      <div className="report-donut-legend">
        {segments.map((seg) => (
          <div
            key={seg.key}
            className={`report-legend-row ${hovered === seg.key ? 'active' : ''}`}
            onMouseEnter={() => setHovered(seg.key)}
            onMouseLeave={() => setHovered(null)}
          >
            <span className="report-legend-dot" style={{ background: seg.color }} />
            <div>
              <b>{seg.label}</b>
              <small>{seg.value} emails ({seg.pct}%)</small>
            </div>
          </div>
        ))}
        <div className="report-legend-row">
          <span className="report-legend-dot" style={{ background: '#10b981' }} />
          <div>
            <b>Healthy Mailboxes</b>
            <small>{healthyMailboxes} of {totalMailboxes} connected</small>
          </div>
        </div>
      </div>
    </div>
  )
}

function MailboxBarChart({ mailboxes, selectedMailboxId, onSelectMailbox }) {
  const [hoveredId, setHoveredId] = useState('')
  const maxVal = Math.max(1, ...mailboxes.map((m) => Math.max(m.pendingCount, m.overdueCount, m.receivedToday ?? 0)))

  return (
    <div className="report-bars-wrap">
      {mailboxes.map((mailbox) => {
        const pendingPct = Math.round((mailbox.pendingCount / maxVal) * 100)
        const overduePct = Math.round((mailbox.overdueCount / maxVal) * 100)
        const receivedPct = Math.round(((mailbox.receivedToday ?? 0) / maxVal) * 100)
        const isActive = selectedMailboxId === mailbox.id || hoveredId === mailbox.id

        return (
          <button
            type="button"
            key={mailbox.id}
            className={`report-bar-row ${isActive ? 'active' : ''}`}
            onClick={() => onSelectMailbox(selectedMailboxId === mailbox.id ? 'all' : mailbox.id)}
            onMouseEnter={() => setHoveredId(mailbox.id)}
            onMouseLeave={() => setHoveredId('')}
          >
            <div className="report-bar-label">
              <b>{mailbox.name}</b>
              <small>{mailbox.category}</small>
            </div>
            <div className="report-bar-tracks">
              <div className="report-bar-track" title={`Received today: ${mailbox.receivedToday ?? 0}`}>
                <span className="bar-fill received" style={{ width: `${receivedPct}%` }} />
                <em>{mailbox.receivedToday ?? 0}</em>
              </div>
              <div className="report-bar-track" title={`Pending: ${mailbox.pendingCount}`}>
                <span className="bar-fill pending" style={{ width: `${pendingPct}%` }} />
                <em>{mailbox.pendingCount}</em>
              </div>
              <div className="report-bar-track" title={`Overdue: ${mailbox.overdueCount}`}>
                <span className="bar-fill overdue" style={{ width: `${overduePct}%` }} />
                <em>{mailbox.overdueCount}</em>
              </div>
            </div>
          </button>
        )
      })}
      {mailboxes.length === 0 && <div className="report-empty">No mailbox data available.</div>}
    </div>
  )
}

function AuditTrendChart({ history }) {
  const [hoveredIdx, setHoveredIdx] = useState(null)

  const buckets = useMemo(() => {
    const byDay = new Map()
    for (const entry of history) {
      const label = formatAppDate(entry.occurredAt, { month: 'short', day: 'numeric' }) || 'Unknown'
      let row = byDay.get(label)
      if (!row) {
        row = { label, received: 0, acknowledged: 0, reopened: 0 }
        byDay.set(label, row)
      }
      if (entry.eventType === 'mail.email.received') row.received += 1
      else if (entry.eventType === 'mail.email.acknowledged') row.acknowledged += 1
      else if (entry.eventType === 'mail.email.reopened') row.reopened += 1
    }
    return [...byDay.values()].slice(-7)
  }, [history])

  if (!buckets.length) {
    return <div className="report-empty">No audit history events recorded yet.</div>
  }

  const maxY = Math.max(1, ...buckets.map((b) => Math.max(b.received, b.acknowledged, b.reopened)))

  return (
    <div className="report-trend-chart">
      <div className="report-trend-bars">
        {buckets.map((bucket, idx) => (
          <div
            key={bucket.label}
            className={`report-trend-col ${hoveredIdx === idx ? 'active' : ''}`}
            onMouseEnter={() => setHoveredIdx(idx)}
            onMouseLeave={() => setHoveredIdx(null)}
          >
            <div className="report-trend-cols">
              <div className="trend-bar received" style={{ height: `${Math.max(4, Math.round((bucket.received / maxY) * 100))}%` }} title={`Received: ${bucket.received}`} />
              <div className="trend-bar ack" style={{ height: `${Math.max(4, Math.round((bucket.acknowledged / maxY) * 100))}%` }} title={`Acknowledged: ${bucket.acknowledged}`} />
              <div className="trend-bar reopen" style={{ height: `${Math.max(4, Math.round((bucket.reopened / maxY) * 100))}%` }} title={`Reopened: ${bucket.reopened}`} />
            </div>
            <span>{bucket.label}</span>
          </div>
        ))}
      </div>
      {hoveredIdx !== null && buckets[hoveredIdx] && (
        <div className="report-trend-tooltip">
          <b>{buckets[hoveredIdx].label}:</b> {buckets[hoveredIdx].received} received · {buckets[hoveredIdx].acknowledged} acknowledged · {buckets[hoveredIdx].reopened} reopened
        </div>
      )}
    </div>
  )
}

function SlaComplianceChart({ mailboxes }) {
  const [hoveredId, setHoveredId] = useState('')
  if (!mailboxes.length) return <div className="report-empty">No mailbox data available.</div>

  return (
    <div className="report-bars-wrap">
      {mailboxes.map((mailbox) => {
        const open = mailbox.pendingCount ?? 0
        const overdue = mailbox.overdueCount ?? 0
        const compliancePct = open === 0 ? 100 : Math.max(0, Math.round(((open - overdue) / open) * 100))
        const color = compliancePct >= 90 ? '#10b981' : compliancePct >= 70 ? '#f59e0b' : '#ef4444'
        return (
          <div
            key={mailbox.id}
            className={`report-bar-row ${hoveredId === mailbox.id ? 'active' : ''}`}
            onMouseEnter={() => setHoveredId(mailbox.id)}
            onMouseLeave={() => setHoveredId('')}
          >
            <div className="report-bar-label">
              <b>{mailbox.name}</b>
              <small>{open} pending · {overdue} overdue</small>
            </div>
            <div className="report-bar-track" style={{ height: 12 }}>
              <span className="bar-fill" style={{ width: `${compliancePct}%`, background: color }} />
              <em style={{ color, fontWeight: 700 }}>{compliancePct}%</em>
            </div>
          </div>
        )
      })}
    </div>
  )
}

function AlertsPerformanceChart({ alerts }) {
  if (!alerts.length) return <div className="report-empty">No alert schedules recorded yet.</div>

  const byMailbox = new Map()
  for (const alert of alerts) {
    let row = byMailbox.get(alert.mailboxId)
    if (!row) {
      row = { id: alert.mailboxId, name: alert.mailboxName, dispatched: 0, resolved: 0, failed: 0 }
      byMailbox.set(alert.mailboxId, row)
    }
    if (alert.status === 'dispatched') row.dispatched += 1
    if (alert.deliveryStatus === 'acknowledged') row.resolved += 1
    if (alert.status === 'failed') row.failed += 1
  }
  const rows = [...byMailbox.values()]
  const maxVal = Math.max(1, ...rows.map((r) => Math.max(r.dispatched, r.resolved, r.failed)))

  return (
    <div className="report-bars-wrap">
      {rows.map((row) => (
        <div key={row.id} className="report-bar-row">
          <div className="report-bar-label">
            <b>{row.name}</b>
            <small>{row.dispatched} sent · {row.resolved} fixed</small>
          </div>
          <div className="report-bar-tracks">
            <div className="report-bar-track" title={`Dispatched: ${row.dispatched}`}>
              <span className="bar-fill" style={{ width: `${Math.round((row.dispatched / maxVal) * 100)}%`, background: '#6366f1' }} />
              <em>{row.dispatched}</em>
            </div>
            <div className="report-bar-track" title={`Resolved: ${row.resolved}`}>
              <span className="bar-fill" style={{ width: `${Math.round((row.resolved / maxVal) * 100)}%`, background: '#10b981' }} />
              <em>{row.resolved}</em>
            </div>
            <div className="report-bar-track" title={`Failed: ${row.failed}`}>
              <span className="bar-fill overdue" style={{ width: `${Math.round((row.failed / maxVal) * 100)}%` }} />
              <em>{row.failed}</em>
            </div>
          </div>
        </div>
      ))}
    </div>
  )
}

export default function ReportsView({ mailboxes = [], history = [], alerts = [], stats, reportTimezone = 'Asia/Singapore' }) {
  const [categoryFilter, setCategoryFilter] = useState('all')
  const [selectedMailboxId, setSelectedMailboxId] = useState('all')

  const categories = useMemo(
    () => [...new Set(mailboxes.map((m) => m.category))].sort(),
    [mailboxes],
  )

  const filteredMailboxes = useMemo(() => (
    mailboxes.filter((m) => (
      (categoryFilter === 'all' || m.category === categoryFilter) &&
      (selectedMailboxId === 'all' || m.id === selectedMailboxId)
    ))
  ), [mailboxes, categoryFilter, selectedMailboxId])

  const categorySummary = useMemo(() => {
    const map = new Map()
    for (const m of mailboxes) {
      let row = map.get(m.category)
      if (!row) {
        row = { category: m.category, mailboxes: 0, receivedToday: 0, pending: 0, overdue: 0 }
        map.set(m.category, row)
      }
      row.mailboxes += 1
      row.receivedToday += m.receivedToday ?? 0
      row.pending += m.pendingCount ?? 0
      row.overdue += m.overdueCount ?? 0
    }
    return [...map.values()]
  }, [mailboxes])

  const totalPending = filteredMailboxes.reduce((sum, m) => sum + (m.pendingCount ?? 0), 0)
  const totalOverdue = filteredMailboxes.reduce((sum, m) => sum + (m.overdueCount ?? 0), 0)
  const onTimePending = Math.max(0, totalPending - totalOverdue)
  const healthyCount = filteredMailboxes.filter((m) => m.healthStatus === 'healthy').length

  const filteredHistory = useMemo(() => (
    history.filter((entry) => selectedMailboxId === 'all' || entry.mailboxId === selectedMailboxId)
  ), [history, selectedMailboxId])

  const filteredAlerts = useMemo(() => (
    alerts.filter((a) => selectedMailboxId === 'all' || a.mailboxId === selectedMailboxId)
  ), [alerts, selectedMailboxId])

  const exportCsv = () => {
    const header = ['Mailbox', 'Email', 'Category', 'Health Status', 'Received Today', 'Pending', 'Overdue', 'SLA Target (min)', 'Timezone']
    const rows = filteredMailboxes.map((m) => [
      m.name,
      m.email,
      m.category,
      m.healthStatus,
      m.receivedToday ?? 0,
      m.pendingCount ?? 0,
      m.overdueCount ?? 0,
      Math.round((m.ackSlaSeconds ?? 300) / 60),
      reportTimezone,
    ])
    const csv = [header, ...rows].map((row) => row.map(csvSafeCell).join(',')).join('\r\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `sysnet-mail-report-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <section className="reports-page">
      <div className="page-intro">
        <div>
          <span className="eyebrow">ANALYTICS &amp; SLA REPORTING</span>
          <h1>Reports &amp; Insights</h1>
          <p>Interactive mailbox SLA performance, category volume, and audit trends ({reportTimezone})</p>
        </div>
        <div className="row-action-btns no-print">
          <button type="button" className="export-button" onClick={exportCsv} disabled={filteredMailboxes.length === 0}>
            <Download size={14} /> Export CSV
          </button>
          <button type="button" className="rbac-save-button" onClick={() => window.print()}>
            <Printer size={14} /> Print / Save PDF
          </button>
        </div>
      </div>

      <section className="panel reports-filter-bar no-print">
        <label>
          <span>CATEGORY</span>
          <select value={categoryFilter} onChange={(event) => { setCategoryFilter(event.target.value); setSelectedMailboxId('all') }}>
            <option value="all">All Categories</option>
            {categories.map((cat) => <option key={cat} value={cat}>{cat}</option>)}
          </select>
        </label>
        <label>
          <span>MAILBOX</span>
          <select value={selectedMailboxId} onChange={(event) => setSelectedMailboxId(event.target.value)}>
            <option value="all">All Mailboxes</option>
            {mailboxes.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
        <div className="reports-quick-stats">
          <span><b>{filteredMailboxes.length}</b> mailboxes</span>
          <span><b>{stats?.receivedToday ?? 0}</b> received today</span>
          <span style={{ color: '#d97706' }}><b>{totalPending}</b> pending</span>
          <span style={{ color: '#dc2626' }}><b>{totalOverdue}</b> overdue</span>
        </div>
      </section>

      <div className="reports-charts-grid">
        <section className="panel report-card">
          <div className="panel-heading">
            <div>
              <h2><PieChart size={17} /> SLA &amp; Pending Breakdown</h2>
              <p>On-time pending vs. SLA-breached overdue deliveries</p>
            </div>
          </div>
          <SlaDonutChart
            onTimePending={onTimePending}
            overdue={totalOverdue}
            healthyMailboxes={healthyCount}
            totalMailboxes={filteredMailboxes.length}
          />
        </section>

        <section className="panel report-card">
          <div className="panel-heading">
            <div>
              <h2><BarChart3 size={17} /> Mailbox Volume Comparison</h2>
              <p>Click any mailbox row to filter · Received today, Pending, and Overdue</p>
            </div>
            <div className="report-mini-legend">
              <span><i style={{ background: '#3b82f6' }} /> Received</span>
              <span><i style={{ background: '#f59e0b' }} /> Pending</span>
              <span><i style={{ background: '#ef4444' }} /> Overdue</span>
            </div>
          </div>
          <MailboxBarChart
            mailboxes={filteredMailboxes}
            selectedMailboxId={selectedMailboxId}
            onSelectMailbox={setSelectedMailboxId}
          />
        </section>

        <section className="panel report-card">
          <div className="panel-heading">
            <div>
              <h2><TrendingUp size={17} /> Audit Activity Trend</h2>
              <p>Daily received, acknowledged, and reopened events</p>
            </div>
            <div className="report-mini-legend">
              <span><i style={{ background: '#3b82f6' }} /> Received</span>
              <span><i style={{ background: '#10b981' }} /> Ack</span>
              <span><i style={{ background: '#f59e0b' }} /> Reopen</span>
            </div>
          </div>
          <AuditTrendChart history={filteredHistory} />
        </section>

        <section className="panel report-card">
          <div className="panel-heading">
            <div>
              <h2><CheckCircle2 size={17} /> SLA Compliance Rate by Mailbox</h2>
              <p>Percentage of open emails currently within SLA target</p>
            </div>
          </div>
          <SlaComplianceChart mailboxes={filteredMailboxes} />
        </section>

        <section className="panel report-card">
          <div className="panel-heading">
            <div>
              <h2><BellRing size={17} /> Alerts &amp; Resolution Performance</h2>
              <p>Dispatched vs. resolved vs. failed alerts by mailbox</p>
            </div>
            <div className="report-mini-legend">
              <span><i style={{ background: '#6366f1' }} /> Dispatched</span>
              <span><i style={{ background: '#10b981' }} /> Resolved</span>
              <span><i style={{ background: '#ef4444' }} /> Failed</span>
            </div>
          </div>
          <AlertsPerformanceChart alerts={filteredAlerts} />
        </section>

        <section className="panel report-card">
          <div className="panel-heading">
            <div>
              <h2><BarChart3 size={17} /> Category Summary</h2>
              <p>Click a category to filter all report charts</p>
            </div>
          </div>
          <div className="table-scroll">
            <table className="attention-table" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th>Category</th>
                  <th>Mailboxes</th>
                  <th>Received</th>
                  <th>Pending</th>
                  <th>Overdue</th>
                </tr>
              </thead>
              <tbody>
                {categorySummary.map((row) => (
                  <tr
                    key={row.category}
                    style={{ cursor: 'pointer', background: categoryFilter === row.category ? '#eff6ff' : undefined }}
                    onClick={() => setCategoryFilter(categoryFilter === row.category ? 'all' : row.category)}
                  >
                    <td><b>{row.category}</b></td>
                    <td>{row.mailboxes}</td>
                    <td>{row.receivedToday}</td>
                    <td style={{ color: '#d97706', fontWeight: 600 }}>{row.pending}</td>
                    <td style={{ color: row.overdue ? '#dc2626' : 'inherit', fontWeight: row.overdue ? 700 : 400 }}>{row.overdue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </section>
  )
}
