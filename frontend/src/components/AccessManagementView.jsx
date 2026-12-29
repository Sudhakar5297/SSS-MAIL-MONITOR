import {
  ArrowLeft,
  Check,
  KeyRound,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  createRbacRole,
  deleteRbacRole,
  getRbacCatalog,
  restoreRbacRole,
  updateRbacRole,
} from '../api/mailMonitor.js'

const emptyRole = { name: '', description: '', permissionKeys: [] }

function PermissionMatrixPicker({
  allPermissions,
  selectedKeys,
  onChangeKeys,
  disabled = false,
}) {
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedOnly, setSelectedOnly] = useState(false)

  const filteredPermissions = useMemo(() => {
    const query = searchQuery.trim().toLowerCase()
    const assignedSet = new Set(selectedKeys)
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
  }, [allPermissions, searchQuery, selectedOnly, selectedKeys])

  const filteredGroups = useMemo(() => {
    const groups = {}
    for (const permission of filteredPermissions) {
      (groups[permission.feature] ??= []).push(permission)
    }
    return groups
  }, [filteredPermissions])

  const toggle = (key) => {
    if (disabled) return
    onChangeKeys(
      selectedKeys.includes(key)
        ? selectedKeys.filter((item) => item !== key)
        : [...selectedKeys, key],
    )
  }

  const selectVisible = () => {
    if (disabled) return
    const next = new Set(selectedKeys)
    for (const permission of filteredPermissions) next.add(permission.key)
    onChangeKeys([...next])
  }

  const clearVisible = () => {
    if (disabled) return
    const visibleSet = new Set(filteredPermissions.map((permission) => permission.key))
    onChangeKeys(selectedKeys.filter((key) => !visibleSet.has(key)))
  }

  const selectAll = () => {
    if (disabled) return
    onChangeKeys(allPermissions.map((permission) => permission.key))
  }

  const clearAll = () => {
    if (disabled) return
    onChangeKeys([])
  }

  return (
    <section className="panel rbac-matrix-card">
      <div className="panel-heading">
        <div>
          <h2>Assigned Permissions</h2>
          <p>Search, add or remove permissions assigned to this role.</p>
        </div>
        <span className="rbac-selected-badge">
          {selectedKeys.length} selected <small>of {allPermissions.length}</small>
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
          <button type="button" className="rbac-pill-btn" disabled={disabled} onClick={selectVisible}>
            Select Visible
          </button>
          <button type="button" className="rbac-pill-btn" disabled={disabled} onClick={clearVisible}>
            Clear Visible
          </button>
          <button type="button" className="rbac-pill-btn" disabled={disabled} onClick={selectAll}>
            Select All
          </button>
          <button type="button" className="rbac-pill-btn danger-outline" disabled={disabled} onClick={clearAll}>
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
                const checked = selectedKeys.includes(permission.key)
                return (
                  <label key={permission.key} className={`rbac-perm-card ${checked ? 'checked' : ''} ${disabled ? 'readonly' : ''}`}>
                    <input
                      type="checkbox"
                      checked={checked}
                      disabled={disabled}
                      onChange={() => toggle(permission.key)}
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
  )
}

