import { Activity, Archive, Cable, LayoutDashboard, Mail, Monitor, Settings, Settings2 } from 'lucide-react'

const items = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
  { id: 'pending', label: 'Pending Emails', icon: Mail },
  { id: 'mailboxes', label: 'Mailbox View', icon: Archive },
  { id: 'tv', label: 'TV Display', icon: Monitor },
  { id: 'history', label: 'History & Audit', icon: Activity },
  { id: 'connector', label: 'Mailbox Connector', icon: Cable },
  { id: 'settings', label: 'Settings', icon: Settings },
  { id: 'admin', label: 'Administration', icon: Settings2 },
]

export default function Sidebar({ activeView, onNavigate, pendingCount, overdueCount, connectedCount, totalMailboxes, sourceMode, permissions = {} }) {
  const fullyConnected = totalMailboxes > 0 && connectedCount === totalMailboxes
  const hasAppSettings = Boolean(permissions.canViewSettings || permissions.canManageAccess)
  const visibleItems = items.filter(({ id }) =>
    (!['dashboard', 'pending', 'mailboxes'].includes(id) || permissions.canViewMail || (id === 'dashboard' && (permissions.canViewAggregate || hasAppSettings || permissions.canViewConnector))) &&
    (id !== 'tv' || permissions.canViewAggregate) &&
    (id !== 'admin' || permissions.canConfigure) &&
    (id !== 'connector' || permissions.canViewConnector || permissions.canConfigure) &&
    (id !== 'settings' || hasAppSettings || permissions.canConfigure) &&
    (id !== 'history' || permissions.canViewHistory),
  )
  return (
    <aside className="sidebar">
      <div className="sidebar-section-label">WORKSPACE</div>
      <nav className="sidebar-nav" aria-label="Main navigation">
        {visibleItems.map(({ id, label, icon: Icon }) => (
          <button key={id} className={`nav-item ${activeView === id ? 'active' : ''}`} aria-current={activeView === id ? 'page' : undefined} onClick={() => onNavigate(id)}>
            <Icon size={17} strokeWidth={1.9} /><span>{label}</span>
            {id === 'pending' && pendingCount > 0 && <span className={`nav-badge ${overdueCount ? 'danger' : ''}`}>{pendingCount}</span>}
          </button>
        ))}
      </nav>
      <div className="sidebar-bottom">
        <div className={`sidebar-health ${fullyConnected ? '' : 'health-warning'}`}><span className="health-icon"><Activity size={15} /></span><div><b>{fullyConnected ? 'All sources healthy' : sourceMode === 'unconfigured' ? 'No live source' : 'Source attention'}</b><span>{connectedCount} / {totalMailboxes} healthy</span></div></div>
        <div className="sidebar-version">SYSNET ONE <span>·</span> Operations Console</div>
      </div>
    </aside>
  )
}
