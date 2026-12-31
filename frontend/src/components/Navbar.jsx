import { useEffect, useState } from 'react'
import { Bell, ChevronDown, LogOut, Mail, ShieldCheck, TriangleAlert, Volume2, VolumeX } from 'lucide-react'
 
export default function Navbar({ lastUpdated, overdueCount, pendingCount, connectedCount, totalMailboxes, sourceMode, onRefresh, refreshing, soundEnabled = true, onToggleSound, userName, userEmail, userRole, onSignOut }) {
  const [sidebarWidth, setSidebarWidth] = useState(220)
  const [openMenu, setOpenMenu] = useState('')
  const toggle = (menu) => setOpenMenu((current) => (current === menu ? '' : menu))
  const initials = (userName || userEmail || 'User').split(/[\s@.]+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase()
  const sourceText = sourceMode === 'unavailable'
    ? 'API unavailable'
    : totalMailboxes ? `${connectedCount} of ${totalMailboxes} mailboxes connected` : 'No mailbox connected'
 
  const allLive = sourceMode === 'live' && totalMailboxes > 0 && connectedCount === totalMailboxes
  const liveColor = allLive ? '#34d399' : connectedCount > 0 ? '#fbbf24' : '#f87171'
  const liveLabel = `${sourceText}${lastUpdated ? `. Last updated ${lastUpdated}` : ''}. Click to refresh`
 
  // Match the logo area to the real sidebar width, so the two dividers line up.
  useEffect(() => {
    const sidebar = document.querySelector('.sidebar')
    if (!sidebar) return undefined
    const observer = new ResizeObserver(() => {
      if (sidebar.offsetWidth) setSidebarWidth(sidebar.offsetWidth)
    })
    observer.observe(sidebar)
    return () => observer.disconnect()
  }, [])
 
  return (
    <header className="topbar" style={{ paddingLeft: 0 }}>
      <style>{'@media (max-width: 900px) { .topbar-title { display: none; } }'}</style>
      <div style={{ position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', height: '100%' }}>
      <a className="brand" href="#" aria-label="Home" style={{ width: sidebarWidth, alignSelf: 'stretch', boxSizing: 'border-box', paddingLeft: 20, borderRight: '1px solid rgba(255, 255, 255, 0.14)' }}>
        <span className="brand-mark brand-logo-wrap"><img src="/sysnet-logo.png" alt="SYSNET ONE logo" className="brand-logo-img" /></span>
        <span className="brand-name">SYSNET <b>ONE</b></span>
      </a>
      <span className="topbar-title" style={{ position: 'absolute', left: '50%', transform: 'translateX(-50%)', whiteSpace: 'nowrap', fontSize: 16, fontWeight: 600, color: '#fff', pointerEvents: 'none' }}>Mail Monitoring Centre</span>
      <div className="topbar-actions">
        <button type="button" onClick={onRefresh} disabled={refreshing} title={liveLabel} aria-label={liveLabel}
          style={{ display: 'flex', alignItems: 'center', gap: 8, height: 34, padding: '0 12px', borderRadius: 8, border: `1px solid ${liveColor}`, background: 'transparent', color: '#fff', font: 'inherit', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>
          <Mail size={17} />
          <span>{connectedCount}/{totalMailboxes}</span>
          <span aria-hidden="true" style={{ width: 8, height: 8, borderRadius: '50%', background: liveColor }} />
        </button>
        <button
          type="button"
          className="icon-button"
          onClick={() => onToggleSound?.()}
          title={soundEnabled ? 'Notification sound is on (click to mute)' : 'Notification sound is muted (click to unmute)'}
          aria-label={soundEnabled ? 'Mute notification sound' : 'Unmute notification sound'}
          aria-pressed={soundEnabled}
        >
          {soundEnabled ? <Volume2 size={18} /> : <VolumeX size={18} />}
        </button>
        <div className="notification-wrap">
          <button type="button" className="icon-button notification-button" aria-label={`${overdueCount} overdue email notifications`} aria-expanded={openMenu === 'alerts'} onClick={() => toggle('alerts')}>
            <Bell size={18} />
            {overdueCount > 0 && <span className="notification-count">{overdueCount > 99 ? '99+' : overdueCount}</span>}
          </button>
          {openMenu === 'alerts' && <div className="popover notification-popover">
            <div className="popover-title">Alerts</div>
            <div className="notification-summary">
              <div className={overdueCount ? 'alert-row urgent' : 'alert-row muted'}>
                <TriangleAlert size={15} />
                <span><b>{overdueCount} overdue</b><small>Past the acknowledgement time</small></span>
              </div>
              <div className={pendingCount ? 'alert-row' : 'alert-row muted'}>
                <Bell size={15} />
                <span><b>{pendingCount} pending</b><small>Waiting for acknowledgement</small></span>
              </div>
              <div className={`alert-row ${sourceMode === 'live' ? 'healthy' : 'muted'}`}>
                <ShieldCheck size={15} />
                <span><b>Connection</b><small>{sourceText}</small></span>
              </div>
            </div>
          </div>}
        </div>
        <div className="profile-wrap">
          <button type="button" className="profile-button" aria-expanded={openMenu === 'profile'} onClick={() => toggle('profile')}>
            <span className="avatar">{initials}</span><span className="profile-name" style={{ display: 'grid', textAlign: 'left', lineHeight: 1.25 }}>
              <span>{userName || userEmail}</span>
              {userRole && <small style={{ fontSize: 11, opacity: 0.7 }}>{userRole}</small>}
            </span><ChevronDown size={14} />
          </button>
          {openMenu === 'profile' && <div className="popover profile-popover">
            <div className="profile-popover-name">{userName}</div>
            <div className="profile-popover-role">{userEmail}</div>
            {userRole && <div className="profile-popover-role">Role: {userRole}</div>}
            <button type="button" onClick={() => { setOpenMenu(''); onSignOut() }}><LogOut size={15} /> Sign out</button>
          </div>}
        </div>
      </div>
      </div>
    </header>
  )
}