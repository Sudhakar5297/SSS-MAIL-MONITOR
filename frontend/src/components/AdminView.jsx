import { useState } from 'react'
import { Clock3, Mail, Search, ShieldCheck } from 'lucide-react'

export default function AdminView({ mailboxes, connectedCount }) {
  const [query, setQuery] = useState('')
  const visible = mailboxes.filter((mailbox) => `${mailbox.name} ${mailbox.email} ${mailbox.category}`.toLowerCase().includes(query.toLowerCase()))
  const defaultSla = mailboxes.length ? Math.round(mailboxes[0].ackSlaSeconds / 60) : null

  return <section className="admin-view">
    <div className="page-intro"><div><span className="eyebrow">SYSTEM CONFIGURATION</span><h1>Administration</h1><p>Mailbox inventory and current policy. Configuration changes are not enabled.</p></div></div>
    <div className="admin-settings-grid">
      <article className="panel setting-card"><div className="setting-icon"><Clock3 size={18} /></div><div className="setting-heading"><h2>Acknowledgement SLA</h2><p>Configured per source mailbox after policy approval.</p></div><div className="sla-setting-value"><b>{defaultSla ?? '—'}</b><span>{defaultSla ? 'minutes' : 'not set'}</span></div><div className="setting-foot setting-foot-warning"><span className="setting-warning-dot" /> No source mailbox policy configured <span className="setting-foot-copy">Due time is stored for each delivery</span></div></article>
      <article className="panel setting-card"><div className="setting-icon green"><ShieldCheck size={18} /></div><div className="setting-heading"><h2>Mailbox connectivity</h2><p>Health reflects the most recent successful Graph folder sync.</p></div><div className="connection-setting"><b>{connectedCount} / {mailboxes.length}</b><span>Sources</span></div><div className="setting-foot setting-foot-warning"><span className="setting-warning-dot" /> Configure only approved mailbox scopes <span className="setting-foot-copy">Onboarding is managed outside this view</span></div></article>
    </div>
    <section className="panel admin-mailboxes"><div className="panel-heading attention-heading"><div><h2>Monitored source mailbox inventory</h2><p>{mailboxes.length} configured source mailboxes</p></div><label className="history-search"><Search size={15} /><input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search mailboxes" /></label></div>
      <div className="table-scroll"><table className="attention-table admin-table"><thead><tr><th>Mailbox</th><th>Email address</th><th>Category</th><th>Connection</th><th>Acknowledgement SLA</th></tr></thead><tbody>
        {visible.map((mailbox) => <tr key={mailbox.id}><td><span className="admin-mailbox-name"><span className="admin-mail-icon"><Mail size={14} /></span>{mailbox.name}</span></td><td>{mailbox.email}</td><td><span className="category-tag">{mailbox.category}</span></td><td><span className={`health-state ${mailbox.healthStatus === 'healthy' ? 'healthy' : 'warning'}`}><span className="setting-warning-dot" /> {mailbox.healthStatus === 'healthy' ? 'Connected' : mailbox.healthStatus === 'error' ? 'Sync error' : 'Graph not configured'}</span></td><td><span className="policy-label"><Clock3 size={13} /> {Math.round(mailbox.ackSlaSeconds / 60)} min</span></td></tr>)}
      </tbody></table>{visible.length === 0 && <div className="table-empty"><b>{mailboxes.length ? 'No matching mailboxes' : 'No source mailboxes configured'}</b></div>}</div>
      <div className="table-footer"><span>Showing <b>{visible.length}</b> of {mailboxes.length} mailboxes</span><span>Mailbox onboarding and policy editing are not enabled</span></div>
    </section>
  </section>
}