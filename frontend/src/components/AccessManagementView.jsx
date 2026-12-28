import { Check, KeyRound, Plus, RotateCcw, Search, ShieldCheck, Trash2, Users } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  createRbacRole,
  deleteRbacRole,
  getRbacCatalog,
  restoreRbacRole,
  updateRbacRole,
} from '../api/mailMonitor.js'

const emptyRole = { name: '', description: '', permissionKeys: [] }

export default function AccessManagementView() {
  const [catalog, setCatalog] = useState(null)
  const [selectedRoleId, setSelectedRoleId] = useState('')
  const [roleDraft, setRoleDraft] = useState(emptyRole)
  const [editInfo, setEditInfo] = useState({ name: '', description: '' })
  const [showRoleForm, setShowRoleForm] = useState(false)
  const [showDeleted, setShowDeleted] = useState(false)
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedOnly, setSelectedOnly] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(() => getRbacCatalog({ includeDeleted: showDeleted })
    .then((response) => {
      setCatalog(response)
      setError('')
      const nextId = response.roles.some((role) => role.id === selectedRoleId)
        ? selectedRoleId
        : response.roles[0]?.id ?? ''
      setSelectedRoleId(nextId)
      const nextRole = response.roles.find((role) => role.id === nextId)
      if (nextRole) {
        setEditInfo({
          name: nextRole.name ?? '',
          description: nextRole.description ?? '',
        })
      }
    })
    .catch((requestError) => setError(requestError.message || 'Unable to load access configuration.')), [showDeleted, selectedRoleId])

  useEffect(() => { load() }, [load])

  const selectedRole = useMemo(
    () => catalog?.roles.find((role) => role.id === selectedRoleId) ?? null,
    [catalog, selectedRoleId],
  )

  const allPermissions = useMemo(() => catalog?.permissions ?? [], [catalog?.permissions])

  const filteredPermissions = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    const assignedSet = new Set(selectedRole?.permissionKeys ?? [])
    return allPermissions.filter((permission) => {
      if (selectedOnly && !assignedSet.has(permission.key)) return false
      if (!query) return true
      return (
        permission.name.toLowerCase().includes(query) ||
        permission.key.toLowerCase().includes(query) ||
        permission.feature.toLowerCase().includes(query) ||
        permission.description.toLowerCase().includes(query)
      )
    })
  }, [allPermissions, searchQuery, selectedOnly, selectedRole?.permissionKeys])

  const filteredGroups = useMemo(() => {
    const groups = {}
    for (const permission of filteredPermissions) {
      (groups[permission.feature] ??= []).push(permission)
    }
    return groups
  }, [filteredPermissions])

  const allFeatureGroups = useMemo(() => {
    const groups = {}
    for (const permission of allPermissions) {
      (groups[permission.feature] ??= []).push(permission)
    }
    return groups
  }, [allPermissions])

  const toggle = (keys, key) => (keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key])

  const updateSelectedRoleKeys = (nextKeys) => {
    if (!selectedRole?.controllable || selectedRole?.deletedAt) return
    setNotice('')
    setCatalog((current) => ({
      ...current,
      roles: current.roles.map((role) =>
        role.id === selectedRole.id ? { ...role, permissionKeys: nextKeys } : role,
      ),
    }))
  }

  const togglePermission = (key) => {
    if (!selectedRole) return
    updateSelectedRoleKeys(toggle(selectedRole.permissionKeys, key))
  }

  const selectVisible = () => {
    if (!selectedRole) return
    const next = new Set(selectedRole.permissionKeys)
    for (const permission of filteredPermissions) next.add(permission.key)
    updateSelectedRoleKeys([...next])
  }

  const clearVisible = () => {
    if (!selectedRole) return
    const visibleSet = new Set(filteredPermissions.map((permission) => permission.key))
    updateSelectedRoleKeys(selectedRole.permissionKeys.filter((key) => !visibleSet.has(key)))
  }

  const selectAll = () => {
    updateSelectedRoleKeys(allPermissions.map((permission) => permission.key))
  }

  const clearAll = () => {
    updateSelectedRoleKeys([])
  }

  const run = async (action, successMessage = '') => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
      await load()
      if (successMessage) setNotice(successMessage)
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
    }, 'Role created.')
  }

  const saveRole = () => {
    if (!selectedRole) return
    run(
      () => updateRbacRole(selectedRole.id, {
        name: editInfo.name,
        description: editInfo.description,
        permissionKeys: selectedRole.permissionKeys,
      }),
      `Saved role "${editInfo.name}" (${selectedRole.permissionKeys.length} permissions).`,
    )
  }

  const softDeleteRole = (role) => {
    if (!window.confirm(`Soft delete role "${role.name}"?`)) return
    run(() => deleteRbacRole(role.id), `Role "${role.name}" soft-deleted.`)
  }

  const permanentDeleteRole = (role) => {
    if (!window.confirm(`PERMANENTLY delete role "${role.name}"? This cannot be undone.`)) return
    run(() => deleteRbacRole(role.id, { permanent: true }), `Role "${role.name}" permanently deleted.`)
  }

  const restoreRole = (role) => {
    run(() => restoreRbacRole(role.id), `Role "${role.name}" restored.`)
  }

  if (!catalog && !error) {
    return <div className="rbac-loading"><span className="loading-spinner" /> Loading access configuration…</div>
  }

  const canEditSelected = Boolean(selectedRole?.controllable && !selectedRole?.deletedAt)

  return <section className="rbac-view">
    {error && <div className="api-error rbac-error" role="alert"><b>Access configuration unavailable</b><span>{error}</span><button type="button" onClick={load}>Retry</button></div>}
    {notice && <div className="settings-saved" role="status">{notice}</div>}

    <div className="rbac-summary-grid">
      <article className="panel rbac-summary"><Users size={20} /><div><span>Named principals</span><b>{catalog?.principals.length ?? 0}</b></div></article>
      <article className="panel rbac-summary"><ShieldCheck size={20} /><div><span>Roles</span><b>{catalog?.roles.length ?? 0}</b></div></article>
      <article className="panel rbac-summary"><KeyRound size={20} /><div><span>Feature permissions</span><b>{allPermissions.length}</b></div></article>
    </div>

    <div className="rbac-workspace">
      <section className="panel rbac-role-list">
        <div className="panel-heading">
          <div>
            <h2>Roles</h2>
            <p>Customizable role permissions across every system feature.</p>
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {catalog?.isAdminOrSuper && (
              <button
                type="button"
                className={`rbac-pill-btn ${showDeleted ? 'active' : ''}`}
                onClick={() => setShowDeleted((current) => !current)}
              >
                {showDeleted ? 'Hide deleted' : 'Show deleted'}
              </button>
            )}
            {catalog?.canCreateRoles && (
              <button type="button" className="rbac-add-button" onClick={() => setShowRoleForm((current) => !current)}>
                <Plus size={14} /> Create role
              </button>
            )}
          </div>
        </div>

        {showRoleForm && <form className="rbac-form" onSubmit={submitRole}>
          <label>Role name<input required maxLength={160} value={roleDraft.name} onChange={(event) => setRoleDraft({ ...roleDraft, name: event.target.value })} /></label>
          <label>Description<input maxLength={1000} value={roleDraft.description} onChange={(event) => setRoleDraft({ ...roleDraft, description: event.target.value })} /></label>
          <div className="rbac-role-permissions">
            <b>Permissions</b>
            {Object.entries(allFeatureGroups).map(([feature, permissions]) => <div key={feature}>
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
          {(catalog?.roles ?? []).map((role) => (
            <div key={role.id} className={`rbac-role-item-wrap ${selectedRoleId === role.id ? 'selected' : ''} ${role.deletedAt ? 'is-deleted' : ''}`}>
              <button type="button" className="rbac-role-select-btn" onClick={() => { setSelectedRoleId(role.id); setEditInfo({ name: role.name ?? '', description: role.description ?? '' }); setNotice('') }}>
                <span>
                  <b>{role.name}</b>
                  <small>{role.isSystem ? 'System role' : 'Custom role'} · Level {role.hierarchyLevel}{role.deletedAt ? ' · Deleted' : ''}</small>
                </span>
                <span className="rbac-role-count">{role.permissionKeys.length}</span>
              </button>
              {!role.isSystem && role.controllable && (
                <div className="rbac-role-row-actions">
                  {role.deletedAt ? (
                    <>
                      <button type="button" title="Restore role" disabled={busy} onClick={() => restoreRole(role)}><RotateCcw size={13} /></button>
                      {catalog?.isAdminOrSuper && (
                        <button type="button" className="danger" title="Permanently delete role" disabled={busy} onClick={() => permanentDeleteRole(role)}><Trash2 size={13} /></button>
                      )}
                    </>
                  ) : (
                    <button type="button" className="danger" title="Soft delete role" disabled={busy} onClick={() => softDeleteRole(role)}><Trash2 size={13} /></button>
                  )}
                </div>
              )}
            </div>
          ))}
        </div>
      </section>

      <div className="rbac-editor-column">
        <section className="panel rbac-info-card">
          <div className="panel-heading">
            <div>
              <h2>Role Information</h2>
              <p>Update the role name and description.</p>
            </div>
            {canEditSelected && (
              <button type="button" className="rbac-save-button" disabled={busy || !editInfo.name.trim()} onClick={saveRole}>
                <Check size={14} /> Save changes
              </button>
            )}
          </div>
          {selectedRole?.isSystem && (
            <div className="rbac-system-note">
              <ShieldCheck size={15} />
              {selectedRole.controllable
                ? 'Permission changes apply to every principal assigned to this role.'
                : 'This role is above your current hierarchy level and cannot be controlled.'}
            </div>
          )}
          <div className="rbac-info-grid">
            <label>
              Role Name
              <input
                maxLength={160}
                disabled={!canEditSelected}
                value={editInfo.name}
                onChange={(event) => setEditInfo((current) => ({ ...current, name: event.target.value }))}
              />
            </label>
            <label>
              Description
              <textarea
                rows={2}
                maxLength={1000}
                disabled={!canEditSelected}
                value={editInfo.description}
                onChange={(event) => setEditInfo((current) => ({ ...current, description: event.target.value }))}
              />
            </label>
          </div>
        </section>

        <section className="panel rbac-matrix-card">
          <div className="panel-heading">
            <div>
              <h2>Assigned Permissions</h2>
              <p>Search, add or remove permissions assigned to this role.</p>
            </div>
            <span className="rbac-selected-badge">
              {selectedRole?.permissionKeys.length ?? 0} selected <small>of {allPermissions.length}</small>
            </span>
          </div>

          <div className="rbac-toolbar">
            <div className="rbac-search-box">
              <Search size={15} />
              <input
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search permissions, e.g. mailboxes, users, roles..."
              />
            </div>
            <div className="rbac-bulk-actions">
              <button type="button" className={`rbac-pill-btn ${selectedOnly ? 'active' : ''}`} onClick={() => setSelectedOnly((current) => !current)}>
                Selected Only
              </button>
              <button type="button" className="rbac-pill-btn" disabled={!canEditSelected} onClick={selectVisible}>
                Select Visible
              </button>
              <button type="button" className="rbac-pill-btn" disabled={!canEditSelected} onClick={clearVisible}>
                Clear Visible
              </button>
              <button type="button" className="rbac-pill-btn" disabled={!canEditSelected} onClick={selectAll}>
                Select All
              </button>
              <button type="button" className="rbac-pill-btn danger-outline" disabled={!canEditSelected} onClick={clearAll}>
                Clear All
              </button>
            </div>
          </div>

          <div className="rbac-showing-count">
            Showing <b>{filteredPermissions.length}</b> permissions
          </div>

          <div className="rbac-scroll-area">
            {Object.entries(filteredGroups).map(([feature, permissions]) => (
              <div className="rbac-category-section" key={feature}>
                <div className="rbac-category-header">
                  <span>{feature.toUpperCase()}</span>
                  <small>{permissions.length}</small>
                </div>
                <div className="rbac-perm-grid">
                  {permissions.map((permission) => {
                    const checked = Boolean(selectedRole?.permissionKeys.includes(permission.key))
                    return (
                      <label key={permission.key} className={`rbac-perm-card ${checked ? 'checked' : ''} ${!canEditSelected ? 'readonly' : ''}`}>
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={!canEditSelected}
                          onChange={() => togglePermission(permission.key)}
                        />
                        <span className="rbac-perm-body">
                          <b>{permission.name}</b>
                          <code>{permission.key}</code>
                          <small>{permission.description}</small>
                        </span>
                      </label>
                    )
                  })}
                </div>
              </div>
            ))}
            {filteredPermissions.length === 0 && (
              <div className="rbac-empty-search">No permissions match your current search or filter.</div>
            )}
          </div>
        </section>
      </div>
    </div>
  </section>
}
