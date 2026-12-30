import {
  Activity,
  AlertTriangle,
  Archive,
  BarChart3,
  BellOff,
  BellRing,
  Cable,
  ChevronDown,
  ChevronRight,
  LayoutDashboard,
  Monitor,
  ShieldAlert,
  SlidersHorizontal,
  UserCog,
} from 'lucide-react'
import { useState } from 'react'

export default function Sidebar({ activeView, onNavigate, permissions = {}, missedAlertsCount = 0 }) {
  const [slaOpen, setSlaOpen] = useState(true)
  const hasAppSettings = Boolean(permissions.canViewSettings || permissions.canManageAccess)

  const canSee = {
    dashboard: permissions.canViewMail || permissions.canViewAggregate || hasAppSettings || permissions.canViewConnector,
    mailboxes: permissions.canViewMail,
    tv: permissions.canViewAggregate,
    history: permissions.canViewHistory,
    breaches: permissions.canViewMail,
    alerts: permissions.canViewMail || permissions.canViewAggregate,
    reports: permissions.canViewMail || permissions.canViewAggregate || permissions.canViewHistory,
    connector: permissions.canViewConnector || permissions.canConfigure,
    settings: hasAppSettings || permissions.canConfigure,
  }

  const showSlaGroup = canSee.breaches || canSee.alerts

  return (
    <aside className="sidebar">
      <nav aria-label="Main navigation">
        <div className="sidebar-nav">
          {canSee.dashboard && (
            <button type="button" className={`nav-item ${activeView === 'dashboard' ? 'active' : ''}`} aria-current={activeView === 'dashboard' ? 'page' : undefined} onClick={() => onNavigate('dashboard')}>
              <LayoutDashboard size={17} strokeWidth={1.9} />
              <span>Dashboard</span>
            </button>
          )}
          {canSee.mailboxes && (
            <button type="button" className={`nav-item ${activeView === 'mailboxes' ? 'active' : ''}`} aria-current={activeView === 'mailboxes' ? 'page' : undefined} onClick={() => onNavigate('mailboxes')}>
              <Archive size={17} strokeWidth={1.9} />
              <span>Mailbox View</span>
            </button>
          )}
          {canSee.tv && (
            <button type="button" className={`nav-item ${activeView === 'tv' ? 'active' : ''}`} aria-current={activeView === 'tv' ? 'page' : undefined} onClick={() => onNavigate('tv')}>
              <Monitor size={17} strokeWidth={1.9} />
              <span>TV Display</span>
            </button>
          )}
          {canSee.history && (
            <button type="button" className={`nav-item ${activeView === 'history' ? 'active' : ''}`} aria-current={activeView === 'history' ? 'page' : undefined} onClick={() => onNavigate('history')}>
              <Activity size={17} strokeWidth={1.9} />
              <span>History &amp; Audit</span>
            </button>
          )}

          {showSlaGroup && (
            <div className="sidebar-group">
              <button
                type="button"
                className={`nav-item sidebar-group-toggle ${activeView === 'breaches' || activeView === 'alerts' || activeView === 'missed_alerts' ? 'group-active' : ''}`}
                aria-expanded={slaOpen}
                onClick={() => setSlaOpen((open) => !open)}
              >
                <ShieldAlert size={17} strokeWidth={1.9} />
                <span style={{ flex: 1, textAlign: 'left' }}>SLA &amp; Alerts</span>
                {slaOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
              </button>
              {slaOpen && (
                <div className="sidebar-subnav">
                  {canSee.breaches && (
                    <button type="button" className={`nav-item nav-subitem ${activeView === 'breaches' ? 'active' : ''}`} aria-current={activeView === 'breaches' ? 'page' : undefined} onClick={() => onNavigate('breaches')}>
                      <AlertTriangle size={15} strokeWidth={1.9} />
                      <span>SLA Breaches</span>
                    </button>
                  )}
                  {canSee.alerts && (
                    <button type="button" className={`nav-item nav-subitem ${activeView === 'alerts' ? 'active' : ''}`} aria-current={activeView === 'alerts' ? 'page' : undefined} onClick={() => onNavigate('alerts')}>
                      <BellRing size={15} strokeWidth={1.9} />
                      <span>Alerts</span>
                    </button>
                  )}
                  {canSee.alerts && (
                    <button type="button" className={`nav-item nav-subitem ${activeView === 'missed_alerts' ? 'active' : ''}`} aria-current={activeView === 'missed_alerts' ? 'page' : undefined} onClick={() => onNavigate('missed_alerts')}>
                      <BellOff size={15} strokeWidth={1.9} />
                      <span style={{ flex: 1, textAlign: 'left' }}>Missed Alerts</span>
                      {missedAlertsCount > 0 && (
                        <span className="sidebar-missed-badge">{missedAlertsCount > 99 ? '99+' : missedAlertsCount}</span>
                      )}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}

          {canSee.reports && (
            <button type="button" className={`nav-item ${activeView === 'reports' ? 'active' : ''}`} aria-current={activeView === 'reports' ? 'page' : undefined} onClick={() => onNavigate('reports')}>
              <BarChart3 size={17} strokeWidth={1.9} />
              <span>Reports</span>
            </button>
          )}
          {canSee.connector && (
            <button type="button" className={`nav-item ${activeView === 'connector' ? 'active' : ''}`} aria-current={activeView === 'connector' ? 'page' : undefined} onClick={() => onNavigate('connector')}>
              <Cable size={17} strokeWidth={1.9} />
              <span>Mailbox Connector</span>
            </button>
          )}
          {canSee.settings && (
            <button type="button" className={`nav-item ${activeView === 'settings' ? 'active' : ''}`} aria-current={activeView === 'settings' ? 'page' : undefined} onClick={() => onNavigate('settings')}>
              <SlidersHorizontal size={17} strokeWidth={1.9} />
              <span>Admin Settings</span>
            </button>
          )}
        </div>
      </nav>

      <div className="sidebar-nav" style={{ marginTop: 'auto', paddingTop: 12, borderTop: '1px solid rgba(255, 255, 255, 0.18)' }}>
        <button type="button" className={`nav-item ${activeView === 'account' ? 'active' : ''}`} aria-current={activeView === 'account' ? 'page' : undefined} onClick={() => onNavigate('account')}>
          <UserCog size={17} strokeWidth={1.9} />
          <span>Settings</span>
        </button>
      </div>
    </aside>
  )
}