export default function AccessManagementView() {
  const [catalog, setCatalog] = useState(null)
  const [viewMode, setViewMode] = useState('list')
  const [selectedRoleId, setSelectedRoleId] = useState('')
  const [roleDraft, setRoleDraft] = useState(emptyRole)
  const [editInfo, setEditInfo] = useState({ name: '', description: '', permissionKeys: [] })
  const [showDeleted, setShowDeleted] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(() => getRbacCatalog({ includeDeleted: showDeleted })
    .then((response) => {
      setCatalog(response)
      setError('')
    })
    .catch((requestError) => setError(requestError.message || 'Unable to load roles.')), [showDeleted])

  useEffect(() => { load() }, [load])

  const selectedRole = useMemo(
    () => catalog?.roles.find((role) => role.id === selectedRoleId) ?? null,
    [catalog, selectedRoleId],
  )

  const allPermissions = useMemo(() => catalog?.permissions ?? [], [catalog?.permissions])

  const openRoleEditor = (role) => {
    setSelectedRoleId(role.id)
    setEditInfo({
      name: role.name ?? '',
      description: role.description ?? '',
      permissionKeys: role.permissionKeys ?? [],
    })
    setNotice('')
    setError('')
    setViewMode('edit')
  }

  const openCreateRole = () => {
    setRoleDraft(emptyRole)
    setNotice('')
    setError('')
    setViewMode('create')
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

  const submitNewRole = (event) => {
    event.preventDefault()
    run(async () => {
      await createRbacRole(roleDraft)
      setRoleDraft(emptyRole)
      setViewMode('list')
    }, `Role "${roleDraft.name}" created.`)
  }

  const saveEditedRole = () => {
    if (!selectedRole) return
    run(
      async () => {
        await updateRbacRole(selectedRole.id, {
          name: editInfo.name,
          description: editInfo.description,
          permissionKeys: editInfo.permissionKeys,
        })
        setViewMode('list')
      },
      `Saved role "${editInfo.name}" (${editInfo.permissionKeys.length} permissions).`,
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
    return <div className="rbac-loading"><span className="loading-spinner" /> Loading roles…</div>
  }

  const canEditSelected = Boolean(selectedRole?.controllable && !selectedRole?.deletedAt)

  return (
    <section className="rbac-view">
      {error && <div className="api-error rbac-error" role="alert"><b>Roles unavailable</b><span>{error}</span><button type="button" onClick={load}>Retry</button></div>}
      {notice && <div className="settings-saved" role="status">{notice}</div>}

      <div className="rbac-summary-grid">
        <article className="panel rbac-summary"><Users size={20} /><div><span>Named principals</span><b>{catalog?.principals.length ?? 0}</b></div></article>
        <article className="panel rbac-summary"><ShieldCheck size={20} /><div><span>Roles</span><b>{catalog?.roles.length ?? 0}</b></div></article>
        <article className="panel rbac-summary"><KeyRound size={20} /><div><span>Feature permissions</span><b>{allPermissions.length}</b></div></article>
      </div>

      {viewMode === 'list' && (
        <section className="panel connector-configured-list">
          <div className="panel-heading">
            <div>
              <h2>Roles</h2>
              <p>Manage application roles and click Permissions to customize access for each role.</p>
            </div>
            <div className="row-action-btns">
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
                <button type="button" className="rbac-add-button" onClick={openCreateRole}>
                  <Plus size={14} /> Create role
                </button>
              )}
            </div>
          </div>

          <div className="table-scroll">
            <table className="attention-table" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th>Role</th>
                  <th>Type</th>
                  <th>Level</th>
                  <th>Permissions</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {(catalog?.roles ?? []).map((role) => (
                  <tr key={role.id} className={role.deletedAt ? 'is-deleted' : ''}>
                    <td>
                      <div style={{ fontWeight: 700, color: '#0f172a' }}>{role.name}</div>
                      <small style={{ color: '#64748b' }}>{role.description || '—'}</small>
                    </td>
                    <td>{role.isSystem ? 'System role' : 'Custom role'}</td>
                    <td>Level {role.hierarchyLevel}</td>
                    <td>
                      <span className="rbac-selected-badge">{role.permissionKeys.length} permissions</span>
                    </td>
                    <td>
                      <div className="row-action-btns">
                        {role.deletedAt ? (
                          <>
                            <button type="button" className="connector-btn" disabled={busy} onClick={() => restoreRole(role)}>
                              <RotateCcw size={13} /> Restore
                            </button>
                            {catalog?.isAdminOrSuper && (
                              <button type="button" className="connector-btn danger" disabled={busy} onClick={() => permanentDeleteRole(role)}>
                                <Trash2 size={13} /> Permanent delete
                              </button>
                            )}
                          </>
                        ) : (
                          <>
                            <button type="button" className="connector-btn" onClick={() => openRoleEditor(role)}>
                              <KeyRound size={13} /> Permissions
                            </button>
                            {role.controllable && (
                              <button type="button" className="connector-btn" onClick={() => openRoleEditor(role)}>
                                <Pencil size={13} /> Edit
                              </button>
                            )}
                            {role.controllable && role.key !== 'super_administrator' && (
                              <button type="button" className="connector-btn danger" disabled={busy} onClick={() => softDeleteRole(role)}>
                                <Trash2 size={13} /> Delete
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {viewMode === 'edit' && selectedRole && (
        <div className="rbac-editor-column">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <button type="button" className="connector-btn" onClick={() => setViewMode('list')}>
              <ArrowLeft size={14} /> Back to Roles
            </button>
            {canEditSelected && (
              <button type="button" className="rbac-save-button" disabled={busy || !editInfo.name.trim()} onClick={saveEditedRole}>
                <Check size={14} /> Save changes
              </button>
            )}
          </div>

          <section className="panel rbac-info-card">
            <div className="panel-heading">
              <div>
                <h2>Role Information</h2>
                <p>Update the role name and description.</p>
              </div>
            </div>
            {selectedRole.isSystem && (
              <div className="rbac-system-note">
                <ShieldCheck size={15} />
                {selectedRole.controllable
                  ? 'Permission changes apply to every user assigned to this role.'
                  : 'This role is above your current hierarchy level and cannot be edited.'}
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

          <PermissionMatrixPicker
            allPermissions={allPermissions}
            selectedKeys={editInfo.permissionKeys}
            onChangeKeys={(keys) => setEditInfo((current) => ({ ...current, permissionKeys: keys }))}
            disabled={!canEditSelected}
          />
        </div>
      )}

      {viewMode === 'create' && (
        <form className="rbac-editor-column" onSubmit={submitNewRole}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
            <button type="button" className="connector-btn" onClick={() => setViewMode('list')}>
              <ArrowLeft size={14} /> Back to Roles
            </button>
            <button type="submit" className="rbac-save-button" disabled={busy || !roleDraft.name.trim()}>
              <Plus size={14} /> Create role
            </button>
          </div>

          <section className="panel rbac-info-card">
            <div className="panel-heading">
              <div>
                <h2>Create New Role</h2>
                <p>Define the role name, description, and initial permissions.</p>
              </div>
            </div>
            <div className="rbac-info-grid">
              <label>
                Role Name
                <input
                  required
                  maxLength={160}
                  placeholder="e.g. Shift Lead"
                  value={roleDraft.name}
                  onChange={(event) => setRoleDraft((current) => ({ ...current, name: event.target.value }))}
                />
              </label>
              <label>
                Description
                <textarea
                  rows={2}
                  maxLength={1000}
                  placeholder="Describe what this role can access and manage"
                  value={roleDraft.description}
                  onChange={(event) => setRoleDraft((current) => ({ ...current, description: event.target.value }))}
                />
              </label>
            </div>
          </section>

          <PermissionMatrixPicker
            allPermissions={allPermissions}
            selectedKeys={roleDraft.permissionKeys}
            onChangeKeys={(keys) => setRoleDraft((current) => ({ ...current, permissionKeys: keys }))}
          />
        </form>
      )}
    </section>
  )
}
