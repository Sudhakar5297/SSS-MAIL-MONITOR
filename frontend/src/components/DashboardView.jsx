import { useCallback, useEffect, useState } from 'react'
import MailboxGrid from './MailboxGrid.jsx'
import { isLate, waitText, formatAppDateTime } from '../utils/emailTime.js'

const controlStyle = { height: 34, padding: '0 10px', border: '1px solid #cbd5e3', borderRadius: 6, background: '#fff', font: 'inherit', fontSize: 13 }

function MailboxSummary({ mailbox, emails, now }) {
  if (!mailbox) return null
  const mine = emails.filter((email) => email.mailboxEmail === mailbox.email)
  const oldest = [...mine].sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt))[0]
  const items = [
    ['Received today', mailbox.receivedToday ?? '—'],
    ['Pending', mine.length >= 100 ? '100+' : mine.length],
    ['Overdue', mine.filter((email) => isLate(email, mailbox, now)).length],
    ['Oldest waiting', oldest ? waitText(oldest, now) : 'None'],
    ['Response target', `${Math.round(mailbox.ackSlaSeconds / 60)} min`],
    ['Connection', mailbox.healthStatus === 'healthy' ? 'Connected' : mailbox.healthStatus === 'error' ? 'Sync error' : 'Not configured'],
  ]

  return <div style={{ padding: '0 24px 24px' }}>
    <h2 style={{ margin: 0 }}>{mailbox.name}</h2>
    <p style={{ margin: '4px 0 20px' }}>{mailbox.email} · {mailbox.category}</p>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(120px, 1fr))', gap: 20 }}>
      {items.map(([label, value]) => <div key={label}>
        <div style={{ fontSize: 12, color: '#5b6b80' }}>{label}</div>
        <b style={{ fontSize: 20 }}>{value}</b>
      </div>)}
    </div>
  </div>
}

function SummaryPopup({ onClose, ...props }) {
  useEffect(() => {
    const closeOnEscape = (event) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onClose])

  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="email-modal" role="dialog" aria-modal="true" aria-label="Mailbox summary">
      <div style={{ display: 'flex', justifyContent: 'flex-end', padding: '8px 12px 0' }}>
        <button className="modal-close" type="button" onClick={onClose} aria-label="Close summary">×</button>
      </div>
      <MailboxSummary {...props} />
    </section>
  </div>
}

function GroupedAttention({ emails, mailboxes, now, onOpen, hasMore, onLoadMore }) {
  const [query, setQuery] = useState('')
  const [category, setCategory] = useState('all')
  const [status, setStatus] = useState('all')
  const [sort, setSort] = useState('pending')

  const text = query.trim().toLowerCase()
  const groups = mailboxes
    .filter((mailbox) => category === 'all' || mailbox.category === category)
    .map((mailbox) => {
      const rows = emails
        .filter((email) => email.mailboxEmail === mailbox.email)
        .filter((email) => status === 'all' || (status === 'overdue') === isLate(email, mailbox, now))
        .filter((email) => `${mailbox.name} ${email.subject} ${email.senderName} ${email.senderAddress}`.toLowerCase().includes(text))
        .sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt))
      return { mailbox, rows, overdue: rows.filter((email) => isLate(email, mailbox, now)).length, oldest: rows[0] ? now - Date.parse(rows[0].receivedAt) : 0 }
    })
    .filter((group) => group.rows.length)
    .sort((a, b) =>
      sort === 'name' ? a.mailbox.name.localeCompare(b.mailbox.name)
        : sort === 'overdue' ? b.overdue - a.overdue
          : sort === 'oldest' ? b.oldest - a.oldest
            : b.rows.length - a.rows.length)

  return <section className="panel" style={{ marginTop: 20 }}>
    <div className="panel-heading attention-heading" style={{ flexWrap: 'wrap', gap: 10 }}>
      <div><h2>Emails needing attention</h2><p>Grouped by mailbox</p></div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
        <input style={controlStyle} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search subject or sender" />
        <select style={controlStyle} aria-label="Category" value={category} onChange={(event) => setCategory(event.target.value)}>
          <option value="all">All categories</option>
          {[...new Set(mailboxes.map((mailbox) => mailbox.category))].map((name) => <option key={name} value={name}>{name}</option>)}
        </select>
        <select style={controlStyle} aria-label="Status" value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="all">All statuses</option>
          <option value="overdue">Overdue</option>
          <option value="ontime">Within target</option>
        </select>
        <select style={controlStyle} aria-label="Sort" value={sort} onChange={(event) => setSort(event.target.value)}>
          <option value="pending">Most pending</option>
          <option value="overdue">Most overdue</option>
          <option value="oldest">Longest waiting</option>
          <option value="name">Mailbox name</option>
        </select>
      </div>
    </div>

    {groups.map(({ mailbox, rows, overdue }) => <details key={mailbox.id} open>
      <summary style={{ padding: '10px 16px', background: '#f3f6fa', cursor: 'pointer', fontSize: 13 }}>
        <b>{mailbox.name}</b> · {rows.length} pending · <span style={{ color: overdue ? '#c53030' : 'inherit' }}>{overdue} overdue</span>
      </summary>
      <div className="table-scroll">
        <table className="attention-table" style={{ width: '100%', tableLayout: 'fixed' }}>
          <thead><tr><th style={{ width: '40%' }}>Subject</th><th style={{ width: '28%' }}>From</th><th>Received</th><th>Waiting</th><th>Action</th></tr></thead>
          <tbody>{rows.map((email) => <tr key={email.id}>
            <td>{email.subject || '(no subject)'}</td>
            <td>{email.senderName}<br /><small>{email.senderAddress}</small></td>
            <td>{formatAppDateTime(email.receivedAt)}</td>
            <td style={{ color: isLate(email, mailbox, now) ? '#c53030' : 'inherit' }}>{waitText(email, now)}</td>
            <td><button className="export-button" type="button" onClick={() => onOpen(email)}>Open</button></td>
          </tr>)}</tbody>
        </table>
      </div>
    </details>)}

    {!groups.length && <div className="table-empty"><b>{mailboxes.some((mailbox) => mailbox.healthStatus === 'error') ? 'No emails to show. A mailbox is not syncing.' : 'No emails match'}</b></div>}
    {hasMore && <div className="table-footer"><button className="export-button" type="button" onClick={onLoadMore}>Load more emails</button></div>}
  </section>
}

export default function DashboardView({ mailboxes, emails, detailEmails, now, selectedId, onSelect, onOpen, hasMore, onLoadMore }) {
  const [summaryOpen, setSummaryOpen] = useState(false)
  const closeSummary = useCallback(() => setSummaryOpen(false), [])
  const selected = mailboxes.find((mailbox) => mailbox.id === selectedId) ?? mailboxes[0]

  return <>
    <MailboxGrid mailboxes={mailboxes} selectedId={selected?.id} onSelect={(id) => { onSelect(id); setSummaryOpen(true) }} />
    {summaryOpen && selected && <SummaryPopup onClose={closeSummary} mailbox={selected} emails={detailEmails.some((email) => email.mailboxEmail === selected.email) ? detailEmails : emails} now={now} />}
    <GroupedAttention emails={emails} mailboxes={mailboxes} now={now} onOpen={onOpen} hasMore={hasMore} onLoadMore={onLoadMore} />
  </>
}