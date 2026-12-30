import { AlertCircle, BellOff, Check, CheckCircle2, Clock3, Download, MailOpen, Search } from 'lucide-react'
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

export default function MissedAlertsView({
  missedAlerts = [],
  mailboxes = [],
  onAcknowledge,
  onReadEmail,
  acknowledgingIds = [],
  permissions = {},
}) {
  const [search, setSearch] = useState('')
  const [mailboxFilter, setMailboxFilter] = useState('all')
  const [stateFilter, setStateFilter] = useState('all')

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    return missedAlerts.filter((item) => {
      if (mailboxFilter !== 'all' && item.mailboxId !== mailboxFilter) return false
      if (stateFilter === 'active' && item.deliveryStatus !== 'pending') return false
      if (stateFilter === 'resolved' && item.deliveryStatus !== 'acknowledged') return false
      if (
        query
        && !`${item.mailboxName} ${item.mailboxEmail} ${item.subject} ${item.supervisorEmail} ${item.senderAddress}`
          .toLowerCase()
          .includes(query)
      ) {
        return false
      }
      return true
    })
  }, [missedAlerts, mailboxFilter, stateFilter, search])

  const activeMissed = useMemo(
    () => filtered.filter((item) => item.deliveryStatus === 'pending').length,
    [filtered],
  )
  const avgDelay = useMemo(() => {
    if (!filtered.length) return null
    return Math.round(filtered.reduce((sum, item) => sum + (item.responseDelaySeconds || 0), 0) / filtered.length)
  }, [filtered])
  const impactedMailboxes = useMemo(
    () => new Set(filtered.map((item) => item.mailboxId)).size,
    [filtered],
  )

  const exportCsv = () => {
    const header = [
      'Mailbox',
      'Subject',
      'Sender',
      'First-Level Supervisor',
      'Number of Alerts',
      'Channel',
      'Alert Sent At',
      'Missed Threshold (5m)',
      'Response Delay',
      'Status',
      'Acknowledged By',
    ]
    const rows = filtered.map((item) => [
      item.mailboxName,
      item.subject,
      `${item.senderName} <${item.senderAddress}>`,
      item.supervisorEmail || '—',
      item.attempts ?? 1,
      item.channel,
      formatAppDateTime(item.alertSentAt),
      formatAppDateTime(item.missedAt),
      formatDuration(item.responseDelaySeconds),
      item.deliveryStatus === 'pending' ? 'Unacknowledged' : 'Acknowledged late',
      item.acknowledgedBy || '',
    ])
    const csv = [header, ...rows].map((row) => row.map(csvSafeCell).join(',')).join('\r\n')
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' })
    const url = URL.createObjectURL(blob)
    const link = document.createElement('a')
    link.href = url
    link.download = `sysnet-missed-alerts-${new Date().toISOString().slice(0, 10)}.csv`
    link.click()
    URL.revokeObjectURL(url)
  }

  return (
    <section className="mv-page">
      <div className="page-intro">
        <div>
          <span className="eyebrow">SLA &amp; ALERTS</span>
          <h1>Missed Alerts</h1>
          <p>First-level supervisor alerts not acknowledged within 5 minutes of dispatch</p>
        </div>
        <button type="button" className="export-button" onClick={exportCsv} disabled={filtered.length === 0}>
          <Download size={14} /> Export CSV
        </button>
      </div>

      <div className="kpi-grid" style={{ gridTemplateColumns: 'repeat(4, minmax(0, 1fr))' }}>
        <article className="kpi-card kpi-red">
          <div className="kpi-top"><span>Total missed alerts</span><span className="kpi-icon"><BellOff size={16} /></span></div>
          <div className="kpi-value">{filtered.length}</div>
          <div className="kpi-detail">Exceeded 5-minute alert response</div>
        </article>
        <article className="kpi-card kpi-amber">
          <div className="kpi-top"><span>Still unacknowledged</span><span className="kpi-icon"><AlertCircle size={16} /></span></div>
          <div className="kpi-value">{activeMissed}</div>
          <div className="kpi-detail">Immediate supervisor attention</div>
        </article>
        <article className="kpi-card kpi-purple">
          <div className="kpi-top"><span>Avg response delay</span><span className="kpi-icon"><Clock3 size={16} /></span></div>
          <div className="kpi-value">{formatDuration(avgDelay)}</div>
          <div className="kpi-detail">Time after alert dispatch</div>
        </article>
        <article className="kpi-card kpi-blue">
          <div className="kpi-top"><span>Mailboxes impacted</span><span className="kpi-icon"><CheckCircle2 size={16} /></span></div>
          <div className="kpi-value">{impactedMailboxes}</div>
          <div className="kpi-detail">With missed supervisor alerts</div>
        </article>
      </div>

      <section className="panel mv-filter-card">
        <div className="mv-filter-grid" style={{ gridTemplateColumns: 'minmax(220px, 1.8fr) repeat(2, minmax(160px, 1fr))' }}>
          <label className="mv-filter-field mv-filter-search">
            <span>SEARCH MISSED ALERTS</span>
            <div className="mv-input-icon">
              <Search size={15} />
              <input
                type="search"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search mailbox, subject, or supervisor..."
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
            <span>STATE</span>
            <select value={stateFilter} onChange={(event) => setStateFilter(event.target.value)}>
              <option value="all">All States</option>
              <option value="active">Still Unacknowledged</option>
              <option value="resolved">Acknowledged Late</option>
            </select>
          </label>
        </div>
      </section>

      <section className="panel table-panel">
        <div className="panel-heading">
          <div>
            <h2>Missed Supervisor Alerts</h2>
            <p>Alerts that remained unacknowledged 5 minutes after reaching the first-level supervisor</p>
          </div>
        </div>
        <div className="table-scroll">
          <table className="attention-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>Mailbox</th>
                <th>Subject</th>
                <th>Supervisor</th>
                <th>No. of Alerts</th>
                <th>Channel</th>
                <th>Alert Sent</th>
                <th>Delay</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((item) => {
                const mbPerms = permissions[item.mailboxId] || {}
                const acking = acknowledgingIds.includes(item.deliveryId)
                return (
                  <tr key={item.id}>
                    <td><span className="table-mailbox">{item.mailboxName}</span></td>
                    <td>
                      <button
                        type="button"
                        className="subject-link-btn table-subject"
                        onClick={() => onReadEmail?.({
                          id: item.deliveryId,
                          mailboxId: item.mailboxId,
                          mailboxName: item.mailboxName,
                          mailboxEmail: item.mailboxEmail,
                          subject: item.subject,
                          senderName: item.senderName,
                          senderAddress: item.senderAddress,
                          receivedAt: item.alertSentAt,
                          status: item.deliveryStatus,
                          version: item.version,
                          readOnly: item.deliveryStatus !== 'pending',
                        })}
                      >
                        {item.subject || '(no subject)'}
                      </button>
                    </td>
                    <td>
                      <div>{item.supervisorEmail || 'Not configured'}</div>
                      {item.escalationLevel >= 2 && (
                        <small style={{ color: '#b91c1c' }}>L1 → L2 Escalated</small>
                      )}
                    </td>
                    <td>
                      <span className={`mv-badge ${(item.attempts ?? 1) >= 3 ? 'overdue' : 'pending'}`}>
                        {item.attempts ?? 1} {(item.attempts ?? 1) === 1 ? 'alert' : 'alerts'}
                      </span>
                    </td>
                    <td><span className="mv-badge neutral" style={{ textTransform: 'uppercase' }}>{item.channel}</span></td>
                    <td>{formatAppDateTime(item.alertSentAt)}</td>
                    <td style={{ color: '#dc2626', fontWeight: 600 }}>{formatDuration(item.responseDelaySeconds)}</td>
                    <td>
                      {item.deliveryStatus === 'pending' ? (
                        <span className="mv-sla-pill overdue">Missed · Pending</span>
                      ) : (
                        <span className="mv-badge ok" title={`Acknowledged by ${item.acknowledgedBy || ''}`}>
                          Acked Late
                        </span>
                      )}
                    </td>
                    <td>
                      <div className="row-action-btns">
                        {item.deliveryStatus === 'pending' && mbPerms.canAcknowledge && onAcknowledge && (
                          <button
                            type="button"
                            className="ack-button"
                            style={{ height: 28, padding: '0 10px', fontSize: 12 }}
                            disabled={acking}
                            onClick={() => onAcknowledge({
                              id: item.deliveryId,
                              version: item.version,
                              mailboxId: item.mailboxId,
                            })}
                          >
                            <Check size={13} /> {acking ? 'Saving…' : 'Acknowledge'}
                          </button>
                        )}
                        <button
                          type="button"
                          className="export-button"
                          style={{ height: 28, padding: '0 10px', fontSize: 12 }}
                          onClick={() => onReadEmail?.({
                            id: item.deliveryId,
                            mailboxId: item.mailboxId,
                            mailboxName: item.mailboxName,
                            mailboxEmail: item.mailboxEmail,
                            subject: item.subject,
                            senderName: item.senderName,
                            senderAddress: item.senderAddress,
                            receivedAt: item.alertSentAt,
                            status: item.deliveryStatus,
                            version: item.version,
                            readOnly: item.deliveryStatus !== 'pending',
                          })}
                        >
                          <MailOpen size={12} /> Open
                        </button>
                      </div>
                    </td>
                  </tr>
                )
              })}
              {filtered.length === 0 && (
                <tr>
                  <td colSpan={9} style={{ textAlign: 'center', color: '#64748b', padding: 32 }}>
                    <CheckCircle2 size={20} style={{ color: '#10b981', marginBottom: 6 }} />
                    <div><b>No missed supervisor alerts</b></div>
                    <small>All supervisor alerts were acknowledged within the 5-minute window.</small>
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
