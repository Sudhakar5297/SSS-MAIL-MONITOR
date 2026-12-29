import { Activity, AlertTriangle, CheckCircle2, Clock3, ShieldCheck, Unplug } from 'lucide-react'
import { useMemo, useState } from 'react'
import { formatAppDate, formatAppTime } from '../utils/emailTime.js'

const TV_FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'attention', label: 'Attention' },
  { key: 'overdue', label: 'SLA Breached' },
  { key: 'clear', label: 'Healthy' },
]

export default function TvDisplayView({ mailboxes, summary, aggregateOnly = false, now, sourceMode, onExit }) {
  const [filter, setFilter] = useState('all')
  const [compact, setCompact] = useState(false)

  const pendingCount = aggregateOnly ? summary.pending : mailboxes.reduce((sum, mailbox) => sum + mailbox.pendingCount, 0)
  const overdueCount = aggregateOnly ? summary.overdue : mailboxes.reduce((sum, mailbox) => sum + mailbox.overdueCount, 0)
  const totalMailboxCount = aggregateOnly ? summary.totalMailboxes : mailboxes.length
  const connectedCount = aggregateOnly ? summary.connected : mailboxes.filter((mailbox) => mailbox.healthStatus === 'healthy').length

  const states = useMemo(() => mailboxes.map((mailbox) => {
    const status = mailbox.overdueCount ? 'overdue' : mailbox.pendingCount ? 'pending' : mailbox.healthStatus === 'healthy' ? 'clear' : 'offline'
    return { ...mailbox, status }
  }), [mailboxes])

  const visibleStates = useMemo(() => states.filter((m) => {
    if (filter === 'attention') return m.status === 'overdue' || m.status === 'pending'
    if (filter === 'overdue') return m.status === 'overdue'
    if (filter === 'clear') return m.status === 'clear'
    return true
  }), [states, filter])

  return (
    <main className="tv-view tv-noc-theme">
      <header className="tv-header">
        <div className="tv-brand">
          <span className="brand-mark brand-logo-wrap"><img src="/sysnet-logo.png" alt="SYSNET ONE logo" className="brand-logo-img" /></span>
          <div>
            <b>SYSNET ONE</b>
            <span>MAIL MONITORING CENTRE · NOC WALLBOARD</span>
          </div>
        </div>

        <div className={`tv-live ${sourceMode !== 'live' || connectedCount !== totalMailboxCount ? 'tv-demo' : ''}`}>
          <i />
          {sourceMode === 'unconfigured' ? 'SYNC NOT CONFIGURED' : sourceMode !== 'live' || connectedCount !== totalMailboxCount ? 'SYNC DEGRADED' : 'LIVE TELEMETRY'}
          <span>{connectedCount}/{totalMailboxCount} sources</span>
        </div>

        <div className="tv-clock">
          {formatAppTime(now, { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
          <span>{formatAppDate(now, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' })}</span>
        </div>

        <button className="tv-exit" type="button" onClick={onExit}>Exit wallboard</button>
      </header>

      {(sourceMode !== 'live' || connectedCount !== totalMailboxCount) && (
        <div className="tv-health-warning">
          <Unplug size={15} />
          <span>
            <b>{sourceMode === 'unconfigured' ? 'Mailbox synchronization is not configured:' : 'Mailbox synchronization needs attention:'}</b>{' '}
            {sourceMode === 'unconfigured'
              ? 'No real messages are available until Graph access is configured for approved source mailboxes.'
              : 'One or more configured sources are not reporting a healthy sync.'}
          </span>
        </div>
      )}

      <section className="tv-summary">
        <div className="tv-title">
          <div>
            <span className="eyebrow">OPERATIONS OVERVIEW</span>
            <h1>Mailbox health at a glance</h1>
            <p>{aggregateOnly ? 'Aggregate-only view' : `Live status across ${totalMailboxCount} monitored source mailboxes`}</p>
          </div>
          {!aggregateOnly && (
            <div className="tv-controls">
              <div className="tv-filter-pills" role="tablist" aria-label="Wallboard filter">
                {TV_FILTERS.map((opt) => (
                  <button
                    key={opt.key}
                    type="button"
                    className={filter === opt.key ? 'active' : ''}
                    onClick={() => setFilter(opt.key)}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
              <button type="button" className="tv-density-btn" onClick={() => setCompact((c) => !c)}>
                {compact ? 'Standard view' : 'Compact view'}
              </button>
            </div>
          )}
        </div>

        <div className="tv-kpis">
          <div className="tv-kpi-card"><span><Activity size={17} /> MONITORED MAILBOXES</span><b>{totalMailboxCount}<small> / {connectedCount} connected</small></b></div>
          <div className="tv-kpi-card tv-pending-kpi"><span><Clock3 size={17} /> AWAITING ACKNOWLEDGEMENT</span><b>{pendingCount}<small> open deliveries</small></b></div>
          <div className="tv-kpi-card tv-overdue-kpi"><span><AlertTriangle size={17} /> SLA BREACHED</span><b>{overdueCount}<small> require escalation</small></b></div>
          <div className="tv-kpi-card tv-healthy-kpi"><span><CheckCircle2 size={17} /> CONNECTED / HEALTHY</span><b>{connectedCount}<small> healthy connections</small></b></div>
        </div>
      </section>

      {!aggregateOnly && (
        <section className="tv-mailboxes">
          <div className="tv-section-heading">
            <div>
              <h2>Shared mailbox status ({visibleStates.length})</h2>
              <p>Due time is snapshotted for each delivery; health is independent of email counts</p>
            </div>
            <div className="tv-legend">
              <span><i className="legend-dot green" />All clear</span>
              <span><i className="legend-dot amber" />Pending</span>
              <span><i className="legend-dot red" />SLA breached</span>
              <span><i className="legend-dot gray" />Unavailable</span>
            </div>
          </div>

          <div className={`tv-mailbox-grid ${compact ? 'is-compact' : ''}`}>
            {visibleStates.map((mailbox) => {
              const totalOpen = mailbox.pendingCount || 0
              const slaPct = totalOpen > 0 ? Math.max(0, Math.round(((totalOpen - mailbox.overdueCount) / totalOpen) * 100)) : 100
              return (
                <article className={`tv-mailbox-card state-${mailbox.status}`} key={mailbox.id}>
                  <div className="tv-card-top">
                    <b>{mailbox.name}</b>
                    <span className={`status-label ${mailbox.status}`}>
                      {mailbox.status === 'clear' ? 'ALL CLEAR' : mailbox.status === 'overdue' ? 'SLA BREACHED' : mailbox.status === 'pending' ? 'PENDING' : 'UNAVAILABLE'}
                    </span>
                  </div>
                  <span className="tv-category">{mailbox.category} <span>·</span> {mailbox.healthStatus === 'healthy' ? 'Connected' : mailbox.healthStatus === 'error' ? 'Sync error' : 'Not configured'}</span>
                  <div className="tv-card-progress"><span style={{ width: `${slaPct}%` }} /></div>
                  <div className="tv-card-bottom">
                    <span>{mailbox.pendingCount ? `${mailbox.pendingCount} ${mailbox.pendingCount === 1 ? 'delivery' : 'deliveries'} awaiting ack` : mailbox.healthStatus === 'healthy' ? 'No pending emails' : 'Health unverified'}</span>
                    {mailbox.overdueCount > 0 && <b><AlertTriangle size={13} /> {mailbox.overdueCount} overdue</b>}
                  </div>
                </article>
              )
            })}
          </div>
        </section>
      )}

      <footer className="tv-footer">
        <span><ShieldCheck size={14} /> © 2026 SYSNET ONE · Mail Monitoring Centre · Read-only wallboard</span>
        <b>{aggregateOnly ? 'AGGREGATE-ONLY ACCOUNT' : `ACKNOWLEDGEMENT TARGET ${mailboxes.length ? `${Math.round(mailboxes[0].ackSlaSeconds / 60)} MINUTES` : 'NOT CONFIGURED'}`}</b>
      </footer>
    </main>
  )
}
