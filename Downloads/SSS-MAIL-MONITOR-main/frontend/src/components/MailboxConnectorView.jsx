import {
  CheckCircle2,
  CircleDashed,
  CloudCog,
  KeyRound,
  Mail,
  Pause,
  Play,
  PlugZap,
  ShieldCheck,
  Timer,
  Trash2,
} from 'lucide-react'

import MailboxGrantsPanel from './MailboxGrantsPanel.jsx'
import { useEffect, useState } from 'react'
import {
  configureConnectorCredentials,
  configureConnectorMailbox,
  deleteConnectorMailbox,
  getConnectorStatus,
  testConnector,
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
  acknowledgementMinutes: 5,
  supervisorAlertMinutes: 10,
  repeatMinutes: 5,
}

export default function MailboxConnectorView({ dashboard }) {
  const [status, setStatus] = useState(null)
  const [credentials, setCredentials] = useState(initialCredentials)
  const [mailbox, setMailbox] = useState(initialMailbox)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [testResult, setTestResult] = useState(null)
  const [savedMailbox, setSavedMailbox] = useState(null)
  const [confirmRemoveId, setConfirmRemoveId] = useState(null)

  const load = async () => {
    setBusy(true)
    setError('')
    try {
      const response = await getConnectorStatus()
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
  }

  useEffect(() => {
    let active = true
    getConnectorStatus()
      .then((response) => {
        if (!active) return
        setStatus(response)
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
  }, [])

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
      })
      setSavedMailbox(result)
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

  const removeMailbox = async (item) => {
    setBusy(true)
    setError('')
    try {
      await deleteConnectorMailbox(item.id)
      setConfirmRemoveId(null)
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to remove mailbox.')
    } finally {
      setBusy(false)
    }
  }

  const configured = status?.credentials.configured
  const testKey = `${mailbox.email.trim().toLowerCase()}|${mailbox.folderId.trim()}`
  const testMatches = testResult?.testKey === testKey

  return <section className="connector-view">
    <div className="page-intro">
      <div>
        <span className="eyebrow">MICROSOFT 365 INGESTION</span>
        <h1>Mailbox Connector</h1>
        <p>Configure app-only Graph credentials, test mailbox access, and provision a monitored folder.</p>
      </div>
      <span className={`connector-state ${configured ? 'ready' : 'pending'}`}><i /> {configured ? 'Graph credentials configured' : 'Credentials required'}</span>
    </div>

    {error && <div className="api-error rbac-error" role="alert"><b>Connector configuration unavailable</b><span>{error}</span><button onClick={load}>Retry</button></div>}

    <div className="connector-summary-grid">
      <article className="panel connector-summary"><div className="connector-summary-icon"><Mail size={22} /></div><div><span>Configured mailboxes</span><b>{status?.mailboxes.length ?? dashboard.totalMailboxes}</b><small>Approved source scope</small></div></article>
      <article className="panel connector-summary"><div className="connector-summary-icon green"><CheckCircle2 size={22} /></div><div><span>Healthy sources</span><b>{status?.mailboxes.filter((item) => item.healthStatus === 'healthy').length ?? dashboard.connectedMailboxes}</b><small>Successful Graph reconciliation</small></div></article>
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
        <div className="panel-heading"><div><h2><Mail size={18} /> Mailbox and folder</h2><p>Configure the exact Microsoft 365 source and bounded initial sync.</p></div></div>
        <div className="connector-form-grid">
          <label>Mailbox display name<input required value={mailbox.name} onChange={(event) => changeMailbox('name', event.target.value)} placeholder="Helpdesk Singapore" /></label>
          <label>Mailbox email<input required type="email" value={mailbox.email} onChange={(event) => changeMailbox('email', event.target.value)} placeholder="helpdesk@example.com" /></label>
          <label>Category<select value={mailbox.category} onChange={(event) => changeMailbox('category', event.target.value)}><option>Helpdesk</option><option>Website Sales</option><option>Critical Monitoring</option><option>Other Monitoring</option><option>Shared / General</option></select></label>
          <label>Folder ID or name<input required value={mailbox.folderId} onChange={(event) => changeMailbox('folderId', event.target.value)} placeholder="inbox" /></label>
          <label>Folder display name<input required value={mailbox.folderName} onChange={(event) => changeMailbox('folderName', event.target.value)} placeholder="Inbox" /></label>
          <label>Initial sync timestamp<input required type="datetime-local" value={mailbox.initialSyncFrom} onChange={(event) => changeMailbox('initialSyncFrom', event.target.value)} /><small>UTC timestamp; Graph delta is bounded to this value.</small></label>
          <label>Acknowledgement threshold<input required type="number" min="1" max="1440" value={mailbox.acknowledgementMinutes} onChange={(event) => changeMailbox('acknowledgementMinutes', Number(event.target.value))} /><small>Minutes</small></label>
          <label>Supervisor alert<input required type="number" min="1" max="1440" value={mailbox.supervisorAlertMinutes} onChange={(event) => changeMailbox('supervisorAlertMinutes', Number(event.target.value))} /><small>Minutes</small></label>
          <label>Repeat interval<input required type="number" min="1" max="1440" value={mailbox.repeatMinutes} onChange={(event) => changeMailbox('repeatMinutes', Number(event.target.value))} /><small>Minutes</small></label>
        </div>
        <div className="connector-form-actions connector-test-actions">
          <button className="secondary" disabled={busy || !configured || !mailbox.email || !mailbox.folderId} onClick={testConnection}><PlugZap size={15} /> Test Graph access</button>
          <button disabled={busy || !testMatches || !mailbox.name || !mailbox.initialSyncFrom} onClick={saveMailbox}><ShieldCheck size={15} /> Configure mailbox</button>
        </div>
        {testResult && <div className="connector-test-result"><CheckCircle2 size={16} /><span><b>Connection test passed.</b> Graph can read folder <code>{testResult.folderName}</code> and its delta feed.</span></div>}
        {savedMailbox && <div className="connector-test-result"><CheckCircle2 size={16} /><span><b>Mailbox configured.</b> Start the separate Graph worker to begin ingestion.</span></div>}
      </section>
    </div>

    <section className="panel connector-configured-list">
      <div className="panel-heading"><div><h2>Configured source mailboxes</h2><p>Each source has a durable folder cursor and policy snapshot.</p></div></div>
      <div className="connector-table">
        <div className="connector-table-head"><span>Mailbox</span><span>Folder</span><span>Category</span><span>Health</span><span>Last sync</span><span>Control</span></div>
        {(status?.mailboxes ?? []).map((item) => (
          <div className="connector-table-row" key={item.id}>
            <span data-label="Mailbox"><b>{item.name}</b><small>{item.email}</small></span>
            <span data-label="Folder">{item.folderName}<small>{item.folderId}</small></span>
            <span data-label="Category">{item.category}</span>
            <span data-label="Health" className={`connector-health ${item.healthStatus === 'healthy' ? 'healthy' : 'pending'}`}>{item.healthStatus}</span>
            <span data-label="Last sync">{item.lastSuccessfulSyncAt ? new Date(item.lastSuccessfulSyncAt).toLocaleString() : 'Not synced'}</span>
            <span data-label="Control" className="connector-actions">
              {confirmRemoveId === item.id ? (
                <>
                  <button type="button" className="connector-btn confirm" disabled={busy} onClick={() => removeMailbox(item)}>Confirm remove</button>
                  <button type="button" className="connector-btn" disabled={busy} onClick={() => setConfirmRemoveId(null)}>Cancel</button>
                </>
              ) : (
                <>
                  <button type="button" className="connector-btn" disabled={busy} onClick={() => toggleMailboxEnabled(item)}>
                    {item.enabled ? <><Pause size={13} /> Pause</> : <><Play size={13} /> Enable</>}
                  </button>
                  <button type="button" className="connector-btn danger" disabled={busy} onClick={() => setConfirmRemoveId(item.id)}>
                    <Trash2 size={13} /> Remove
                  </button>
                </>
              )}
            </span>
          </div>
        ))}
        {!status?.mailboxes.length && <div className="connector-empty"><Timer size={18} /> No source mailbox has been configured.</div>}
      </div>
    </section>
    {dashboard.permissions?.canManageAccess && <MailboxGrantsPanel refreshKey={status?.mailboxes.length} />}
  </section>
}
