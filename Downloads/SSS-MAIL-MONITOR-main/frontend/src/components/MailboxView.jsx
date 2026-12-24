import { useState } from 'react'
import MailboxDetail from './MailboxDetail.jsx'
import { isLate } from '../utils/emailTime.js'

export default function MailboxView({ mailboxes, emails, detailEmails, now, selectedId, onSelect, onConnect, ...detailProps }) {
  const [openId, setOpenId] = useState('')
  const connected = mailboxes.filter((mailbox) => mailbox.healthStatus === 'healthy')
  const opened = connected.find((mailbox) => mailbox.id === openId && mailbox.id === selectedId)
  const open = (id) => { setOpenId(id); onSelect(id) }

  const rows = connected.map((mailbox) => {
    const mine = emails.filter((email) => email.mailboxEmail === mailbox.email)
    return {
      mailbox,
      received: mailbox.receivedToday ?? '—',
      pending: mailbox.pendingCount ?? mine.length,
      overdue: mailbox.overdueCount ?? mine.filter((email) => isLate(email, mailbox, now)).length,
    }
  })
  const total = (key) => rows.every((row) => typeof row[key] === 'number') ? rows.reduce((sum, row) => sum + row[key], 0) : '—'

  if (!connected.length) {
    return <div className="panel" style={{ padding: 32, textAlign: 'center' }}>
      <b>No connected mailboxes</b>
      <p>{mailboxes.length} mailbox(es) are hidden because they are not syncing.</p>
      {onConnect && <button className="export-button" type="button" onClick={onConnect}>Open Mailbox Connector</button>}
    </div>
  }

  return <>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 12, marginBottom: 20 }}>
      {connected.map((mailbox) => <button key={mailbox.id} type="button" className="panel" aria-pressed={opened?.id === mailbox.id} onClick={() => open(mailbox.id)}
        style={{ padding: 16, textAlign: 'left', cursor: 'pointer', font: 'inherit', border: opened?.id === mailbox.id ? '2px solid #1d4f86' : '1px solid #dbe2ec' }}>
        <b>{mailbox.name}</b>
        <div style={{ fontSize: 12, color: '#5b6b80' }}>{mailbox.email}</div>
      </button>)}
    </div>

    {opened && <div style={{ marginBottom: 20 }}>
      <MailboxDetail {...detailProps} mailbox={opened} now={now} emails={detailEmails.filter((email) => email.mailboxEmail === opened.email)} permissions={detailProps.permissions[opened.id] ?? {}} />
    </div>}

    <section className="panel">
      <div className="panel-heading attention-heading"><div><h2>Mailbox counts</h2><p>Select a mailbox name to see its emails</p></div></div>
      <div className="table-scroll"><table className="attention-table" style={{ width: '100%' }}>
        <thead><tr><th>Mailbox</th><th>Received today</th><th>Pending</th><th>Overdue</th></tr></thead>
        <tbody>
          {rows.map(({ mailbox, received, pending, overdue }) => <tr key={mailbox.id}>
            <td><button type="button" onClick={() => open(mailbox.id)} style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', font: 'inherit', color: '#1d4f86' }}>{mailbox.name}</button></td>
            <td>{received}</td><td>{pending}</td><td style={{ color: overdue ? '#c53030' : 'inherit' }}>{overdue}</td>
          </tr>)}
          <tr><td><b>Total</b></td><td><b>{total('received')}</b></td><td><b>{total('pending')}</b></td><td><b>{total('overdue')}</b></td></tr>
        </tbody>
      </table></div>
    </section>
  </>
}