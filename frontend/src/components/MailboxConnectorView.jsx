import {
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
  restoreConnectorMailbox,
  syncConnectorMailbox,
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
  acknowledgementMinutes: 20,
  supervisorAlertMinutes: 10,
  repeatMinutes: 5,
  includeSubfolders: true,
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
    const requests = [getConnectorStatus({ includeDeleted: showDeleted })]
    if (dashboard.permissions?.canManageAccess) {
      requests.push(getRbacCatalog().catch(() => null))
    }
    Promise.all(requests)
      .then(([response, catalog]) => {
        if (!active) return
        setStatus(response)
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

    {section === 'connected' && (
      <>
        <section className="panel connector-configured-list">
          <div className="panel-heading">
            <div><h2>Connected mailboxes</h2><p>Each source has a durable folder cursor, editable policy thresholds, and soft-delete protection.</p></div>
            {status?.isAdminOrSuper && (
              <button type="button" className={`rbac-pill-btn ${showDeleted ? 'active' : ''}`} onClick={() => setShowDeleted((current) => !current)}>
                {showDeleted ? 'Hide deleted' : 'Show deleted'}
              </button>
            )}
          </div>
          <div className="connector-table">
            <div className="connector-table-head"><span>Mailbox</span><span>Folder</span><span>Category</span><span>Health</span><span>Last sync</span><span>Control</span></div>
            {(status?.mailboxes ?? []).map((item) => (
              <div className={`connector-table-row ${item.deletedAt ? 'is-deleted' : ''}`} key={item.id}>
                {editingId === item.id && editDraft ? (
                  <div style={{ gridColumn: '1 / -1', display: 'grid', gap: 12 }}>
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
                    {rbacCatalog && (
                      <MailboxUserAssignmentPicker
                        rbacCatalog={rbacCatalog}
                        selectedPrincipalIds={editDraft.assignedPrincipalIds ?? []}
                        onChangeSelectedIds={(ids) => setEditDraft((current) => ({ ...current, assignedPrincipalIds: ids }))}
                      />
                    )}
                  </div>
                ) : (
                  <>
                    <span data-label="Mailbox"><b>{item.name}</b><small>{item.email}{item.deletedAt ? ' · Soft deleted' : ''}</small></span>
                    <span data-label="Folder">{item.folderName}<small>{item.folderId}{item.includeSubfolders ? ` · +${item.subfolderCount ?? 0} subfolders` : ''}</small></span>
                    <span data-label="Category">{item.category}</span>
                    <span data-label="Health" className={`connector-health ${item.healthStatus === 'healthy' ? 'healthy' : 'pending'}`}>{item.deletedAt ? 'deleted' : item.healthStatus}</span>
                    <span data-label="Last sync">{item.lastSuccessfulSyncAt ? formatAppDateTime(item.lastSuccessfulSyncAt) : 'Not synced'}</span>
                    <span data-label="Control" className="connector-actions">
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
                    </span>
                  </>
                )}
              </div>
            ))}
            {!status?.mailboxes.length && <div className="connector-empty"><Timer size={18} /> No source mailbox has been configured.</div>}
          </div>
        </section>
      </>
    )}
  </section>
}
