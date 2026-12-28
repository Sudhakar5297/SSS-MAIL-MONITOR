import { Check, KeyRound, Plus, ShieldCheck, Users } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { createRbacRole, getRbacCatalog, updateRbacRolePermissions } from '../api/mailMonitor.js'

const emptyRole = { name: '', description: '', permissionKeys: [] }

export default function AccessManagementView() {
  const [catalog, setCatalog] = useState(null)
  const [selectedRoleId, setSelectedRoleId] = useState('')
  const [roleDraft, setRoleDraft] = useState(emptyRole)
  const [showRoleForm, setShowRoleForm] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(() => getRbacCatalog()
    .then((response) => {
      setCatalog(response)
      setError('')
      setSelectedRoleId((current) => response.roles.some((role) => role.id === current) ? current : response.roles[0]?.id ?? '')
    })
    .catch((requestError) => setError(requestError.message || 'Unable to load access configuration.')), [])

  useEffect(() => { load() }, [load])

  const featureGroups = useMemo(() => {
    const groups = {}
    for (const permission of catalog?.permissions ?? []) {
      (groups[permission.feature] ??= []).push(permission)
    }
    return groups
  }, [catalog])

  const selectedRole = catalog?.roles.find((role) => role.id === selectedRoleId)
  const toggle = (keys, key) => keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key]

  const togglePermission = (key) => {
    if (!selectedRole?.controllable) return
    const permissionKeys = toggle(selectedRole.permissionKeys, key)
    setCatalog((current) => ({ ...current, roles: current.roles.map((role) => role.id === selectedRole.id ? { ...role, permissionKeys } : role) }))
  }

  const run = async (action) => {
    setBusy(true)
    setError('')
    try {
      await action()
      await load()
    } catch (requestError) {
      setError(requestError.message || 'The change could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  const submitRole = (event) => {
    event.preventDefault()
    run(async () => {
      await createRbacRole(roleDraft)
      setRoleDraft(emptyRole)
      setShowRoleForm(false)
    })
  }

  if (!catalog && !error) {
    return <div className="rbac-loading"><span className="loading-spinner" /> Loading access configuration…</div>
  }

  return <section className="rbac-view">
    {error && <div className="api-error rbac-error" role="alert"><b>Access configuration unavailable</b><span>{error}</span><button type="button" onClick={load}>Retry</button></div>}

    <div className="rbac-summary-grid">
      <article className="panel rbac-summary"><Users size={20} /><div><span>Named principals</span><b>{catalog?.principals.length ?? 0}</b></div></article>
      <article className="panel rbac-summary"><ShieldCheck size={20} /><div><span>Roles</span><b>{catalog?.roles.length ?? 0}</b></div></article>
      <article className="panel rbac-summary"><KeyRound size={20} /><div><span>Feature permissions</span><b>{catalog?.permissions.length ?? 0}</b></div></article>
    </div>

    <div className="rbac-workspace">
      <section className="panel rbac-role-list">
        <div className="panel-heading"><div><h2>Roles</h2><p>Super Administrator controls every role. Administrator controls roles below it.</p></div>{catalog?.canCreateRoles && <button type="button" className="rbac-add-button" onClick={() => setShowRoleForm((current) => !current)}><Plus size={14} /> Create role</button>}</div>
        {showRoleForm && <form className="rbac-form" onSubmit={submitRole}>
          <label>Role name<input required maxLength={160} value={roleDraft.name} onChange={(event) => setRoleDraft({ ...roleDraft, name: event.target.value })} /></label>
          <label>Description<input maxLength={1000} value={roleDraft.description} onChange={(event) => setRoleDraft({ ...roleDraft, description: event.target.value })} /></label>
          <div className="rbac-role-permissions">
            <b>Permissions</b>
            {Object.entries(featureGroups).map(([feature, permissions]) => <div key={feature}>
              <span>{feature}</span>
              {permissions.map((permission) => <label key={permission.key}>
                <input type="checkbox" checked={roleDraft.permissionKeys.includes(permission.key)} onChange={() => setRoleDraft((current) => ({ ...current, permissionKeys: toggle(current.permissionKeys, permission.key) }))} />
                {permission.name}
              </label>)}
            </div>)}
          </div>
          <div className="rbac-form-actions"><button type="button" onClick={() => setShowRoleForm(false)}>Cancel</button><button type="submit" disabled={busy}>Create role</button></div>
        </form>}
        <div className="rbac-role-items">
          {(catalog?.roles ?? []).map((role) => <button type="button" key={role.id} className={selectedRoleId === role.id ? 'selected' : ''} onClick={() => setSelectedRoleId(role.id)}>
            <span><b>{role.name}</b><small>{role.isSystem ? 'System role' : 'Custom role'} · Level {role.hierarchyLevel}</small></span>
            <span>{role.permissionKeys.length}</span>
          </button>)}
        </div>
      </section>

      <section className="panel rbac-matrix">
        <div className="panel-heading"><div><h2>{selectedRole?.name ?? 'Role permissions'}</h2><p>{selectedRole?.description || 'Select a role to review permissions.'}</p></div>{selectedRole?.controllable && <button type="button" className="rbac-save-button" disabled={busy} onClick={() => run(() => updateRbacRolePermissions(selectedRole.id, selectedRole.permissionKeys))}><Check size={14} /> Save permissions</button>}</div>
        {selectedRole?.isSystem && <div className="rbac-system-note"><ShieldCheck size={15} /> {selectedRole.controllable ? 'Permission changes apply to every principal assigned to this role.' : 'This role is above your current hierarchy level and cannot be controlled.'}</div>}
        <div className="rbac-feature-list">
          {Object.entries(featureGroups).map(([feature, permissions]) => <div className="rbac-feature" key={feature}>
            <h3>{feature}</h3>
            {permissions.map((permission) => {
              const checked = Boolean(selectedRole?.permissionKeys.includes(permission.key))
              return <label key={permission.key} className={checked ? 'checked' : ''}>
                <input type="checkbox" checked={checked} disabled={!selectedRole?.controllable} onChange={() => togglePermission(permission.key)} />
                <span><b>{permission.name}</b><small>{permission.description}</small></span>
              </label>
            })}
          </div>)}
        </div>
      </section>
    </div>
  </section>
}