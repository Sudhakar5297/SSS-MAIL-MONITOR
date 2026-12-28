import { Activity, Archive, Cable, LayoutDashboard, Monitor, Settings, Settings2 } from 'lucide-react'

const sections = [
  {
    title: 'Monitoring',
    items: [
      { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
      { id: 'mailboxes', label: 'Mailbox View', icon: Archive },
      { id: 'tv', label: 'TV Display', icon: Monitor },
      { id: 'history', label: 'History & Audit', icon: Activity },
    ],
  },
  {
    title: 'Management',
    items: [
      { id: 'connector', label: 'Mailbox Connector', icon: Cable },
      { id: 'settings', label: 'Admin Settings', icon: Settings },
      { id: 'admin', label: 'Administration', icon: Settings2 },
    ],
  },
]

export default function Sidebar({ activeView, onNavigate, permissions = {} }) {
  const hasAppSettings = Boolean(permissions.canViewSettings || permissions.canManageAccess)

  const canSee = {
    dashboard: permissions.canViewMail || permissions.canViewAggregate || hasAppSettings || permissions.canViewConnector,
    mailboxes: permissions.canViewMail,
    tv: permissions.canViewAggregate,
    history: permissions.canViewHistory,
    connector: permissions.canViewConnector || permissions.canConfigure,
    settings: hasAppSettings || permissions.canConfigure,
    admin: permissions.canConfigure,
  }

  return (
    <aside className="sidebar">
      <nav aria-label="Main navigation">
        {sections.map(({ title, items }) => {
          const visible = items.filter(({ id }) => canSee[id])
          if (!visible.length) return null
          return (
            <div key={title} style={{ marginBottom: 20 }}>
              <div className="sidebar-section-label">{title}</div>
              <div className="sidebar-nav">
                {visible.map(({ id, label, icon: Icon }) => (
                  <button key={id} type="button" className={`nav-item ${activeView === id ? 'active' : ''}`} aria-current={activeView === id ? 'page' : undefined} onClick={() => onNavigate(id)}>
                    <Icon size={17} strokeWidth={1.9} />
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            </div>
          )
        })}
      </nav>
      <div className="sidebar-nav" style={{ marginTop: 'auto', paddingTop: 12, borderTop: '1px solid rgba(255, 255, 255, 0.18)' }}>
        <button type="button" className={`nav-item ${activeView === 'account' ? 'active' : ''}`} aria-current={activeView === 'account' ? 'page' : undefined} onClick={() => onNavigate('account')}>
          <Settings size={17} strokeWidth={1.9} />
          <span>Settings</span>
        </button>
      </div>
    </aside>
  )
}