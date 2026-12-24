import { useState } from 'react'
import { Bell, ChevronDown, LogOut, RefreshCw, ShieldCheck, TriangleAlert } from 'lucide-react'

export default function Navbar({ lastUpdated, overdueCount, pendingCount, connectedCount, totalMailboxes, sourceMode, onRefresh, refreshing, userName, userEmail, onSignOut }) {
  const [profileOpen, setProfileOpen] = useState(false)
  const [notificationsOpen, setNotificationsOpen] = useState(false)
  const sourceLabel = sourceMode === 'unavailable'
    ? 'API unavailable'
    : sourceMode === 'unconfigured'
      ? 'No live source'
      : sourceMode === 'degraded'
        ? 'Source attention'
        : 'Live monitoring'
  const sourceTone = sourceMode === 'live' ? 'live' : sourceMode === 'unavailable' ? 'error' : 'warning'
  const initials = (userName || userEmail || 'User').split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase()

  return (
    <header className="topbar">
      <a className="brand" href="#" aria-label="SYSNET ONE Mail Monitoring Centre">
        <span className="brand-mark"><ShieldCheck size={21} strokeWidth={2.2} /></span>
        <span className="brand-name">SYSNET <b>ONE</b></span>
        <span className="brand-divider" />
        <span className="brand-product">Mail Monitoring Centre</span>
      </a>
      <div className="topbar-actions">
        <span className={`source-status source-${sourceTone}`}><span className="source-status-dot" /> {sourceLabel} {totalMailboxes > 0 && <span className="source-status-count">{connectedCount}/{totalMailboxes}</span>}</span>
        <button className="updated-button" onClick={onRefresh} title={`Refresh dashboard${lastUpdated ? ` · Last updated ${lastUpdated}` : ''}`} aria-label={`Refresh dashboard${lastUpdated ? `. Last updated ${lastUpdated}` : ''}`} disabled={refreshing}>
          <RefreshCw size={16} className={refreshing ? 'refreshing-icon' : ''} />
        </button>
        <div className="notification-wrap">
          <button className="icon-button notification-button" aria-label={`${overdueCount} overdue email notifications`} aria-expanded={notificationsOpen} onClick={() => setNotificationsOpen(!notificationsOpen)}>
            <Bell size={18} />
            {overdueCount > 0 && <span className="notification-count">{overdueCount}</span>}
          </button>
          {notificationsOpen && <div className="popover notification-popover">
            <div className="popover-title">Operations alerts</div>
            <div className="notification-summary">
              <div className={overdueCount ? 'alert-row urgent' : 'alert-row'}>
                <TriangleAlert size={15} />
                <span><b>{overdueCount ? `${overdueCount} overdue` : 'No overdue emails'}</b><small>{overdueCount ? 'Acknowledgement due time has passed.' : 'No acknowledgement deadlines have passed.'}</small></span>
              </div>
              <div className={pendingCount > overdueCount ? 'alert-row' : 'alert-row muted'}>
                <Bell size={15} />
                <span><b>{pendingCount} pending</b><small>{pendingCount ? 'Awaiting explicit portal acknowledgement.' : 'No pending deliveries in the current snapshot.'}</small></span>
              </div>
              <div className={`alert-row ${sourceMode === 'live' ? 'healthy' : 'muted'}`}>
                <ShieldCheck size={15} />
                <span><b>{sourceLabel}</b><small>{totalMailboxes ? `${connectedCount} of ${totalMailboxes} sources healthy.` : 'No live source is available.'}</small></span>
              </div>
            </div>
          </div>}
        </div>
        <div className="profile-wrap">
          <button className="profile-button" aria-expanded={profileOpen} onClick={() => setProfileOpen(!profileOpen)}>
            <span className="avatar">{initials}</span><span className="profile-name">{userName || userEmail}</span><ChevronDown size={14} />
          </button>
          {profileOpen && <div className="popover profile-popover">
            <div className="profile-popover-name">{userName}</div>
            <div className="profile-popover-role">{userEmail}</div>
            <button onClick={() => { setProfileOpen(false); onSignOut() }}><LogOut size={15} /> Sign out</button>
          </div>}
        </div>
      </div>
    </header>
  )
}
