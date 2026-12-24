import {
  Check,
  KeyRound,
  Plus,
  ShieldCheck,
  Users,
} from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import {
  createMailboxGrant,
  createRbacPrincipal,
  createRbacRole,
  getMailboxGrants,
  getRbacCatalog,
  replaceRbacRoles,
  updateMailboxGrant,
  updateRbacRolePermissions,
} from '../api/mailMonitor.js'

const emptyRole = { name: '', description: '', permissionKeys: [] }
const emptyPrincipal = {
  tenantId: '',
  principalId: '',
  displayName: '',
  email: '',
}

export default function AccessManagementView() {
  const [catalog, setCatalog] = useState(null)
  const [selectedRoleId, setSelectedRoleId] = useState('')
  const [roleDraft, setRoleDraft] = useState(emptyRole)
  const [principalDraft, setPrincipalDraft] = useState(emptyPrincipal)
  const [selectedPrincipalRoleIds, setSelectedPrincipalRoleIds] = useState([])
  const [selectedPrincipalId, setSelectedPrincipalId] = useState('')
  const [savedNotice, setSavedNotice] = useState('')
  const [showRoleForm, setShowRoleForm] = useState(false)
  const [showPrincipalForm, setShowPrincipalForm] = useState(false)
  const [grantState, setGrantState] = useState({ grants: [], mailboxes: [] })
  const [grantDraft, setGrantDraft] = useState({ principalRowId: '', mailboxId: '', role: 'engineer' })
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')

  const load = async () => {
    setBusy(true)
    setError('')
    try {
      const [response, grantsResponse] = await Promise.all([
        getRbacCatalog(),
        getMailboxGrants(),
      ])
      setCatalog(response)
      setGrantState(grantsResponse)
      setSelectedRoleId((current) =>
        current && response.roles.some((role) => role.id === current)
          ? current
          : response.roles[0]?.id ?? '',
      )
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to load access configuration.')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    let active = true
    Promise.all([getRbacCatalog(), getMailboxGrants()])
      .then(([response, grantsResponse]) => {
        if (!active) return
        setCatalog(response)
        setGrantState(grantsResponse)
        setSelectedRoleId(response.roles[0]?.id ?? '')
      })
      .catch((requestError) => {
        if (active) {
          setError(requestError instanceof Error ? requestError.message : 'Unable to load access configuration.')
        }
      })
      .finally(() => {
        if (active) setBusy(false)
      })
    return () => { active = false }
  }, [])

  const featureGroups = useMemo(() => {
    const groups = {}
    for (const permission of catalog?.permissions ?? []) {
      if (!groups[permission.feature]) groups[permission.feature] = []
      groups[permission.feature].push(permission)
    }
    return groups
  }, [catalog])

  const selectedRole = catalog?.roles.find((role) => role.id === selectedRoleId)
  const selectedPrincipal = catalog?.principals.find((principal) => principal.id === selectedPrincipalId)

  const toggleRoleDraftPermission = (key) => {
    setRoleDraft((current) => ({
      ...current,
      permissionKeys: current.permissionKeys.includes(key)
        ? current.permissionKeys.filter((item) => item !== key)
        : [...current.permissionKeys, key],
    }))
  }

  const togglePermission = (key) => {
    if (!selectedRole?.controllable) return
    const permissionKeys = selectedRole.permissionKeys.includes(key)
      ? selectedRole.permissionKeys.filter((item) => item !== key)
      : [...selectedRole.permissionKeys, key]
    setCatalog((current) => ({
      ...current,
      roles: current.roles.map((role) =>
        role.id === selectedRole.id ? { ...role, permissionKeys } : role,
      ),
    }))
  }

  const saveRolePermissions = async () => {
    if (!selectedRole?.controllable) return
    setBusy(true)
    setError('')
    try {
      await updateRbacRolePermissions(selectedRole.id, selectedRole.permissionKeys)
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to update role permissions.')
    } finally {
      setBusy(false)
    }
  }

  const submitRole = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await createRbacRole(roleDraft)
      setRoleDraft(emptyRole)
      setShowRoleForm(false)
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to create role.')
    } finally {
      setBusy(false)
    }
  }

  const submitPrincipal = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      await createRbacPrincipal(principalDraft)
      setPrincipalDraft(emptyPrincipal)
      setShowPrincipalForm(false)
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to add user.')
    } finally {
      setBusy(false)
    }

  }

  const selectPrincipal = (principal) => {
    setSelectedPrincipalId(principal.id)
    setSelectedPrincipalRoleIds(principal.roleIds ?? [])
    setSavedNotice('')
  }

  const togglePrincipalRole = (roleId, controllable) => {
    if (!controllable) return
    setSavedNotice('')
    setSelectedPrincipalRoleIds((current) =>
      current.includes(roleId)
        ? current.filter((id) => id !== roleId)
        : [...current, roleId],
    )
  }

  const savePrincipalRoles = async () => {
    if (!selectedPrincipal) return
    setBusy(true)
    setError('')
    setSavedNotice('')
    try {
      await replaceRbacRoles(selectedPrincipal.id, selectedPrincipalRoleIds)
      setSavedNotice(`Updated roles for ${selectedPrincipal.displayName}.`)
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to update roles.')
    } finally {
      setBusy(false)
    }
  }

  const submitMailboxGrant = async (event) => {
    event.preventDefault()
    const principal = catalog?.principals.find((item) => item.id === grantDraft.principalRowId)
    if (!principal || !grantDraft.mailboxId) return
    setBusy(true)
    setError('')
    try {
      const role = grantDraft.role
      await createMailboxGrant({
        tenantId: principal.tenantId,
        principalType: 'user',
        principalId: principal.principalId,
        mailboxId: grantDraft.mailboxId,
        role,
        canViewMail: true,
        canAcknowledge: role !== 'management_tv',
        canReopen: role === 'supervisor' || role === 'admin',
        canExport: role === 'supervisor' || role === 'admin',
        canConfigure: role === 'admin',
      })
      setGrantDraft({ principalRowId: '', mailboxId: '', role: 'engineer' })
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to create mailbox grant.')
    } finally {
      setBusy(false)
    }
  }

  const toggleGrantEnabled = async (grant) => {
    setBusy(true)
    setError('')
    try {
      await updateMailboxGrant(grant.id, { enabled: !grant.enabled })
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to update mailbox grant.')
    } finally {
      setBusy(false)
    }
  }

  if (!catalog && busy) {
    return <div className="rbac-loading"><span className="loading-spinner" /> Loading access configuration…</div>
  }

  return <section className="rbac-view">
    {error && <div className="api-error rbac-error" role="alert"><b>Access configuration unavailable</b><span>{error}</span><button onClick={load}>Retry</button></div>}
    {savedNotice && <div className="settings-saved" role="status">{savedNotice}</div>}

    <div className="rbac-summary-grid">
      <article className="panel rbac-summary"><Users size={20} /><div><span>Named principals</span><b>{catalog?.principals.length ?? 0}</b></div></article>
      <article className="panel rbac-summary"><ShieldCheck size={20} /><div><span>Roles</span><b>{catalog?.roles.length ?? 0}</b></div></article>
      <article className="panel rbac-summary"><KeyRound size={20} /><div><span>Feature permissions</span><b>{catalog?.permissions.length ?? 0}</b></div></article>
    </div>

    <div className="rbac-workspace">
      <section className="panel rbac-role-list">
        <div className="panel-heading"><div><h2>Roles</h2><p>Super Administrator controls every role. Administrator controls roles below it.</p></div>{catalog?.canCreateRoles && <button className="rbac-add-button" onClick={() => setShowRoleForm((current) => !current)}><Plus size={14} /> Create role</button>}</div>
        {showRoleForm && <form className="rbac-form" onSubmit={submitRole}>
          <label>Role name<input required maxLength={160} value={roleDraft.name} onChange={(event) => setRoleDraft({ ...roleDraft, name: event.target.value })} /></label>
          <label>Description<input maxLength={1000} value={roleDraft.description} onChange={(event) => setRoleDraft({ ...roleDraft, description: event.target.value })} /></label>
          <div className="rbac-role-permissions">
            <b>Permissions</b>
            {Object.entries(featureGroups).map(([feature, permissions]) => (
              <div key={feature}>
                <span>{feature}</span>
                {permissions.map((permission) => (
                  <label key={permission.key}>
                    <input
                      type="checkbox"
                      checked={roleDraft.permissionKeys.includes(permission.key)}
                      onChange={() => toggleRoleDraftPermission(permission.key)}
                    />
                    {permission.name}
                  </label>
                ))}
              </div>
            ))}
          </div>
          <div className="rbac-form-actions"><button type="button" onClick={() => setShowRoleForm(false)}>Cancel</button><button type="submit" disabled={busy}>Create role</button></div>
        </form>}
        <div className="rbac-role-items">
          {(catalog?.roles ?? []).map((role) => (
            <button key={role.id} className={selectedRoleId === role.id ? 'selected' : ''} onClick={() => setSelectedRoleId(role.id)}>
              <span><b>{role.name}</b><small>{role.isSystem ? 'System role' : 'Custom role'} · Level {role.hierarchyLevel}</small></span>
              <span>{role.permissionKeys.length}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="panel rbac-matrix">
        <div className="panel-heading"><div><h2>{selectedRole?.name ?? 'Role permissions'}</h2><p>{selectedRole?.description || 'Select a role to review permissions.'}</p></div>{selectedRole?.controllable && <button className="rbac-save-button" disabled={busy} onClick={saveRolePermissions}><Check size={14} /> Save permissions</button>}</div>
        {selectedRole?.isSystem && <div className="rbac-system-note"><ShieldCheck size={15} /> {selectedRole.controllable ? 'Permission changes apply to every principal assigned to this role.' : 'This role is above your current hierarchy level and cannot be controlled.'}</div>}
        <div className="rbac-feature-list">
          {Object.entries(featureGroups).map(([feature, permissions]) => (
            <div className="rbac-feature" key={feature}>
              <h3>{feature}</h3>
              {permissions.map((permission) => {
                const checked = selectedRole?.permissionKeys.includes(permission.key)
                return <label key={permission.key} className={checked ? 'checked' : ''}>
                  <input type="checkbox" checked={Boolean(checked)} disabled={!selectedRole?.controllable} onChange={() => togglePermission(permission.key)} />
                  <span><b>{permission.name}</b><small>{permission.description}</small></span>
                </label>
              })}
            </div>
          ))}
        </div>
      </section>
    </div>

    <section className="panel rbac-principals">
      <div className="panel-heading"><div><h2>User and group access</h2><p>Add named Entra principals and assign application roles.</p></div><button className="rbac-add-button" onClick={() => setShowPrincipalForm((current) => !current)}><Plus size={14} /> Add Entra principal</button></div>
      {showPrincipalForm && <form className="rbac-principal-form" onSubmit={submitPrincipal}>
        <label>Tenant ID<input required minLength={36} maxLength={36} value={principalDraft.tenantId} onChange={(event) => setPrincipalDraft({ ...principalDraft, tenantId: event.target.value })} /></label>
        <label>Object ID<input required minLength={36} maxLength={36} value={principalDraft.principalId} onChange={(event) => setPrincipalDraft({ ...principalDraft, principalId: event.target.value })} /></label>
        <label>Display name<input required maxLength={200} value={principalDraft.displayName} onChange={(event) => setPrincipalDraft({ ...principalDraft, displayName: event.target.value })} /></label>
        <label>Email<input required type="email" maxLength={254} value={principalDraft.email} onChange={(event) => setPrincipalDraft({ ...principalDraft, email: event.target.value })} /></label>
        <div className="rbac-form-actions"><button type="button" onClick={() => setShowPrincipalForm(false)}>Cancel</button><button type="submit" disabled={busy}>Add principal</button></div>
      </form>}
      <div className="rbac-principal-grid">
        {(catalog?.principals ?? []).map((principal) => (
          <button key={principal.id} className={selectedPrincipalId === principal.id ? 'selected' : ''} onClick={() => selectPrincipal(principal)}>
            <span className="rbac-principal-avatar">{principal.displayName.slice(0, 2).toUpperCase()}</span>
            <span><b>{principal.displayName}</b><small>{principal.email}</small><em>{principal.roleIds.length} role{principal.roleIds.length === 1 ? '' : 's'}</em></span>
          </button>
        ))}
      </div>
      {selectedPrincipal && <div className="panel" style={{ marginTop: 14, padding: 16 }}>
        <div className="panel-heading" style={{ marginBottom: 12 }}>
          <div>
            <h3 style={{ margin: 0 }}>{selectedPrincipal.displayName}</h3>
            <p style={{ margin: '2px 0 0', fontSize: 13 }}>{selectedPrincipal.email} · {catalog?.isSuperAdministrator ? 'Super Administrator can assign or revoke any role.' : 'Only roles below your hierarchy level can be changed.'}</p>
          </div>
          <button className="rbac-save-button" type="button" disabled={busy} onClick={savePrincipalRoles}>
            <Check size={14} /> Save roles
          </button>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
          {(catalog?.roles ?? []).map((role) => {
            const checked = selectedPrincipalRoleIds.includes(role.id)
            return (
              <label
                key={role.id}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 8,
                  padding: '8px 12px',
                  borderRadius: 10,
                  border: checked ? '1.5px solid #1d4ed8' : '1px solid #cbd5e1',
                  background: checked ? '#eff6ff' : '#f8fafc',
                  opacity: role.controllable ? 1 : 0.6,
                  cursor: role.controllable ? 'pointer' : 'not-allowed',
                  fontSize: 13,
                  fontWeight: 500,
                }}
              >
                <input
                  type="checkbox"
                  checked={checked}
                  disabled={!role.controllable}
                  onChange={() => togglePrincipalRole(role.id, role.controllable)}
                />
                <span>{role.name} <small style={{ color: '#64748b' }}>(L{role.hierarchyLevel})</small></span>
              </label>
            )
          })}
        </div>
      </div>}
    </section>

    <section className="panel rbac-principals">
      <div className="panel-heading"><div><h2>Mailbox access grants</h2><p>Grant named users scoped access to specific monitored mailboxes.</p></div></div>
      <form className="rbac-assignment-bar" onSubmit={submitMailboxGrant}>
        <select required value={grantDraft.principalRowId} onChange={(event) => setGrantDraft((current) => ({ ...current, principalRowId: event.target.value }))}>
          <option value="">Select principal</option>
          {(catalog?.principals ?? []).map((principal) => <option key={principal.id} value={principal.id}>{principal.displayName} ({principal.email})</option>)}
        </select>
        <select required value={grantDraft.mailboxId} onChange={(event) => setGrantDraft((current) => ({ ...current, mailboxId: event.target.value }))}>
          <option value="">Select mailbox</option>
          {grantState.mailboxes.map((mailbox) => <option key={mailbox.id} value={mailbox.id}>{mailbox.name} ({mailbox.email})</option>)}
        </select>
        <select value={grantDraft.role} onChange={(event) => setGrantDraft((current) => ({ ...current, role: event.target.value }))}>
          <option value="engineer">Engineer</option>
          <option value="supervisor">Supervisor</option>
          <option value="admin">Admin</option>
          <option value="management_tv">Management TV</option>
        </select>
        <button type="submit" disabled={busy || !grantDraft.principalRowId || !grantDraft.mailboxId}><Plus size={14} /> Grant mailbox</button>
      </form>
      <div className="connector-table">
        <div className="connector-table-head"><span>Mailbox</span><span>Principal ID</span><span>Role</span><span>Permissions</span><span>Status</span></div>
        {grantState.grants.map((grant) => (
          <div className="connector-table-row" key={grant.id}>
            <span data-label="Mailbox"><b>{grant.mailboxName}</b><small>{grant.mailboxEmail}</small></span>
            <span data-label="Principal ID"><small>{grant.principalId}</small></span>
            <span data-label="Role">{grant.role}</span>
            <span data-label="Permissions"><small>{[grant.canViewMail && 'View', grant.canAcknowledge && 'Ack', grant.canReopen && 'Reopen', grant.canExport && 'Export', grant.canConfigure && 'Configure'].filter(Boolean).join(', ') || 'None'}</small></span>
            <span data-label="Status"><button type="button" className="export-button" disabled={busy} onClick={() => toggleGrantEnabled(grant)}>{grant.enabled ? 'Enabled' : 'Disabled'}</button></span>
          </div>
        ))}
        {grantState.grants.length === 0 && <div className="connector-empty">No mailbox grants configured yet.</div>}
      </div>
    </section>
  </section>
}
