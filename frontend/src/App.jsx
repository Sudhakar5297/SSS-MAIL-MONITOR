import { useCallback, useEffect, useRef, useState } from 'react'
import { Check, ShieldCheck } from 'lucide-react'
import { EventType, InteractionStatus } from '@azure/msal-browser'
import { useIsAuthenticated, useMsal } from '@azure/msal-react'
import Navbar from './components/Navbar.jsx'
import Sidebar from './components/Sidebar.jsx'
import KpiStrip from './components/KpiStrip.jsx'
import DashboardView from './components/DashboardView.jsx'
import MailboxView from './components/MailboxView.jsx'
import OutlookFallback from './components/OutlookFallback.jsx'
import EmailReaderModal from './components/EmailReaderModal.jsx'
import TvDisplayView from './components/TvDisplayView.jsx'
import AuditHistoryView from './components/AuditHistoryView.jsx'
import AlertsView from './components/AlertsView.jsx'
import MissedAlertsView from './components/MissedAlertsView.jsx'
import ReportsView from './components/ReportsView.jsx'
import SlaBreachesView from './components/SlaBreachesView.jsx'
import SignInScreen from './components/SignInScreen.jsx'
import ForgotPasswordScreen from './components/ForgotPasswordScreen.jsx'
import SettingsView from './components/SettingsView.jsx'
import MailboxConnectorView from './components/MailboxConnectorView.jsx'
import AccountSettingsView from './components/AccountSettingsView.jsx'
import {
  acknowledgeDelivery,
  ApiError,
  bulkAcknowledgeDeliveries,
  bulkDeleteDeliveries,
  deleteDelivery,
  getAlerts,
  getDashboard,
  getDeliveries,
  getHistory,
  getMissedAlerts,
  reopenDelivery,
} from './api/mailMonitor.js'
import { DEFAULT_TIMEZONE, formatAppDate, formatAppTime, setActiveTimezone } from './utils/emailTime.js'
import {
  installNotificationSoundUnlock,
  isNotificationSoundEnabled,
  playNotificationSound,
  setNotificationSoundEnabled,
} from './utils/notificationSound.js'
import { apiTokenRequest, entraReady, loginRequest } from './auth/entra.js'
import {
  createFirstDirectAccount,
  directAuthEnabled,
  dualAuthEnabled,
  getDirectAccount,
  getDirectBootstrapStatus,
  signInDirect,
  signOutDirect,
} from './auth/direct.js'

const initialClientTime = Date.now()
const timestamp = (value) => formatAppTime(value, { hour: '2-digit', minute: '2-digit', second: '2-digit' })

const emptyDashboard = () => ({
  serverTime: new Date().toISOString(),
  reportTimezone: DEFAULT_TIMEZONE,
  sourceMode: 'unconfigured',
  totalMailboxes: 0,
  receivedToday: 0,
  pendingCount: 0,
  overdueCount: 0,
  mailboxesPendingCount: 0,
  connectedMailboxes: 0,
  mailboxes: [],
  permissions: {
    canViewMail: true,
    canViewAggregate: true,
    canViewHistory: false,
    canConfigure: false,
    aggregateOnly: false,
    mailboxes: {},
  },
})

