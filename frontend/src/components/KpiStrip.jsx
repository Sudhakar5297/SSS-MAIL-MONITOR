import { AlertTriangle, CheckCircle2, Inbox, MailOpen, Server } from 'lucide-react'

export default function KpiStrip({ stats, onSelectKpi }) {
  const allSourcesConnected = stats.totalMailboxes > 0 && stats.connected === stats.totalMailboxes
  const cards = [
    { key: 'all', label: 'Total mailboxes', value: stats.totalMailboxes, icon: Server, detail: 'Monitored accounts', tone: 'blue' },
    { key: 'received_today', label: 'Received today', value: stats.receivedToday, icon: Inbox, detail: 'Since 12:00 AM', tone: 'slate' },
    { key: 'pending', label: 'Pending emails', value: stats.pending, icon: MailOpen, detail: '10–20 min awaiting ack', tone: 'amber' },
    { key: 'overdue', label: 'Overdue emails', value: stats.overdue, icon: AlertTriangle, detail: 'SLA breached (20m+)', tone: 'red' },
    { key: 'connected', label: 'Connected', value: `${stats.connected} / ${stats.totalMailboxes}`, icon: CheckCircle2, detail: allSourcesConnected ? 'All sources healthy' : stats.totalMailboxes ? 'Source health unavailable' : 'No sources configured', tone: allSourcesConnected ? 'green' : 'slate' },
  ]

  return <section className="kpi-grid kpi-grid-5" aria-label="Mail monitoring summary">
    {cards.map(({ key, label, value, icon: Icon, detail, tone }) => (
      <button
        type="button"
        className={`kpi-card kpi-${tone} kpi-clickable`}
        key={key}
        onClick={() => onSelectKpi?.(key)}
        title={`Open ${label} view`}
      >
        <div className="kpi-top"><span>{label}</span><span className="kpi-icon"><Icon size={16} /></span></div>
        <div className="kpi-value">{value}</div>
        <div className="kpi-detail">{tone === 'green' && <span className="tiny-green-dot" />}{detail}</div>
      </button>
    ))}
  </section>
}
