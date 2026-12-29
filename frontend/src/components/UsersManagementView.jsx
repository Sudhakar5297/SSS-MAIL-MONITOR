import { Check, KeyRound, Pencil, Plus, RotateCcw, ShieldCheck, Trash2, UserPlus, Users, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  createLocalUser,
  deleteLocalUser,
  getLocalUsers,
  getRbacCatalog,
  restoreLocalUser,
  updateLocalUser,
} from '../api/mailMonitor.js'

const emptyUser = {
  username: '',
  password: '',
  displayName: '',
  roleId: '',
}

export default function UsersManagementView({ mode = 'create' }) {
  const [catalog, setCatalog] = useState(null)
  const [users, setUsers] = useState([])
  const [isAdminOrSuper, setIsAdminOrSuper] = useState(false)
  const [showDeleted, setShowDeleted] = useState(false)
  const [draft, setDraft] = useState(emptyUser)
  const [editingId, setEditingId] = useState('')
  const [editDraft, setEditDraft] = useState({ displayName: '', password: '', enabled: true, roleId: '' })
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(async (includeDeleted = showDeleted) => {
    setBusy(true)
    setError('')
    try {
      const [rbac, localUsers] = await Promise.all([
        getRbacCatalog(),
        getLocalUsers({ includeDeleted }),
      ])
      setCatalog(rbac)
      setUsers(localUsers.users)
      setIsAdminOrSuper(Boolean(localUsers.isAdminOrSuper))
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to load users.')
    } finally {
      setBusy(false)
    }
  }, [showDeleted])

  useEffect(() => {
    let active = true
    Promise.all([getRbacCatalog(), getLocalUsers({ includeDeleted: showDeleted })])
      .then(([rbac, localUsers]) => {
        if (!active) return
        setCatalog(rbac)
        setUsers(localUsers.users)
        setIsAdminOrSuper(Boolean(localUsers.isAdminOrSuper))
      })
      .catch((requestError) => {
        if (active) setError(requestError instanceof Error ? requestError.message : 'Unable to load users.')
      })
      .finally(() => {
        if (active) setBusy(false)
      })
    return () => { active = false }
  }, [showDeleted])

  const roleById = useMemo(() => Object.fromEntries(
    (catalog?.roles ?? []).map((role) => [role.id, role]),
  ), [catalog])

  const changeDraft = (key, value) => {
    setDraft((current) => ({ ...current, [key]: value }))
    setNotice('')
  }

  const submit = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await createLocalUser(draft)
      setDraft(emptyUser)
      setNotice('User created. The username can now sign in.')
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to create user.')
    } finally {
      setBusy(false)
    }
  }

  const startEdit = (user) => {
    setEditingId(user.id)
    setEditDraft({
      displayName: user.displayName,
      password: '',
      enabled: user.enabled,
      roleId: user.roleIds[0] ?? '',
    })
    setNotice('')
  }

  const saveEdit = async (userId) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      const payload = {
        displayName: editDraft.displayName.trim(),
        enabled: editDraft.enabled,
        ...(editDraft.password ? { password: editDraft.password } : {}),
        ...(editDraft.roleId ? { roleId: editDraft.roleId } : {}),
      }
      await updateLocalUser(userId, payload)
      setEditingId('')
      setNotice('User updated.')
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to update user.')
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (user, permanent = false) => {
    const promptText = permanent
      ? `PERMANENTLY delete user "${user.displayName}" (${user.username})? This cannot be undone.`
      : `Soft delete user "${user.displayName}" (${user.username})? They will no longer be able to sign in.`
    if (!window.confirm(promptText)) return
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await deleteLocalUser(user.id, { permanent })
      setNotice(permanent ? 'User permanently deleted.' : 'User soft-deleted.')
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to delete user.')
    } finally {
      setBusy(false)
    }
  }

  const handleRestore = async (user) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await restoreLocalUser(user.id)
      setNotice(`User "${user.displayName}" restored.`)
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to restore user.')
    } finally {
      setBusy(false)
    }
  }

  if (!catalog && busy) {
    return <div className="settings-loading"><span className="loading-spinner" /> Loading users…</div>
  }

  return (
    <section className="users-view">
      {error && <div className="api-error rbac-error" role="alert"><b>User management unavailable</b><span>{error}</span><button onClick={() => load()}>Retry</button></div>}
      {notice && <div className="settings-saved" role="status">{notice}</div>}

      <div className="users-summary-grid">
        <article className="panel users-summary"><Users size={20} /><div><span>Users</span><b>{users.filter((user) => !user.deletedAt).length}</b></div></article>
        <article className="panel users-summary"><ShieldCheck size={20} /><div><span>Available roles</span><b>{catalog?.roles.length ?? 0}</b></div></article>
        <article className="panel users-summary"><KeyRound size={20} /><div><span>Password storage</span><b>PBKDF2</b></div></article>
      </div>

      {mode === 'create' ? (
        <section className="panel users-create-panel" style={{ maxWidth: 680 }}>
          <div className="panel-heading"><div><h2><UserPlus size={18} /> Create user</h2><p>Create a username, password, and assigned application role.</p></div></div>
          <form className="users-create-form" onSubmit={submit}>
            <label>Display name<input required maxLength={200} value={draft.displayName} onChange={(event) => changeDraft('displayName', event.target.value)} placeholder="Operator name" /></label>
            <label>Username<input required minLength={3} maxLength={128} value={draft.username} onChange={(event) => changeDraft('username', event.target.value)} placeholder="operator.name" /></label>
            <label>Password<input required type="password" minLength={8} maxLength={1024} value={draft.password} onChange={(event) => changeDraft('password', event.target.value)} placeholder="At least 8 characters" /></label>
            <label>Application role<select required value={draft.roleId} onChange={(event) => changeDraft('roleId', event.target.value)}><option value="">Select role</option>{(catalog?.roles ?? []).filter((role) => role.controllable).map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select></label>
            <div className="users-form-note"><ShieldCheck size={15} /><span>The password is salted and hashed. The plain password is never stored or shown.</span></div>
            <div className="users-form-actions"><button type="button" onClick={() => setDraft(emptyUser)}>Clear</button><button type="submit" disabled={busy || !draft.username || !draft.displayName || draft.password.length < 8 || !draft.roleId}><Plus size={14} /> Create user</button></div>
          </form>
        </section>
      ) : (
        <section className="panel connector-configured-list">
          <div className="panel-heading">
            <div><h2>Users</h2><p>All users with their assigned role and allotted mailboxes.</p></div>
            {isAdminOrSuper && (
              <button type="button" className={`rbac-pill-btn ${showDeleted ? 'active' : ''}`} onClick={() => setShowDeleted((current) => !current)}>
                {showDeleted ? 'Hide deleted' : 'Show deleted'}
              </button>
            )}
          </div>
          <div className="table-scroll">
            <table className="attention-table" style={{ width: '100%' }}>
              <thead>
                <tr>
                  <th>User</th>
                  <th>Role</th>
                  <th>Allotted Mailboxes</th>
                  <th>Status</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((user) => {
                  const userRoles = user.roleIds.map((id) => roleById[id]).filter(Boolean)
                  const isAdminRole = userRoles.some((r) => r.key === 'super_administrator' || r.key === 'administrator')
                  const allotted = user.allottedMailboxes ?? []

                  if (editingId === user.id) {
                    return (
                      <tr key={user.id}>
                        <td colSpan={5}>
                          <div className="inline-edit-row">
                            <input value={editDraft.displayName} maxLength={200} onChange={(event) => setEditDraft((current) => ({ ...current, displayName: event.target.value }))} placeholder="Display name" />
                            <input type="password" value={editDraft.password} minLength={8} onChange={(event) => setEditDraft((current) => ({ ...current, password: event.target.value }))} placeholder="New password (optional)" />
                            <select value={editDraft.roleId} onChange={(event) => setEditDraft((current) => ({ ...current, roleId: event.target.value }))}>
                              <option value="">Keep role</option>
                              {(catalog?.roles ?? []).filter((role) => role.controllable).map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}
                            </select>
                            <label className="inline-check"><input type="checkbox" checked={editDraft.enabled} onChange={(event) => setEditDraft((current) => ({ ...current, enabled: event.target.checked }))} /> Enabled</label>
                            <div className="row-action-btns">
                              <button type="button" className="connector-btn confirm" disabled={busy || !editDraft.displayName.trim()} onClick={() => saveEdit(user.id)}><Check size={13} /> Save</button>
                              <button type="button" className="connector-btn" disabled={busy} onClick={() => setEditingId('')}><X size={13} /> Cancel</button>
                            </div>
                          </div>
                        </td>
                      </tr>
                    )
                  }

                  return (
                    <tr key={user.id} className={user.deletedAt ? 'is-deleted' : ''}>
                      <td>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <span className="users-avatar">{user.displayName.slice(0, 2).toUpperCase()}</span>
                          <div>
                            <div style={{ fontWeight: 700, color: '#0f172a' }}>{user.displayName}</div>
                            <small style={{ color: '#64748b' }}>{user.username}</small>
                          </div>
                        </div>
                      </td>
                      <td>{userRoles.map((r) => r.name).join(', ') || 'No role assigned'}</td>
                      <td>
                        {isAdminRole ? (
                          <span className="mv-badge connected">All mailboxes (Admin default)</span>
                        ) : allotted.length > 0 ? (
                          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                            {allotted.map((mb) => (
                              <span key={mb.id} className="mv-badge neutral" title={`${mb.email} (${mb.role})`}>
                                {mb.name} <small style={{ opacity: 0.75 }}>({mb.role})</small>
                              </span>
                            ))}
                          </div>
                        ) : (
                          <span style={{ color: '#94a3b8' }}>No mailboxes allotted</span>
                        )}
                      </td>
                      <td>
                        <span className={`mv-badge ${user.deletedAt ? 'overdue' : user.enabled ? 'connected' : 'neutral'}`}>
                          {user.deletedAt ? 'Deleted' : user.enabled ? 'Enabled' : 'Disabled'}
                        </span>
                      </td>
                      <td>
                        <div className="row-action-btns">
                          {user.deletedAt ? (
                            <>
                              <button type="button" className="connector-btn" disabled={busy} onClick={() => handleRestore(user)}><RotateCcw size={13} /> Restore</button>
                              {isAdminOrSuper && (
                                <button type="button" className="connector-btn danger" disabled={busy} onClick={() => handleDelete(user, true)}><Trash2 size={13} /> Permanent delete</button>
                              )}
                            </>
                          ) : (
                            <>
                              <button type="button" className="connector-btn" disabled={busy} onClick={() => startEdit(user)}><Pencil size={13} /> Edit</button>
                              <button type="button" className="connector-btn danger" disabled={busy} onClick={() => handleDelete(user, false)}><Trash2 size={13} /> Delete</button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
                {users.length === 0 && (
                  <tr><td colSpan={5} style={{ textAlign: 'center', color: '#64748b', padding: 24 }}>No users found.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </section>
  )
}
