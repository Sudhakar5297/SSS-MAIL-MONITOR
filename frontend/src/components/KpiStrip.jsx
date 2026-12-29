import { AlertTriangle, CheckCircle2, Inbox, Mail, MailOpen, Server } from 'lucide-react'

export default function KpiStrip({ stats, onSelectKpi }) {
  const allSourcesConnected = stats.totalMailboxes > 0 && stats.connected === stats.totalMailboxes
  const cards = [
    { key: 'all', label: 'Total mailboxes', value: stats.totalMailboxes, icon: Server, detail: 'Monitored accounts', tone: 'blue' },
    { key: 'received_today', label: 'Received today', value: stats.receivedToday, icon: Inbox, detail: 'Since 12:00 AM', tone: 'slate' },
    { key: 'pending', label: 'Pending emails', value: stats.pending, icon: MailOpen, detail: 'Awaiting acknowledgement', tone: 'amber' },
    { key: 'overdue', label: 'Overdue emails', value: stats.overdue, icon: AlertTriangle, detail: 'SLA breached', tone: 'red' },
    { key: 'mailboxes_pending', label: 'Mailboxes pending', value: stats.mailboxesPending, icon: Mail, detail: 'Need your attention', tone: 'purple' },
    { key: 'connected', label: 'Connected', value: `${stats.connected} / ${stats.totalMailboxes}`, icon: CheckCircle2, detail: allSourcesConnected ? 'All sources healthy' : stats.totalMailboxes ? 'Source health unavailable' : 'No sources configured', tone: allSourcesConnected ? 'green' : 'slate' },
  ]

  return <section className="kpi-grid" aria-label="Mail monitoring summary">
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
