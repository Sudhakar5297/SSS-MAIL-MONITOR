import {
  BellRing,
  Check,
  CheckCircle2,
  CircleDashed,
  CloudCog,
  KeyRound,
  Mail,
  Pause,
  Pencil,
  Play,
  PlugZap,
  RefreshCw,
  RotateCcw,
  Send,
  ShieldCheck,
  Timer,
  Trash2,
  Users,
  X,
} from 'lucide-react'

import { formatAppDateTime } from '../utils/emailTime.js'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  configureConnectorCredentials,
  configureConnectorMailbox,
  deleteConnectorMailbox,
  getConnectorStatus,
  getRbacCatalog,
  getSmtpSettings,
  restoreConnectorMailbox,
  saveSmtpSettings,
  syncConnectorMailbox,
  testConnector,
  testSmtpSettings,
  updateConnectorMailbox,
} from '../api/mailMonitor.js'

const initialCredentials = {
  tenantId: '',
  clientId: '',
  clientSecret: '',
  pollIntervalSeconds: 60,
}

const initialMailbox = {
  name: '',
  email: '',
  category: 'Helpdesk',
  folderId: 'inbox',
  folderName: 'Inbox',
  initialSyncFrom: '',
  acknowledgementMinutes: 20,
  supervisorAlertMinutes: 10,
  repeatMinutes: 5,
  includeSubfolders: true,
  firstLevelSupervisorEmail: '',
  higherLevelSupervisorEmail: '',
  alertChannel: 'mail',
  teamsWebhookUrl: '',
}

const initialSmtp = {
  host: '',
  port: 587,
  username: '',
  password: '',
  hasPassword: false,
  fromEmail: '',
  useTls: true,
  teamsWebhookUrl: '',
  configured: false,
}

function MailboxUserAssignmentPicker({
  rbacCatalog,
  selectedPrincipalIds,
  onChangeSelectedIds,
}) {
  const [roleFilter, setRoleFilter] = useState('all')
  const [userSearch, setUserSearch] = useState('')

  const filteredPrincipals = useMemo(() => {
    const principals = rbacCatalog?.principals ?? []
    const query = userSearch.trim().toLowerCase()
    return principals.filter((principal) => {
      if (roleFilter !== 'all' && !(principal.roleIds ?? []).includes(roleFilter)) return false
      if (query && !`${principal.displayName} ${principal.email}`.toLowerCase().includes(query)) return false
      return true
    })
  }, [rbacCatalog?.principals, roleFilter, userSearch])

  const toggle = (id) => {
    onChangeSelectedIds(
      selectedPrincipalIds.includes(id)
        ? selectedPrincipalIds.filter((item) => item !== id)
        : [...selectedPrincipalIds, id],
    )
  }

  const selectVisible = () => {
    const next = new Set(selectedPrincipalIds)
    for (const principal of filteredPrincipals) next.add(principal.id)
    onChangeSelectedIds([...next])
  }

  const clearVisible = () => {
    const visible = new Set(filteredPrincipals.map((principal) => principal.id))
    onChangeSelectedIds(selectedPrincipalIds.filter((id) => !visible.has(id)))
  }

  return (
    <div className="connector-assign-box">
      <div className="connector-assign-header">
        <div>
          <strong><Users size={15} /> Assign users / roles to monitor this mailbox</strong>
          <small>Select a single user, multiple users, or filter by role. Administrator &amp; Super Administrator can view all mailboxes by default.</small>
        </div>
        <span className="rbac-selected-badge">{selectedPrincipalIds.length} selected</span>
      </div>
      <div className="connector-assign-controls">
        <select value={roleFilter} onChange={(event) => setRoleFilter(event.target.value)} aria-label="Filter users by role">
          <option value="all">All roles</option>
          {(rbacCatalog?.roles ?? []).map((role) => (
            <option key={role.id} value={role.id}>{role.name}</option>
          ))}
        </select>
        <input
          type="search"
          value={userSearch}
          onChange={(event) => setUserSearch(event.target.value)}
          placeholder="Search user name or email…"
        />
        <button type="button" className="rbac-pill-btn" onClick={selectVisible}>Select visible</button>
        <button type="button" className="rbac-pill-btn" onClick={clearVisible}>Clear</button>
      </div>
      <div className="connector-assign-list">
        {filteredPrincipals.map((principal) => {
          const checked = selectedPrincipalIds.includes(principal.id)
          return (
            <label key={principal.id} className={`connector-assign-item ${checked ? 'checked' : ''}`}>
              <input
                type="checkbox"
                checked={checked}
                onChange={() => toggle(principal.id)}
              />
              <span>
                <b>{principal.displayName}</b>
                <small>{principal.email}</small>
              </span>
            </label>
          )
        })}
        {filteredPrincipals.length === 0 && (
          <div className="connector-assign-empty">No users match the selected role or search.</div>
        )}
      </div>
    </div>
  )
}