function MonitorApp({ account, onSignOut, isDirectSession = directAuthEnabled }) {
  const [dashboard, setDashboard] = useState(null)
  const [emails, setEmails] = useState([])
  const [detailEmails, setDetailEmails] = useState([])
  const [history, setHistory] = useState([])
  const [alerts, setAlerts] = useState([])
  const [missedAlerts, setMissedAlerts] = useState([])
  const [acknowledgingIds, setAcknowledgingIds] = useState([])
  const [activeView, setActiveView] = useState(() => localStorage.getItem('startPage') || 'dashboard')
  const [selectedId, setSelectedId] = useState('')
  const [mailboxFilter, setMailboxFilter] = useState('all')
  const [drilldownMailboxId, setDrilldownMailboxId] = useState('')
  const [connectorSection, setConnectorSection] = useState('setup')
  const [now, setNow] = useState(initialClientTime)
  const serverOffset = useRef(0)
  const [lastUpdated, setLastUpdated] = useState('')
  const [previewEmail, setPreviewEmail] = useState(null)
  const [readerEmail, setReaderEmail] = useState(null)
  const [toast, setToast] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [soundEnabled, setSoundEnabled] = useState(isNotificationSoundEnabled)
  const soundBaselineRef = useRef(null)

  const toggleSound = useCallback((nextValue) => {
    const target = typeof nextValue === 'boolean' ? nextValue : !soundEnabled
    setSoundEnabled(target)
    setNotificationSoundEnabled(target)
    if (target) {
      playNotificationSound('email', { force: true })
    }
  }, [soundEnabled])

  const loadSnapshot = useCallback(async ({ quiet = false } = {}) => {
    if (quiet) setRefreshing(true)
    try {
      const nextDashboard = await getDashboard()
      const [deliveryPage, historyPage, alertsPage, missedPage] = await Promise.all([
        nextDashboard.permissions?.canViewMail
          ? getDeliveries({ status: 'pending', limit: '50' })
          : Promise.resolve({ items: [], nextCursor: null }),
        nextDashboard.permissions?.canViewHistory
          ? getHistory()
          : Promise.resolve({ items: [] }),
        nextDashboard.permissions?.canViewMail || nextDashboard.permissions?.canViewAggregate
          ? getAlerts().catch(() => ({ items: [] }))
          : Promise.resolve({ items: [] }),
        nextDashboard.permissions?.canViewMail || nextDashboard.permissions?.canViewAggregate
          ? getMissedAlerts().catch(() => ({ items: [] }))
          : Promise.resolve({ items: [] }),
      ])
      setSelectedId((current) =>
        current && nextDashboard.mailboxes.some((mailbox) => mailbox.id === current)
          ? current
          : nextDashboard.mailboxes[0]?.id ?? '',
      )
      setDashboard(nextDashboard)
      setEmails((current) => {
        if (current.length <= 50) return deliveryPage.items
        const refreshedIds = new Set(deliveryPage.items.map((item) => item.id))
        const tail = current.filter((item) => !refreshedIds.has(item.id))
        return [...deliveryPage.items, ...tail]
      })
      setHistory(historyPage.items)
      setAlerts(alertsPage.items ?? [])
      setMissedAlerts(missedPage.items ?? [])

      const nextDeliveryIds = new Set((deliveryPage.items ?? []).map((item) => item.id))
      const nextAlertIds = new Set((alertsPage.items ?? []).map((item) => item.id))
      const nextMissedIds = new Set((missedPage.items ?? []).map((item) => item.id))
      const nextPending = nextDashboard.pendingCount ?? 0
      const nextOverdue = nextDashboard.overdueCount ?? 0
      const nextMissedCount = nextDashboard.missedAlertsCount ?? nextMissedIds.size

      const prev = soundBaselineRef.current
      if (prev) {
        let newEmailCount = 0
        for (const id of nextDeliveryIds) {
          if (!prev.deliveryIds.has(id)) newEmailCount += 1
        }
        if (nextDeliveryIds.size === 0 && nextPending > prev.pendingCount) {
          newEmailCount = nextPending - prev.pendingCount
        }

        let hasNewAlert = nextOverdue > prev.overdueCount || nextMissedCount > prev.missedCount
        if (!hasNewAlert) {
          for (const id of nextAlertIds) {
            if (!prev.alertIds.has(id)) {
              hasNewAlert = true
              break
            }
          }
        }
        if (!hasNewAlert) {
          for (const id of nextMissedIds) {
            if (!prev.missedIds.has(id)) {
              hasNewAlert = true
              break
            }
          }
        }

        if (hasNewAlert) {
          playNotificationSound('alert')
          if (quiet) {
            setToast('New SLA / overdue alert received.')
          }
        } else if (newEmailCount > 0) {
          playNotificationSound('email')
          if (quiet) {
            setToast(`${newEmailCount} new email${newEmailCount === 1 ? '' : 's'} received.`)
          }
        }
      }
      soundBaselineRef.current = {
        deliveryIds: nextDeliveryIds,
        alertIds: nextAlertIds,
        missedIds: nextMissedIds,
        pendingCount: nextPending,
        overdueCount: nextOverdue,
        missedCount: nextMissedCount,
      }
      setActiveTimezone(nextDashboard.reportTimezone || DEFAULT_TIMEZONE)
      const serverTime = Date.parse(nextDashboard.serverTime)
      serverOffset.current = serverTime - Date.now()
      setNow(serverTime)
      setLastUpdated(timestamp(nextDashboard.serverTime))
      setError('')
      return true
    } catch (requestError) {
      if (requestError instanceof ApiError && requestError.code === 'mailbox_scope_required') {
        setDashboard(emptyDashboard())
        setEmails([])
        setDetailEmails([])
        setHistory([])
        setAlerts([])
        setSelectedId('')
        setLastUpdated('')
        setError('')
        return false
      }
      setError(requestError instanceof Error ? requestError.message : 'Unable to load monitor data.')
      return false
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    installNotificationSoundUnlock()
    const initialLoad = window.setTimeout(() => loadSnapshot(), 0)
    const poller = window.setInterval(() => loadSnapshot({ quiet: true }), 30000)
    const clock = window.setInterval(() => setNow(Date.now() + serverOffset.current), 1000)
    return () => {
      window.clearTimeout(initialLoad)
      window.clearInterval(poller)
      window.clearInterval(clock)
    }
  }, [loadSnapshot])

  const dashboardVersion = dashboard?.serverTime
  const mailboxPermissions = dashboard?.permissions?.mailboxes ?? {}

  useEffect(() => {
    if (!selectedId || !dashboardVersion || !dashboard?.permissions?.canViewMail) return undefined
    let active = true
    getDeliveries({ status: 'pending', mailboxId: selectedId, limit: '100' })
      .then((page) => {
        if (active) setDetailEmails(page.items)
      })
      .catch((requestError) => {
        if (active) setError(requestError instanceof Error ? requestError.message : 'Unable to load mailbox deliveries.')
      })
    return () => { active = false }
  }, [selectedId, dashboardVersion, dashboard?.permissions?.canViewMail])

  useEffect(() => {
    if (!toast) return undefined
    const timer = window.setTimeout(() => setToast(''), 3000)
    return () => window.clearTimeout(timer)
  }, [toast])

  const stats = dashboard ? {
    totalMailboxes: dashboard.totalMailboxes,
    receivedToday: dashboard.receivedToday,
    pending: dashboard.pendingCount,
    overdue: dashboard.overdueCount,
    mailboxesPending: dashboard.mailboxesPendingCount,
    connected: dashboard.connectedMailboxes,
  } : null

  const acknowledge = async (email) => {
    if (acknowledgingIds.includes(email.id)) return
    if (!window.confirm('Acknowledgement means you have reviewed this email and accept awareness of it. Continue?')) return
    setAcknowledgingIds((current) => [...current, email.id])
    try {
      const updated = await acknowledgeDelivery(email)
      setToast(`Acknowledged by ${updated.acknowledgedBy}`)
      await loadSnapshot({ quiet: true })
    } catch (requestError) {
      setToast(requestError instanceof Error ? requestError.message : 'Acknowledgement failed.')
      await loadSnapshot({ quiet: true })
    } finally {
      setAcknowledgingIds((current) => current.filter((id) => id !== email.id))
    }
  }

  const reopen = async (entry) => {
    const reason = window.prompt('Enter a reason for reopening this acknowledged delivery:')
    if (reason === null) return
    try {
      await reopenDelivery(entry, reason)
      setToast('Delivery reopened; the original SLA due time is unchanged.')
      await loadSnapshot({ quiet: true })
    } catch (requestError) {
      setToast(requestError instanceof Error ? requestError.message : 'Reopen failed.')
      await loadSnapshot({ quiet: true })
    }
  }

  const refresh = async () => {
    const refreshed = await loadSnapshot({ quiet: true })
    setToast(refreshed ? 'Dashboard refreshed' : 'Refresh failed; showing the last server snapshot.')
  }

  const removeDelivery = async (email) => {
    if (!window.confirm(`Delete "${email.subject || '(no subject)'}" from the monitor view?`)) return
    try {
      await deleteDelivery(email.id)
      setToast('Email deleted from monitor view.')
      await loadSnapshot({ quiet: true })
    } catch (requestError) {
      setToast(requestError instanceof Error ? requestError.message : 'Unable to delete email.')
    }
  }

  const handleBulkAcknowledge = async (deliveryIds) => {
    try {
      const res = await bulkAcknowledgeDeliveries(deliveryIds)
      setToast(`${res.count} email${res.count === 1 ? '' : 's'} acknowledged.`)
      await loadSnapshot({ quiet: true })
    } catch (requestError) {
      setToast(requestError instanceof Error ? requestError.message : 'Group acknowledge failed.')
    }
  }

  const handleBulkDelete = async (deliveryIds) => {
    if (!window.confirm(`Delete ${deliveryIds.length} selected email(s) from the monitor view?`)) return
    try {
      const res = await bulkDeleteDeliveries(deliveryIds)
      setToast(`${res.count} email${res.count === 1 ? '' : 's'} deleted.`)
      await loadSnapshot({ quiet: true })
    } catch (requestError) {
      setToast(requestError instanceof Error ? requestError.message : 'Group delete failed.')
    }
  }

  const handleSelectKpi = (kpiKey) => {
    if (!dashboard?.permissions?.canViewMail) {
      if (kpiKey === 'connected' && dashboard?.permissions?.canViewConnector) {
        setConnectorSection('connected')
        setActiveView('connector')
      }
      return
    }
    setMailboxFilter(kpiKey)
    setDrilldownMailboxId('')
    setActiveView('mailboxes')
  }

  const handleDrillDown = (target, filterKey, mailboxId) => {
    if (target === 'connector') {
      if (dashboard?.permissions?.canViewConnector) {
        setConnectorSection('connected')
        setActiveView('connector')
      }
      return
    }
    if (mailboxId) setSelectedId(mailboxId)
    setDrilldownMailboxId(mailboxId || '')
    setMailboxFilter(filterKey || 'all')
    setActiveView('mailboxes')
  }

  if (activeView === 'tv' && dashboard) {
    return <TvDisplayView mailboxes={dashboard.mailboxes} summary={stats} aggregateOnly={dashboard.permissions?.aggregateOnly} now={now} sourceMode={dashboard.sourceMode} onExit={() => setActiveView('dashboard')} />
  }

  const pageTitles = {
    dashboard: ['Operations dashboard', 'Mailbox acknowledgement status · server-polled every 30 seconds'],
    mailboxes: ['Mailbox view', 'Select a shared inbox to inspect its current status'],
    settings: ['Settings', 'Application configuration and required controls'],
    connector: ['Mailbox Connector', 'Microsoft 365 ingestion setup'],
  }

  return <div className="app-shell">
    <Navbar lastUpdated={lastUpdated} overdueCount={dashboard?.overdueCount ?? 0} pendingCount={dashboard?.pendingCount ?? 0} connectedCount={dashboard?.connectedMailboxes ?? 0} totalMailboxes={dashboard?.totalMailboxes ?? 0} sourceMode={dashboard?.sourceMode ?? 'unavailable'} onRefresh={refresh} refreshing={refreshing} soundEnabled={soundEnabled} onToggleSound={toggleSound} userName={account.name || account.username} userEmail={account.username} onSignOut={onSignOut} userRole={account.role || account.roles?.join(', ')} />
    <div className="app-body">
      <Sidebar activeView={activeView} onNavigate={setActiveView} pendingCount={dashboard?.pendingCount ?? 0} overdueCount={dashboard?.overdueCount ?? 0} connectedCount={dashboard?.connectedMailboxes ?? 0} totalMailboxes={dashboard?.totalMailboxes ?? 0} sourceMode={dashboard?.sourceMode} permissions={dashboard?.permissions} missedAlertsCount={dashboard?.missedAlertsCount ?? missedAlerts.length} />
      <main className="main-content">
        <div className="main-inner">
          {error && <div className="api-error" role="alert"><b>Monitor API unavailable or stale</b><span>{error}</span><button onClick={refresh}>Retry</button></div>}
          {loading && !dashboard ? <div className="loading-panel"><span className="loading-spinner" /> Loading mailbox data from the Python API…</div> : !dashboard ? <div className="loading-panel loading-error"><b>No monitor data available</b><span>Start the Python API and retry. The dashboard will not substitute mock data.</span></div> : activeView === 'account' ? <AccountSettingsView account={account} directMode={isDirectSession} onSignOut={onSignOut} soundEnabled={soundEnabled} onToggleSound={toggleSound} /> : activeView === 'history' ? <AuditHistoryView history={history} onReopen={reopen} onReadEmail={(item) => setReaderEmail({ ...item, readOnly: true })} mailboxPermissions={mailboxPermissions} canExport={Boolean(dashboard.permissions?.canExport)} /> : activeView === 'reports' ? <ReportsView mailboxes={dashboard.mailboxes} history={history} alerts={alerts} stats={stats} reportTimezone={dashboard.reportTimezone} /> : activeView === 'breaches' ? <SlaBreachesView mailboxes={dashboard.mailboxes} emails={emails} history={history} now={now} onAcknowledge={acknowledge} onReadEmail={setReaderEmail} acknowledgingIds={acknowledgingIds} permissions={mailboxPermissions} /> : activeView === 'alerts' ? <AlertsView alerts={alerts} mailboxes={dashboard.mailboxes} /> : activeView === 'missed_alerts' ? <MissedAlertsView missedAlerts={missedAlerts} mailboxes={dashboard.mailboxes} onAcknowledge={acknowledge} onReadEmail={setReaderEmail} acknowledgingIds={acknowledgingIds} permissions={mailboxPermissions} /> : activeView === 'settings' ? <SettingsView dashboard={dashboard} directMode={isDirectSession} /> : activeView === 'connector' ? <MailboxConnectorView dashboard={dashboard} initialSection={connectorSection} /> : dashboard.permissions?.aggregateOnly ? <>
            <div className="page-intro"><div><span className="eyebrow">MANAGEMENT VIEW</span><h1>Mailbox overview</h1><p>Aggregate status only. Message details and actions are not available to this account.</p></div></div><KpiStrip stats={stats} onSelectKpi={handleSelectKpi} />
          </> : !dashboard.permissions?.canViewMail ? <>
            <div className="page-intro">
              <div>
                <span className="eyebrow">ADMINISTRATOR WORKSPACE</span>
                <h1>{dashboard.permissions?.canManageAccess || dashboard.permissions?.canViewConnector ? 'Ready to configure mailboxes' : 'Mailbox access is not assigned'}</h1>
                <p>{dashboard.permissions?.canManageAccess || dashboard.permissions?.canViewConnector
                  ? 'Your account has administrative access. Connect a Microsoft 365 mailbox or assign mailbox grants in Settings → Access to start monitoring.'
                  : 'Your account has no mailbox-view grants yet. Ask your Super Administrator to assign access.'}</p>
              </div>
              <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
                {dashboard.permissions?.canViewConnector && <button className="export-button" type="button" onClick={() => setActiveView('connector')}>Open Mailbox Connector</button>}
                {dashboard.permissions?.canManageAccess && <button className="export-button" type="button" onClick={() => setActiveView('settings')}>Manage Access &amp; Roles</button>}
              </div>
            </div>
            <KpiStrip stats={stats} onSelectKpi={handleSelectKpi} />
          </> : <>
            <div className="page-intro">
              <div>
                <span className="eyebrow">SERVICE OPERATIONS <span>·</span> {dashboard.sourceMode === 'unconfigured' ? 'NO LIVE SOURCE' : dashboard.sourceMode === 'degraded' ? 'SOURCE ATTENTION' : 'LIVE API'}</span>
                <h1>{pageTitles[activeView]?.[0] ?? 'Operations dashboard'}</h1>
                <p>{pageTitles[activeView]?.[1] ?? 'Mailbox acknowledgement status'}</p>
              </div>
              <div className="intro-time">
                <span className={`health-state ${dashboard.sourceMode === 'live' ? 'healthy' : 'warning'}`}>
                  <i /> {dashboard.sourceMode === 'unconfigured' ? 'No live source available' : `${dashboard.connectedMailboxes} of ${dashboard.totalMailboxes} sources healthy`}
                </span>
                <b>{formatAppDate(now, { weekday: 'short', day: 'numeric', month: 'short' })} · {formatAppTime(now, { hour: '2-digit', minute: '2-digit', second: '2-digit' })} · {dashboard.reportTimezone}</b>
              </div>
            </div>
            {activeView !== 'mailboxes' && <KpiStrip stats={stats} onSelectKpi={handleSelectKpi} />}
            {activeView === 'mailboxes' ? (
              <MailboxView key={`${mailboxFilter}-${drilldownMailboxId}`} mailboxes={dashboard.mailboxes} emails={emails} detailEmails={detailEmails} now={now} selectedId={selectedId} onSelect={setSelectedId} onConnect={dashboard.permissions?.canViewConnector ? () => setActiveView('connector') : undefined} onAcknowledge={acknowledge} onReadEmail={setReaderEmail} onDeleteEmail={removeDelivery} onBulkAcknowledge={handleBulkAcknowledge} onBulkDelete={handleBulkDelete} acknowledgingIds={acknowledgingIds} permissions={mailboxPermissions} filterMode={mailboxFilter} drilldownMailboxId={drilldownMailboxId} onFilterChange={(mode, mbId = '') => { setMailboxFilter(mode); setDrilldownMailboxId(mbId) }} />
            ) : (
              <DashboardView mailboxes={dashboard.mailboxes} emails={emails} detailEmails={detailEmails} now={now} selectedId={selectedId} onSelect={setSelectedId} onDrillDown={handleDrillDown} />
            )}
          </>}
          <footer className="app-footer"><span>© 2026 SYSNET ONE <i /> Mail Monitoring Centre</span><span><ShieldCheck size={13} /> {dashboard?.sourceMode === 'unconfigured' ? 'No live mailbox source' : 'Authenticated monitor data'}</span></footer>
        </div>
      </main>
    </div>
    <EmailReaderModal
      key={readerEmail?.id ?? 'closed'}
      email={readerEmail}
      canAcknowledge={Boolean(readerEmail && mailboxPermissions[readerEmail.mailboxId]?.canAcknowledge)}
      acknowledging={Boolean(readerEmail && acknowledgingIds.includes(readerEmail.id))}
      onAcknowledge={async (item) => {
        await acknowledge(item)
        setReaderEmail(null)
      }}
      onReplySent={async (result) => {
        showToast(result.acknowledged ? 'Reply sent and email acknowledged.' : 'Email sent successfully.')
        await refresh()
        if (result.acknowledged) setReaderEmail(null)
      }}
      onTicketCreated={(ticket) => {
        showToast(`Ticket ${ticket.ticketId} created.`)
      }}
      onClose={() => setReaderEmail(null)}
    />
    <OutlookFallback email={previewEmail} onClose={() => setPreviewEmail(null)} />
    {toast && <div className="toast-message" role="status"><span><Check size={14} /></span>{toast}</div>}
  </div>
}

function EntraApp() {
  const { instance, accounts, inProgress } = useMsal()
  const isAuthenticated = useIsAuthenticated()
  const account = instance.getActiveAccount() ?? accounts[0]
  const [signInError, setSignInError] = useState('')
  const [forgotPassword, setForgotPassword] = useState(false)

  useEffect(() => {
    if (account && instance.getActiveAccount() !== account) instance.setActiveAccount(account)
  }, [account, instance])

  useEffect(() => {
    const callbackId = instance.addEventCallback((message) => {
      if (message.eventType === EventType.LOGIN_FAILURE || message.eventType === EventType.ACQUIRE_TOKEN_FAILURE) {
        setSignInError(message.error?.message ?? 'Microsoft Entra sign-in failed.')
      }
    })
    return () => {
      if (callbackId) instance.removeEventCallback(callbackId)
    }
  }, [instance])

  const signIn = async () => {
    setSignInError('')
    try {
      await instance.loginRedirect({
        scopes: [...new Set([...loginRequest.scopes, ...apiTokenRequest.scopes])],
      })
    } catch (error) {
      setSignInError(error instanceof Error ? error.message : 'Unable to start Microsoft Entra sign-in.')
    }
  }

  const signOut = async () => {
    await instance.logoutRedirect({ account })
  }

  if (forgotPassword) {
    return <ForgotPasswordScreen
      tenantId={import.meta.env.VITE_ENTRA_TENANT_ID}
      onBack={() => setForgotPassword(false)}
    />
  }

  if (!isAuthenticated || !account) {
    return <SignInScreen
      onSignIn={signIn}
      onForgotPassword={() => setForgotPassword(true)}
      busy={inProgress !== InteractionStatus.None}
      error={signInError}
    />
  }

  return <MonitorApp account={account} onSignOut={signOut} />
}

function DirectAuthApp({ entraSetupPending = false }) {
  const [account, setAccount] = useState(getDirectAccount)
  const [signInError, setSignInError] = useState('')
  const [busy, setBusy] = useState(false)
  const [bootstrapRequired, setBootstrapRequired] = useState(false)
  const [bootstrapChecked, setBootstrapChecked] = useState(false)

  useEffect(() => {
    let active = true
    getDirectBootstrapStatus()
      .then((status) => {
        if (active) setBootstrapRequired(!status.hasUsers)
      })
      .catch((error) => {
        if (active) setSignInError(error instanceof Error ? error.message : 'Unable to check direct-account setup.')
      })
      .finally(() => {
        if (active) setBootstrapChecked(true)
      })
    return () => { active = false }
  }, [])
  const [forgotPassword, setForgotPassword] = useState(false)

  const signIn = async (username, password) => {
    setSignInError('')
    setBusy(true)
    try {
      setAccount(await signInDirect(username, password))
    } catch (error) {
      setSignInError(error instanceof Error ? error.message : 'Direct sign-in failed.')
    } finally {
      setBusy(false)
    }
  }

  const createFirstAccount = async (username, password, displayName) => {
    setSignInError('')
    setBusy(true)
    try {
      setAccount(await createFirstDirectAccount(username, password, displayName))
      setBootstrapRequired(false)
    } catch (error) {
      setSignInError(error instanceof Error ? error.message : 'First account creation failed.')
    } finally {
      setBusy(false)
    }
  }

  const signOut = () => {
    signOutDirect()
    setAccount(null)
  }

  if (forgotPassword) {
    return <ForgotPasswordScreen directMode onBack={() => setForgotPassword(false)} />
  }

  if (!account) {
    return <SignInScreen
      directMode
      dualMode={entraSetupPending}
      entraSetupPending={entraSetupPending}
      onLocalSignIn={signIn}
      onCreateFirstDirectAccount={createFirstAccount}
      bootstrapRequired={bootstrapRequired && bootstrapChecked}
      onForgotPassword={() => setForgotPassword(true)}
      busy={busy}
      error={signInError}
    />
  }
  return <MonitorApp account={account} onSignOut={signOut} isDirectSession />
}

function DualAuthApp() {
  const { instance, accounts, inProgress } = useMsal()
  const isAuthenticated = useIsAuthenticated()
  const entraAccount = instance.getActiveAccount() ?? accounts[0]
  const [directAccount, setDirectAccount] = useState(getDirectAccount)
  const [signInError, setSignInError] = useState('')
  const [busy, setBusy] = useState(false)
  const [bootstrapRequired, setBootstrapRequired] = useState(false)
  const [bootstrapChecked, setBootstrapChecked] = useState(false)
  const [forgotPassword, setForgotPassword] = useState(false)

  useEffect(() => {
    if (entraAccount && instance.getActiveAccount() !== entraAccount) {
      instance.setActiveAccount(entraAccount)
    }
  }, [entraAccount, instance])

  useEffect(() => {
    const callbackId = instance.addEventCallback((message) => {
      if (message.eventType === EventType.LOGIN_FAILURE || message.eventType === EventType.ACQUIRE_TOKEN_FAILURE) {
        setSignInError(message.error?.message ?? 'Microsoft Entra sign-in failed.')
      }
    })
    return () => {
      if (callbackId) instance.removeEventCallback(callbackId)
    }
  }, [instance])

  useEffect(() => {
    let active = true
    getDirectBootstrapStatus()
      .then((status) => {
        if (active) setBootstrapRequired(!status.hasUsers)
      })
      .catch((error) => {
        if (active) setSignInError(error instanceof Error ? error.message : 'Unable to check direct-account setup.')
      })
      .finally(() => {
        if (active) setBootstrapChecked(true)
      })
    return () => { active = false }
  }, [])

  const signInEntra = async () => {
    setSignInError('')
    try {
      await instance.loginRedirect({
        scopes: [...new Set([...loginRequest.scopes, ...apiTokenRequest.scopes])],
      })
    } catch (error) {
      setSignInError(error instanceof Error ? error.message : 'Unable to start Microsoft Entra sign-in.')
    }
  }

  const signInDirectUser = async (username, password) => {
    setSignInError('')
    setBusy(true)
    try {
      setDirectAccount(await signInDirect(username, password))
    } catch (error) {
      setSignInError(error instanceof Error ? error.message : 'Direct sign-in failed.')
    } finally {
      setBusy(false)
    }
  }

  const createFirstAccount = async (username, password, displayName) => {
    setSignInError('')
    setBusy(true)
    try {
      setDirectAccount(await createFirstDirectAccount(username, password, displayName))
      setBootstrapRequired(false)
    } catch (error) {
      setSignInError(error instanceof Error ? error.message : 'First account creation failed.')
    } finally {
      setBusy(false)
    }
  }

  const signOutDirectSession = () => {
    signOutDirect()
    setDirectAccount(null)
  }

  const signOutEntraSession = async () => {
    await instance.logoutRedirect({ account: entraAccount })
  }

  if (forgotPassword) {
    return <ForgotPasswordScreen
      directMode
      tenantId={import.meta.env.VITE_ENTRA_TENANT_ID}
      onBack={() => setForgotPassword(false)}
    />
  }

  if (directAccount) {
    return <MonitorApp account={directAccount} onSignOut={signOutDirectSession} isDirectSession />
  }

  if (isAuthenticated && entraAccount) {
    return <MonitorApp account={entraAccount} onSignOut={signOutEntraSession} isDirectSession={false} />
  }

  return <SignInScreen
    directMode
    dualMode
    onSignIn={signInEntra}
    onLocalSignIn={signInDirectUser}
    onCreateFirstDirectAccount={createFirstAccount}
    bootstrapRequired={bootstrapRequired && bootstrapChecked}
    onForgotPassword={() => setForgotPassword(true)}
    busy={busy || inProgress !== InteractionStatus.None}
    error={signInError}
  />
}

function App() {
  if (dualAuthEnabled) {
    return entraReady ? <DualAuthApp /> : <DirectAuthApp entraSetupPending />
  }
  return directAuthEnabled ? <DirectAuthApp /> : <EntraApp />
}

export default App