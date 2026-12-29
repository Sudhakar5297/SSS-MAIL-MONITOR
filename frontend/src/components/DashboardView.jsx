import { useCallback, useEffect, useState } from 'react'
import MailboxGrid from './MailboxGrid.jsx'
import { isLate, isPendingWindow, waitText } from '../utils/emailTime.js'

function MailboxSummary({ mailbox, emails, now, onDrillDown }) {
  if (!mailbox) return null
  const mine = emails.filter((email) => email.mailboxEmail === mailbox.email)
  const oldest = [...mine].sort((a, b) => Date.parse(a.receivedAt) - Date.parse(b.receivedAt))[0]
  const pendingCount = mine.filter((email) => isPendingWindow(email, mailbox, now)).length
  const overdueCount = mine.filter((email) => isLate(email, mailbox, now)).length
  const items = [
    { key: 'received_today', label: 'Received today', value: mailbox.receivedToday ?? '—', target: 'mailboxes' },
    { key: 'pending', label: 'Pending', value: pendingCount, target: 'mailboxes' },
    { key: 'overdue', label: 'Overdue', value: overdueCount, target: 'mailboxes' },
    { key: 'pending', label: 'Oldest waiting', value: oldest ? waitText(oldest, now) : 'None', target: 'mailboxes' },
    { key: 'connector_policy', label: 'Response target', value: `${Math.round(mailbox.ackSlaSeconds / 60)} min`, target: 'connector' },
    { key: 'connector_status', label: 'Connection', value: mailbox.healthStatus === 'healthy' ? 'Connected' : mailbox.healthStatus === 'error' ? 'Sync error' : 'Not configured', target: 'connector' },
  ]

  return <div style={{ padding: '0 24px 24px' }}>
    <h2 style={{ margin: 0 }}>{mailbox.name}</h2>
    <p style={{ margin: '4px 0 20px', color: '#64748b' }}>{mailbox.email} · {mailbox.category}</p>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 12 }}>
      {items.map((item) => (
        <button
          key={item.label}
          type="button"
          className="summary-stat-btn"
          onClick={() => onDrillDown?.(item.target, item.key, mailbox.id)}
          title={`Open ${item.label} in ${item.target === 'connector' ? 'Mailbox Connector' : 'Mailbox View'}`}
        >
          <span>{item.label}</span>
          <b>{item.value}</b>
        </button>
      ))}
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

export default function DashboardView({ mailboxes, emails, detailEmails, now, selectedId, onSelect, onDrillDown }) {
  const [summaryOpen, setSummaryOpen] = useState(false)
  const closeSummary = useCallback(() => setSummaryOpen(false), [])
  const selected = mailboxes.find((mailbox) => mailbox.id === selectedId) ?? mailboxes[0]

  const handleDrillDown = (target, filterKey, mailboxId) => {
    setSummaryOpen(false)
    onDrillDown?.(target, filterKey, mailboxId)
  }

  return <>
    <MailboxGrid mailboxes={mailboxes} selectedId={selected?.id} onSelect={(id) => { onSelect(id); setSummaryOpen(true) }} />
    {summaryOpen && selected && (
      <SummaryPopup
        onClose={closeSummary}
        mailbox={selected}
        emails={detailEmails.some((email) => email.mailboxEmail === selected.email) ? detailEmails : emails}
        now={now}
        onDrillDown={handleDrillDown}
      />
    )}
  </>
}
