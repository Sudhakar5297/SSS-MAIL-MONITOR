import { AlertTriangle, ArrowDownAZ, Check, CircleAlert, Mail, Search, SlidersHorizontal, Unplug } from 'lucide-react'
import { useMemo, useState } from 'react'
import { formatAppTime } from '../utils/emailTime.js'

const categories = ['All', 'Helpdesk', 'Website Sales', 'Critical Monitoring', 'Other Monitoring', 'Shared / General']
const statusFilters = [
  { value: 'all', label: 'All statuses' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'pending', label: 'Pending' },
  { value: 'healthy', label: 'Healthy' },
  { value: 'offline', label: 'Unavailable' },
]

export default function MailboxGrid({ mailboxes, selectedId, onSelect }) {
  const [category, setCategory] = useState('All')
  const [attentionOnly, setAttentionOnly] = useState(false)
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [sort, setSort] = useState('risk')

  const filtered = useMemo(() => {
    const mailboxStatus = (mailbox) =>
      mailbox.overdueCount ? 'overdue'
        : mailbox.pendingCount ? 'pending'
          : mailbox.healthStatus !== 'healthy' ? 'offline'
            : 'healthy'
    const visible = mailboxes.filter((mailbox) =>
      (category === 'All' || mailbox.category === category) &&
      (statusFilter === 'all' || mailboxStatus(mailbox) === statusFilter) &&
      (!attentionOnly || mailbox.pendingCount > 0 || mailbox.healthStatus !== 'healthy') &&
      `${mailbox.name} ${mailbox.email}`.toLowerCase().includes(search.toLowerCase()),
    )
    return [...visible].sort((left, right) => {
      if (sort === 'name') return left.name.localeCompare(right.name)
      if (sort === 'pending') return right.pendingCount - left.pendingCount || left.name.localeCompare(right.name)
      if (sort === 'health') {
        const leftHealthy = left.healthStatus === 'healthy'
        const rightHealthy = right.healthStatus === 'healthy'
        return Number(rightHealthy) - Number(leftHealthy) || left.name.localeCompare(right.name)
      }
      return (
        (right.overdueCount > 0 ? 3 : right.pendingCount > 0 ? 2 : right.healthStatus !== 'healthy' ? 1 : 0) -
        (left.overdueCount > 0 ? 3 : left.pendingCount > 0 ? 2 : left.healthStatus !== 'healthy' ? 1 : 0)
      ) || right.overdueCount - left.overdueCount || right.pendingCount - left.pendingCount || left.name.localeCompare(right.name)
    })
  }, [mailboxes, category, statusFilter, attentionOnly, search, sort])

  return <section className="panel mailbox-panel">
    <div className="panel-heading mailbox-heading">
      <div><h2>Mailbox status overview</h2><p>Server snapshot · includes provider health and current SLA risk</p></div>
      <label className="mailbox-search"><Search size={14} /><input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Find mailbox" aria-label="Find mailbox" /></label>
    </div>
    <div className="mailbox-filters">
      <div className="category-pills">
        {categories.map((name) => {
          const count = name === 'All' ? mailboxes.length : mailboxes.filter((mailbox) => mailbox.category === name).length
          return <button key={name} className={`category-pill ${category === name ? 'selected' : ''}`} aria-pressed={category === name} onClick={() => setCategory(name)}>{name}<span>{count}</span></button>
        })}
      </div>
      <div className="mailbox-control-row">
        <label className="attention-toggle"><input type="checkbox" checked={attentionOnly} onChange={(event) => setAttentionOnly(event.target.checked)} /><span>Attention only</span></label>
        <label className="mailbox-control-select"><SlidersHorizontal size={13} /><span className="sr-only">Filter status</span><select value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>{statusFilters.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}</select></label>
        <label className="mailbox-control-select"><ArrowDownAZ size={13} /><span className="sr-only">Sort mailboxes</span><select value={sort} onChange={(event) => setSort(event.target.value)}><option value="risk">Sort: SLA risk</option><option value="name">Sort: Name</option><option value="pending">Sort: Pending</option><option value="health">Sort: Health</option></select></label>
      </div>
    </div>
    <div className="mailbox-grid">
      {filtered.map((mailbox) => {
        const status = mailbox.overdueCount ? 'overdue' : mailbox.pendingCount ? 'pending' : mailbox.healthStatus !== 'healthy' ? 'offline' : 'clear'
        const statusText = status === 'clear' ? 'All clear' : status === 'overdue' ? 'SLA breached' : status === 'pending' ? 'Awaiting acknowledgement' : mailbox.healthStatus === 'error' ? 'Sync error' : 'Not connected'
        const StatusIcon = status === 'clear' ? Check : status === 'overdue' ? CircleAlert : status === 'pending' ? Mail : Unplug
        return <button key={mailbox.id} className={`mailbox-card state-${status} ${selectedId === mailbox.id ? 'chosen' : ''}`} aria-pressed={selectedId === mailbox.id} onClick={() => onSelect(mailbox.id)}>
          <div className="mailbox-card-top">
            <span className={`mailbox-status-icon ${status}`}><StatusIcon size={14} /></span>
            <span className={`status-label ${status}`}>{statusText}</span>
          </div>
          <span className="mailbox-name">{mailbox.name}</span>
          <span className="mailbox-email">{mailbox.email}</span>
          <div className="mailbox-card-foot"><span>{mailbox.category}</span><span className={`mail-count ${status}`}>{mailbox.pendingCount} pending{mailbox.overdueCount ? ` · ${mailbox.overdueCount} overdue` : ''}</span></div>
          <div className="mailbox-health-line">{mailbox.healthStatus === 'healthy' ? `Last sync ${mailbox.lastSuccessfulSyncAt ? formatAppTime(mailbox.lastSuccessfulSyncAt, { hour: '2-digit', minute: '2-digit' }) : 'not reported'}` : <><AlertTriangle size={10} /> {mailbox.healthStatus === 'error' ? 'Provider sync failed' : 'Provider connection not configured'}</>}</div>
        </button>
      })}
      {filtered.length === 0 && <div className="empty-state">No mailboxes match these filters.</div>}
    </div>
    <div className="mailbox-grid-footer"><span>Showing {filtered.length} of {mailboxes.length} mailboxes</span><span><i className="legend-dot green" /> Healthy <i className="legend-dot amber" /> Pending <i className="legend-dot red" /> Overdue <i className="legend-dot gray" /> Unavailable</span></div>
  </section>
}