export default function MailboxConnectorView({ dashboard, initialSection = 'setup' }) {
  const [section, setSection] = useState(initialSection)
  const [status, setStatus] = useState(null)
  const [rbacCatalog, setRbacCatalog] = useState(null)
  const [selectedPrincipalIds, setSelectedPrincipalIds] = useState([])
  const [showDeleted, setShowDeleted] = useState(false)
  const [credentials, setCredentials] = useState(initialCredentials)
  const [smtp, setSmtp] = useState(initialSmtp)
  const [smtpTestEmail, setSmtpTestEmail] = useState('')
  const [smtpNotice, setSmtpNotice] = useState('')
  const [mailbox, setMailbox] = useState(initialMailbox)
  const [editingId, setEditingId] = useState('')
  const [editDraft, setEditDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [testResult, setTestResult] = useState(null)
  const [savedMailbox, setSavedMailbox] = useState(null)
  const [confirmRemove, setConfirmRemove] = useState(null)

  const load = useCallback(async (includeDeleted = showDeleted) => {
    setBusy(true)
    setError('')
    try {
      const response = await getConnectorStatus({ includeDeleted })
      setStatus(response)
      setCredentials((current) => ({
        ...current,
        tenantId: response.credentials.tenantId,
        clientId: response.credentials.clientId,
        pollIntervalSeconds: response.credentials.pollIntervalSeconds,
      }))
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to load connector status.')
    } finally {
      setBusy(false)
    }
  }, [showDeleted])

  useEffect(() => {
    let active = true
    const requests = [
      getConnectorStatus({ includeDeleted: showDeleted }),
      getSmtpSettings().catch(() => null),
    ]
    if (dashboard.permissions?.canManageAccess) {
      requests.push(getRbacCatalog().catch(() => null))
    }
    Promise.all(requests)
      .then(([response, smtpRes, catalog]) => {
        if (!active) return
        setStatus(response)
        if (smtpRes) {
          setSmtp((current) => ({ ...current, ...smtpRes, password: '' }))
        }
        if (catalog) setRbacCatalog(catalog)
        setCredentials((current) => ({
          ...current,
          tenantId: response.credentials.tenantId,
          clientId: response.credentials.clientId,
          pollIntervalSeconds: response.credentials.pollIntervalSeconds,
        }))
      })
      .catch((requestError) => {
        if (active) setError(requestError instanceof Error ? requestError.message : 'Unable to load connector status.')
      })
      .finally(() => {
        if (active) setBusy(false)
      })
    return () => { active = false }
  }, [showDeleted, dashboard.permissions?.canManageAccess])

  const changeCredential = (key, value) => {
    setCredentials((current) => ({ ...current, [key]: value }))
    setTestResult(null)
  }

  const changeMailbox = (key, value) => {
    setMailbox((current) => ({ ...current, [key]: value }))
    setTestResult(null)
    setSavedMailbox(null)
  }

  const saveCredentials = async () => {
    setBusy(true)
    setError('')
    try {
      await configureConnectorCredentials(credentials)
      setCredentials((current) => ({ ...current, clientSecret: '' }))
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to save Graph credentials.')
    } finally {
      setBusy(false)
    }
  }

  const handleSaveSmtp = async () => {
    setBusy(true)
    setError('')
    setSmtpNotice('')
    try {
      await saveSmtpSettings({
        host: smtp.host,
        port: Number(smtp.port) || 587,
        username: smtp.username,
        password: smtp.password || undefined,
        fromEmail: smtp.fromEmail,
        useTls: smtp.useTls,
        teamsWebhookUrl: smtp.teamsWebhookUrl,
      })
      const refreshed = await getSmtpSettings()
      setSmtp((current) => ({ ...current, ...refreshed, password: '' }))
      setSmtpNotice('SMTP & Teams alert configuration saved.')
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to save SMTP settings.')
    } finally {
      setBusy(false)
    }
  }

  const handleTestSmtp = async () => {
    if (!smtpTestEmail.trim()) return
    setBusy(true)
    setError('')
    setSmtpNotice('')
    try {
      await testSmtpSettings(smtpTestEmail.trim())
      setSmtpNotice(`Test alert email sent to ${smtpTestEmail.trim()}.`)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'SMTP test failed.')
    } finally {
      setBusy(false)
    }
  }

  const testConnection = async () => {
    setBusy(true)
    setError('')
    setTestResult(null)
    try {
      if (credentials.clientSecret) {
        await configureConnectorCredentials(credentials)
        setCredentials((current) => ({ ...current, clientSecret: '' }))
      }
      const result = await testConnector(mailbox.email, mailbox.folderId)
      setTestResult({ ...result, testKey })
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Mailbox connection test failed.')
    } finally {
      setBusy(false)
    }
  }

  const saveMailbox = async () => {
    setBusy(true)
    setError('')
    setSavedMailbox(null)
    try {
      const result = await configureConnectorMailbox({
        ...mailbox,
        initialSyncFrom: mailbox.initialSyncFrom.includes('Z')
          ? mailbox.initialSyncFrom
          : `${mailbox.initialSyncFrom}:00Z`,
        assignedGrants: selectedPrincipalIds.map((principalRowId) => ({
          principalRowId,
          role: 'engineer',
        })),
      })
      setSavedMailbox(result)
      setSelectedPrincipalIds([])
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to configure mailbox.')
    } finally {
      setBusy(false)
    }
  }

  const toggleMailboxEnabled = async (item) => {
    setBusy(true)
    setError('')
    try {
      await updateConnectorMailbox(item.id, !item.enabled)
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to update mailbox state.')
    } finally {
      setBusy(false)
    }
  }

  const startEdit = (item) => {
    setEditingId(item.id)
    const assigned = item.assignedGrants ?? []
    setEditDraft({
      name: item.name,
      category: item.category,
      acknowledgementMinutes: item.acknowledgementMinutes ?? 5,
      supervisorAlertMinutes: item.supervisorAlertMinutes ?? 10,
      repeatMinutes: item.repeatMinutes ?? 5,
      includeSubfolders: Boolean(item.includeSubfolders),
      firstLevelSupervisorEmail: item.firstLevelSupervisorEmail ?? '',
      higherLevelSupervisorEmail: item.higherLevelSupervisorEmail ?? '',
      alertChannel: item.alertChannel ?? 'mail',
      teamsWebhookUrl: item.teamsWebhookUrl ?? '',
      assignedPrincipalIds: assigned.map((g) => g.principalRowId),
    })
  }

  const saveEdit = async (mailboxId) => {
    setBusy(true)
    setError('')
    try {
      await updateConnectorMailbox(mailboxId, {
        name: editDraft.name,
        category: editDraft.category,
        acknowledgementMinutes: editDraft.acknowledgementMinutes,
        supervisorAlertMinutes: editDraft.supervisorAlertMinutes,
        repeatMinutes: editDraft.repeatMinutes,
        includeSubfolders: editDraft.includeSubfolders,
        firstLevelSupervisorEmail: editDraft.firstLevelSupervisorEmail ?? '',
        higherLevelSupervisorEmail: editDraft.higherLevelSupervisorEmail ?? '',
        alertChannel: editDraft.alertChannel ?? 'mail',
        teamsWebhookUrl: editDraft.teamsWebhookUrl ?? '',
        assignedGrants: (editDraft.assignedPrincipalIds ?? []).map((principalRowId) => ({
          principalRowId,
          role: 'engineer',
        })),
      })
      setEditingId('')
      setEditDraft(null)
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to update mailbox.')
    } finally {
      setBusy(false)
    }
  }

  const removeMailbox = async (item, permanent = false) => {
    setBusy(true)
    setError('')
    try {
      await deleteConnectorMailbox(item.id, { permanent })
      setConfirmRemove(null)
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to remove mailbox.')
    } finally {
      setBusy(false)
    }
  }

  const restoreMailbox = async (item) => {
    setBusy(true)
    setError('')
    try {
      await restoreConnectorMailbox(item.id)
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to restore mailbox.')
    } finally {
      setBusy(false)
    }
  }

  const syncNow = async (item) => {
    setBusy(true)
    setError('')
    try {
      await syncConnectorMailbox(item.id)
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to sync mailbox.')
    } finally {
      setBusy(false)
    }
  }

  const configured = status?.credentials.configured
  const testKey = `${mailbox.email.trim().toLowerCase()}|${mailbox.folderId.trim()}`
  const testMatches = testResult?.testKey === testKey
  const activeMailboxes = (status?.mailboxes ?? []).filter((item) => !item.deletedAt)

  return <section className="connector-view">
    <div className="page-intro">
      <div>
        <span className="eyebrow">MICROSOFT 365 INGESTION</span>
        <h1>Mailbox Connector</h1>
        <p>Configure app-only Graph credentials, onboard monitored folders, and manage connected mailboxes.</p>
      </div>
      <span className={`connector-state ${configured ? 'ready' : 'pending'}`}><i /> {configured ? 'Graph credentials configured' : 'Credentials required'}</span>
    </div>

    <div className="settings-tabs" role="tablist" aria-label="Mailbox connector sections">
      <button type="button" className={section === 'setup' ? 'active' : ''} onClick={() => setSection('setup')}>
        <CloudCog size={15} /> Setup &amp; Credentials
      </button>
      <button type="button" className={section === 'smtp' ? 'active' : ''} onClick={() => setSection('smtp')}>
        <BellRing size={15} /> Mail SMTP &amp; Teams Alerts
      </button>
      <button type="button" className={section === 'connected' ? 'active' : ''} onClick={() => setSection('connected')}>
        <Mail size={15} /> Connected Mailboxes ({activeMailboxes.length})
      </button>
    </div>

    {error && <div className="api-error rbac-error" role="alert"><b>Connector configuration unavailable</b><span>{error}</span><button onClick={() => load()}>Retry</button></div>}

    {section === 'setup' && (
      <>
        <div className="connector-summary-grid">
          <article className="panel connector-summary"><div className="connector-summary-icon"><Mail size={22} /></div><div><span>Configured mailboxes</span><b>{activeMailboxes.length || dashboard.totalMailboxes}</b><small>Approved source scope</small></div></article>
          <article className="panel connector-summary"><div className="connector-summary-icon green"><CheckCircle2 size={22} /></div><div><span>Healthy sources</span><b>{activeMailboxes.filter((item) => item.healthStatus === 'healthy').length ?? dashboard.connectedMailboxes}</b><small>Successful Graph reconciliation</small></div></article>
          <article className="panel connector-summary"><div className="connector-summary-icon amber"><CircleDashed size={22} /></div><div><span>Credential state</span><b>{configured ? 'Ready' : 'Required'}</b><small>Protected worker environment</small></div></article>
        </div>

        <div className="connector-config-grid">
          <section className="panel connector-config-card">
            <div className="panel-heading"><div><h2><CloudCog size={18} /> Microsoft Graph application</h2><p>Use a separate confidential app-only ingestion application.</p></div></div>
            <div className="connector-form-grid">
              <label>Tenant ID<input required value={credentials.tenantId} onChange={(event) => changeCredential('tenantId', event.target.value)} placeholder="00000000-0000-0000-0000-000000000000" /></label>
              <label>Application (client) ID<input required value={credentials.clientId} onChange={(event) => changeCredential('clientId', event.target.value)} placeholder="00000000-0000-0000-0000-000000000000" /></label>
              <label>Client secret<input required={!configured} type="password" value={credentials.clientSecret} onChange={(event) => changeCredential('clientSecret', event.target.value)} placeholder={configured ? 'Stored securely — enter to replace' : 'Enter the confidential client secret'} /></label>
              <label>Worker poll interval<input type="number" min="10" max="3600" value={credentials.pollIntervalSeconds} onChange={(event) => changeCredential('pollIntervalSeconds', Number(event.target.value))} /><small>Seconds</small></label>
            </div>
            <div className="connector-form-actions">
              <span><KeyRound size={14} /> Secret is written only to the protected local worker environment, never PostgreSQL.</span>
              <button disabled={busy || !credentials.tenantId || !credentials.clientId || (!credentials.clientSecret && !configured)} onClick={saveCredentials}>Save credentials</button>
            </div>
          </section>

          <section className="panel connector-config-card">
            <div className="panel-heading"><div><h2><Mail size={18} /> Mailbox and folder</h2><p>Configure the exact Microsoft 365 source, supervisor escalation path, and alert channel.</p></div></div>
            <div className="connector-form-grid">
              <label>Mailbox display name<input required value={mailbox.name} onChange={(event) => changeMailbox('name', event.target.value)} placeholder="Helpdesk Singapore" /></label>
              <label>Mailbox email<input required type="email" value={mailbox.email} onChange={(event) => changeMailbox('email', event.target.value)} placeholder="helpdesk@example.com" /></label>
              <label>Category<select value={mailbox.category} onChange={(event) => changeMailbox('category', event.target.value)}><option>Helpdesk</option><option>Website Sales</option><option>Critical Monitoring</option><option>Other Monitoring</option><option>Shared / General</option></select></label>
              <label>Folder ID or name<input required value={mailbox.folderId} onChange={(event) => changeMailbox('folderId', event.target.value)} placeholder="inbox" /></label>
              <label>Folder display name<input required value={mailbox.folderName} onChange={(event) => changeMailbox('folderName', event.target.value)} placeholder="Inbox" /></label>
              <label>Initial sync timestamp<input required type="datetime-local" value={mailbox.initialSyncFrom} onChange={(event) => changeMailbox('initialSyncFrom', event.target.value)} /><small>UTC timestamp; Graph delta is bounded to this value.</small></label>
              <label>Acknowledgement threshold<input required type="number" min="1" max="1440" value={mailbox.acknowledgementMinutes} onChange={(event) => changeMailbox('acknowledgementMinutes', Number(event.target.value))} /><small>Minutes</small></label>
              <label>Supervisor alert<input required type="number" min="1" max="1440" value={mailbox.supervisorAlertMinutes} onChange={(event) => changeMailbox('supervisorAlertMinutes', Number(event.target.value))} /><small>Minutes</small></label>
              <label>Repeat interval<input required type="number" min="1" max="1440" value={mailbox.repeatMinutes} onChange={(event) => changeMailbox('repeatMinutes', Number(event.target.value))} /><small>Minutes (3 repeats escalate)</small></label>
              <label>Alert delivery channel
                <select value={mailbox.alertChannel} onChange={(event) => changeMailbox('alertChannel', event.target.value)}>
                  <option value="mail">Mail (SMTP)</option>
                  <option value="teams">Microsoft Teams</option>
                  <option value="both">Mail + Microsoft Teams</option>
                </select>
              </label>
              <label>First-level supervisor email<input type="email" value={mailbox.firstLevelSupervisorEmail} onChange={(event) => changeMailbox('firstLevelSupervisorEmail', event.target.value)} placeholder="supervisor.l1@sysnetsystem.in" /></label>
              <label>Next higher-level supervisor email<input type="email" value={mailbox.higherLevelSupervisorEmail} onChange={(event) => changeMailbox('higherLevelSupervisorEmail', event.target.value)} placeholder="manager.l2@sysnetsystem.in" /></label>
              {mailbox.alertChannel !== 'mail' && (
                <label style={{ gridColumn: '1 / -1' }}>Teams webhook URL (optional override)
                  <input value={mailbox.teamsWebhookUrl} onChange={(event) => changeMailbox('teamsWebhookUrl', event.target.value)} placeholder="Leave blank to use default Teams webhook from SMTP & Teams card" />
                </label>
              )}
              <label style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', marginTop: 4 }}>
                <input type="checkbox" style={{ width: 16, height: 16 }} checked={mailbox.includeSubfolders} onChange={(event) => changeMailbox('includeSubfolders', event.target.checked)} />
                <span>Include all subfolders under this folder (automatically discovers &amp; syncs nested folders)</span>
              </label>
            </div>
            {rbacCatalog && (
              <MailboxUserAssignmentPicker
                rbacCatalog={rbacCatalog}
                selectedPrincipalIds={selectedPrincipalIds}
                onChangeSelectedIds={setSelectedPrincipalIds}
              />
            )}
            <div className="connector-form-actions connector-test-actions">
              <button className="secondary" disabled={busy || !configured || !mailbox.email || !mailbox.folderId} onClick={testConnection}><PlugZap size={15} /> Test Graph access</button>
              <button disabled={busy || !testMatches || !mailbox.name || !mailbox.initialSyncFrom} onClick={saveMailbox}><ShieldCheck size={15} /> Configure mailbox</button>
            </div>
            {testResult && <div className="connector-test-result"><CheckCircle2 size={16} /><span><b>Connection test passed.</b> Graph can read folder <code>{testResult.folderName}</code> and its delta feed.</span></div>}
            {savedMailbox && <div className="connector-test-result"><CheckCircle2 size={16} /><span><b>Mailbox configured.</b> View it in the Connected Mailboxes tab.</span></div>}
          </section>
        </div>
      </>
    )}

    {section === 'smtp' && (
      <section className="panel connector-config-card">
        <div className="panel-heading">
          <div>
            <h2><BellRing size={18} /> Mail SMTP &amp; Microsoft Teams Alerts</h2>
            <p>Configure outgoing SMTP for 5-minute overdue repeats, 3-repeat escalations, 10-alert mailbox escalations, and Teams webhooks.</p>
          </div>
          <span className={`connector-state ${smtp.configured ? 'ready' : 'pending'}`}><i /> {smtp.configured ? 'SMTP Ready' : 'Not configured'}</span>
        </div>
        <div className="connector-form-grid">
          <label>SMTP Host<input value={smtp.host} onChange={(e) => setSmtp((c) => ({ ...c, host: e.target.value }))} placeholder="smtp.office365.com" /></label>
          <label>SMTP Port<input type="number" min="1" max="65535" value={smtp.port} onChange={(e) => setSmtp((c) => ({ ...c, port: Number(e.target.value) }))} /></label>
          <label>SMTP Username<input value={smtp.username} onChange={(e) => setSmtp((c) => ({ ...c, username: e.target.value }))} placeholder="alerts@sysnetsystem.in" /></label>
          <label>SMTP Password<input type="password" value={smtp.password} onChange={(e) => setSmtp((c) => ({ ...c, password: e.target.value }))} placeholder={smtp.hasPassword ? 'Stored securely — enter to replace' : 'App password or SMTP secret'} /></label>
          <label>From Email<input type="email" value={smtp.fromEmail} onChange={(e) => setSmtp((c) => ({ ...c, fromEmail: e.target.value }))} placeholder="mailmonitor@sysnetsystem.in" /></label>
          <label>Default Teams Webhook URL<input value={smtp.teamsWebhookUrl} onChange={(e) => setSmtp((c) => ({ ...c, teamsWebhookUrl: e.target.value }))} placeholder="https://outlook.office.com/webhook/..." /></label>
          <label style={{ gridColumn: '1 / -1', display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}>
            <input type="checkbox" style={{ width: 16, height: 16 }} checked={Boolean(smtp.useTls)} onChange={(e) => setSmtp((c) => ({ ...c, useTls: e.target.checked }))} />
            <span>Use STARTTLS encryption (recommended for port 587)</span>
          </label>
        </div>
        <div className="connector-form-actions">
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <input
              type="email"
              value={smtpTestEmail}
              onChange={(e) => setSmtpTestEmail(e.target.value)}
              placeholder="Test recipient email…"
              style={{ height: 34, padding: '0 10px', borderRadius: 8, border: '1px solid var(--line)', fontSize: 12.5 }}
            />
            <button type="button" className="secondary" disabled={busy || !smtp.configured || !smtpTestEmail.trim()} onClick={handleTestSmtp}>
              <Send size={13} /> Test SMTP
            </button>
          </div>
          <button type="button" disabled={busy || !smtp.host.trim() || !smtp.fromEmail.trim()} onClick={handleSaveSmtp}>Save SMTP settings</button>
        </div>
        {smtpNotice && <div className="connector-test-result"><CheckCircle2 size={16} /><span>{smtpNotice}</span></div>}
      </section>
    )}

    {section === 'connected' && (
      <section className="panel connector-configured-list">
        <div className="panel-heading">
          <div>
            <h2>Connected mailboxes</h2>
            <p>Manage monitored folders, SLA &amp; escalation thresholds, alert channels, and soft-delete recovery.</p>
          </div>
          {status?.isAdminOrSuper && (
            <button type="button" className={`rbac-pill-btn ${showDeleted ? 'active' : ''}`} onClick={() => setShowDeleted((current) => !current)}>
              {showDeleted ? 'Hide deleted' : 'Show deleted'}
            </button>
          )}
        </div>

        <div className="connector-mb-card-list">
          {(status?.mailboxes ?? []).map((item) => {
            const initials = item.name.split(/[\s_-]+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase() || 'MB'
            const isHealthy = item.healthStatus === 'healthy' && !item.deletedAt
            return (
              <article className={`connector-mb-card ${item.deletedAt ? 'is-deleted' : ''}`} key={item.id}>
                <div className="connector-mb-card-top">
                  <div className="connector-mb-identity">
                    <span className="mv-avatar">{initials}</span>
                    <div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                        <b>{item.name}</b>
                        <span className="mv-badge neutral">{item.category}</span>
                        <span className={`connector-health ${isHealthy ? 'healthy' : 'pending'}`}>
                          {item.deletedAt ? 'deleted' : item.healthStatus}
                        </span>
                      </div>
                      <small>{item.email}{item.deletedAt ? ' · Soft deleted' : ''}</small>
                    </div>
                  </div>

                  <div className="connector-actions">
                    {item.deletedAt ? (
                      <>
                        <button type="button" className="connector-btn" disabled={busy} onClick={() => restoreMailbox(item)}><RotateCcw size={13} /> Restore</button>
                        {status?.isAdminOrSuper && (
                          confirmRemove?.id === item.id && confirmRemove.permanent ? (
                            <>
                              <button type="button" className="connector-btn confirm" disabled={busy} onClick={() => removeMailbox(item, true)}>Confirm permanent</button>
                              <button type="button" className="connector-btn" disabled={busy} onClick={() => setConfirmRemove(null)}>Cancel</button>
                            </>
                          ) : (
                            <button type="button" className="connector-btn danger" disabled={busy} onClick={() => setConfirmRemove({ id: item.id, permanent: true })}>
                              <Trash2 size={13} /> Permanent delete
                            </button>
                          )
                        )}
                      </>
                    ) : confirmRemove?.id === item.id ? (
                      <>
                        <button type="button" className="connector-btn confirm" disabled={busy} onClick={() => removeMailbox(item, false)}>Confirm delete</button>
                        <button type="button" className="connector-btn" disabled={busy} onClick={() => setConfirmRemove(null)}>Cancel</button>
                      </>
                    ) : (
                      <>
                        <button type="button" className="connector-btn" disabled={busy} onClick={() => syncNow(item)} title="Sync & reconcile subfolders now"><RefreshCw size={13} /> Sync</button>
                        <button type="button" className="connector-btn" disabled={busy} onClick={() => startEdit(item)}><Pencil size={13} /> Edit</button>
                        <button type="button" className="connector-btn" disabled={busy} onClick={() => toggleMailboxEnabled(item)}>
                          {item.enabled ? <><Pause size={13} /> Pause</> : <><Play size={13} /> Enable</>}
                        </button>
                        <button type="button" className="connector-btn danger" disabled={busy} onClick={() => setConfirmRemove({ id: item.id, permanent: false })}>
                          <Trash2 size={13} /> Delete
                        </button>
                      </>
                    )}
                  </div>
                </div>

                <div className="connector-mb-meta-grid">
                  <div>
                    <span>FOLDER &amp; SCOPE</span>
                    <b>{item.folderName}</b>
                    <small>{item.folderId}{item.includeSubfolders ? ` · +${item.subfolderCount ?? 0} subfolders` : ''}</small>
                  </div>
                  <div>
                    <span>SLA &amp; REPEAT</span>
                    <b>20m SLA · {item.repeatMinutes ?? 5}m repeat</b>
                    <small>Last sync: {item.lastSuccessfulSyncAt ? formatAppDateTime(item.lastSuccessfulSyncAt) : 'Not synced'}</small>
                  </div>
                  <div>
                    <span>ALERT CHANNEL</span>
                    <b>{(item.alertChannel || 'mail') === 'both' ? 'Mail + Teams' : (item.alertChannel || 'mail') === 'teams' ? 'Microsoft Teams' : 'Mail (SMTP)'}</b>
                    <small>{item.supervisorAlertCount ?? 0} supervisor alerts sent</small>
                  </div>
                  <div>
                    <span>SUPERVISOR ESCALATION</span>
                    <b>L1: {item.firstLevelSupervisorEmail || 'Not set'}</b>
                    <small>L2: {item.higherLevelSupervisorEmail || 'Not set'}</small>
                  </div>
                </div>

                {editingId === item.id && editDraft && (
                  <div className="connector-mb-edit-box">
                    <div className="inline-edit-row">
                      <input value={editDraft.name} maxLength={160} onChange={(event) => setEditDraft((current) => ({ ...current, name: event.target.value }))} placeholder="Display name" />
                      <select value={editDraft.category} onChange={(event) => setEditDraft((current) => ({ ...current, category: event.target.value }))}>
                        {editDraft.category && !['Helpdesk', 'Website Sales', 'Critical Monitoring', 'Other Monitoring', 'Shared / General'].includes(editDraft.category) && (
                          <option value={editDraft.category}>{editDraft.category}</option>
                        )}
                        <option>Helpdesk</option>
                        <option>Website Sales</option>
                        <option>Critical Monitoring</option>
                        <option>Other Monitoring</option>
                        <option>Shared / General</option>
                      </select>
                      <input type="number" min="1" max="1440" value={editDraft.acknowledgementMinutes} onChange={(event) => setEditDraft((current) => ({ ...current, acknowledgementMinutes: Number(event.target.value) }))} title="Ack SLA (min)" />
                      <input type="number" min="1" max="1440" value={editDraft.supervisorAlertMinutes} onChange={(event) => setEditDraft((current) => ({ ...current, supervisorAlertMinutes: Number(event.target.value) }))} title="Alert (min)" />
                      <input type="number" min="1" max="1440" value={editDraft.repeatMinutes} onChange={(event) => setEditDraft((current) => ({ ...current, repeatMinutes: Number(event.target.value) }))} title="Repeat (min)" />
                      <label className="inline-check"><input type="checkbox" checked={Boolean(editDraft.includeSubfolders)} onChange={(event) => setEditDraft((current) => ({ ...current, includeSubfolders: event.target.checked }))} /> Include subfolders</label>
                      <div className="row-action-btns">
                        <button type="button" className="connector-btn confirm" disabled={busy || !editDraft.name.trim()} onClick={() => saveEdit(item.id)}><Check size={13} /> Save</button>
                        <button type="button" className="connector-btn" disabled={busy} onClick={() => { setEditingId(''); setEditDraft(null) }}><X size={13} /> Cancel</button>
                      </div>
                    </div>
                    <div className="connector-form-grid" style={{ background: '#ffffff', padding: 12, borderRadius: 10, border: '1px solid var(--line)' }}>
                      <label>First-level supervisor email
                        <input type="email" value={editDraft.firstLevelSupervisorEmail ?? ''} onChange={(e) => setEditDraft((c) => ({ ...c, firstLevelSupervisorEmail: e.target.value }))} placeholder="supervisor.l1@sysnetsystem.in" />
                      </label>
                      <label>Next higher-level supervisor email
                        <input type="email" value={editDraft.higherLevelSupervisorEmail ?? ''} onChange={(e) => setEditDraft((c) => ({ ...c, higherLevelSupervisorEmail: e.target.value }))} placeholder="manager.l2@sysnetsystem.in" />
                      </label>
                      <label>Alert channel
                        <select value={editDraft.alertChannel ?? 'mail'} onChange={(e) => setEditDraft((c) => ({ ...c, alertChannel: e.target.value }))}>
                          <option value="mail">Mail (SMTP)</option>
                          <option value="teams">Microsoft Teams</option>
                          <option value="both">Mail + Microsoft Teams</option>
                        </select>
                      </label>
                      <label>Teams webhook URL (optional)
                        <input value={editDraft.teamsWebhookUrl ?? ''} onChange={(e) => setEditDraft((c) => ({ ...c, teamsWebhookUrl: e.target.value }))} placeholder="https://outlook.office.com/webhook/..." />
                      </label>
                    </div>
                    {rbacCatalog && (
                      <MailboxUserAssignmentPicker
                        rbacCatalog={rbacCatalog}
                        selectedPrincipalIds={editDraft.assignedPrincipalIds ?? []}
                        onChangeSelectedIds={(ids) => setEditDraft((current) => ({ ...current, assignedPrincipalIds: ids }))}
                      />
                    )}
                  </div>
                )}
              </article>
            )
          })}
          {!status?.mailboxes.length && <div className="connector-empty"><Timer size={18} /> No source mailbox has been configured.</div>}
        </div>
      </section>
    )}
  </section>
}
