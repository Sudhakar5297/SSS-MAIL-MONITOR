import { Check, Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import {
  createRbacPrincipal,
  deleteRbacPrincipal,
  getRbacCatalog,
  replaceRbacRoles,
  restoreRbacPrincipal,
  updateRbacPrincipal,
} from '../api/mailMonitor.js'

const emptyPrincipal = { tenantId: '', principalId: '', displayName: '', email: '' }
const fields = [
  ['tenantId', 'Tenant ID', { minLength: 36, maxLength: 36 }],
  ['principalId', 'Object ID', { minLength: 36, maxLength: 36 }],
  ['displayName', 'Display name', { maxLength: 200 }],
  ['email', 'Email', { type: 'email', maxLength: 254 }],
]

export default function PrincipalAccessPanel({ refreshKey }) {
  const [catalog, setCatalog] = useState(null)
  const [draft, setDraft] = useState(emptyPrincipal)
  const [showForm, setShowForm] = useState(false)
  const [showDeleted, setShowDeleted] = useState(false)
  const [selectedId, setSelectedId] = useState('')
  const [roleIds, setRoleIds] = useState([])
  const [editing, setEditing] = useState(false)
  const [editDraft, setEditDraft] = useState({ displayName: '', email: '', enabled: true })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(() => getRbacCatalog({ includeDeleted: showDeleted })
    .then(setCatalog)
    .catch((requestError) => setError(requestError.message || 'Unable to load user access.')), [showDeleted])

  useEffect(() => { load() }, [load, refreshKey])

  const run = async (action, success) => {
    setBusy(true)
    setError('')
    setNotice('')
    try {
      await action()
      await load()
      setNotice(success)
    } catch (requestError) {
      setError(requestError.message || 'The change could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  const submit = (event) => {
    event.preventDefault()
    run(async () => {
      await createRbacPrincipal(draft)
      setDraft(emptyPrincipal)
      setShowForm(false)
    }, 'Principal added.')
  }

  const selected = catalog?.principals.find((principal) => principal.id === selectedId)

  const toggleRole = (id) => {
    setNotice('')
    setRoleIds((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]))
  }

  const startEdit = (principal) => {
    setEditing(true)
    setEditDraft({
      displayName: principal.displayName,
      email: principal.email,
      enabled: principal.enabled ?? true,
    })
  }

  const saveEdit = () => {
    if (!selected) return
    run(async () => {
      await updateRbacPrincipal(selected.id, editDraft)
      setEditing(false)
    }, `Updated ${editDraft.displayName}.`)
  }

  const handleDelete = (principal, permanent = false) => {
    const promptText = permanent
      ? `PERMANENTLY delete principal "${principal.displayName}"? This cannot be undone.`
      : `Soft delete principal "${principal.displayName}"?`
    if (!window.confirm(promptText)) return
    run(async () => {
      await deleteRbacPrincipal(principal.id, { permanent })
      if (permanent || !showDeleted) setSelectedId('')
    }, permanent ? 'Principal permanently deleted.' : 'Principal soft-deleted.')
  }

  return <section className="panel rbac-principals">
    <div className="panel-heading">
      <div><h2>User and group access</h2><p>Add named Entra principals and assign application roles.</p></div>
      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
        {catalog?.isAdminOrSuper && (
          <button type="button" className={`rbac-pill-btn ${showDeleted ? 'active' : ''}`} onClick={() => setShowDeleted((current) => !current)}>
            {showDeleted ? 'Hide deleted' : 'Show deleted'}
          </button>
        )}
        <button type="button" className="rbac-add-button" onClick={() => setShowForm((current) => !current)}><Plus size={14} /> Add Entra principal</button>
      </div>
    </div>
    {error && <div className="api-error rbac-error" role="alert"><b>User access unavailable</b><span>{error}</span><button type="button" onClick={() => { setError(''); load() }}>Retry</button></div>}
    {notice && <div className="settings-saved" role="status">{notice}</div>}
    {showForm && <form className="rbac-principal-form" onSubmit={submit}>
      {fields.map(([key, label, props]) => <label key={key}>{label}<input required {...props} value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} /></label>)}
      <div className="rbac-form-actions"><button type="button" onClick={() => setShowForm(false)}>Cancel</button><button type="submit" disabled={busy}>Add principal</button></div>
    </form>}
    <div className="rbac-principal-grid">
      {(catalog?.principals ?? []).map((principal) => (
        <button
          type="button"
          key={principal.id}
          className={`${selectedId === principal.id ? 'selected' : ''} ${principal.deletedAt ? 'is-deleted' : ''}`}
          onClick={() => { setSelectedId(principal.id); setRoleIds(principal.roleIds ?? []); setEditing(false); setNotice('') }}
        >
          <span className="rbac-principal-avatar">{principal.displayName.slice(0, 2).toUpperCase()}</span>
          <span><b>{principal.displayName}</b><small>{principal.email}</small><em>{principal.deletedAt ? 'Deleted' : `${principal.roleIds.length} role${principal.roleIds.length === 1 ? '' : 's'}`}</em></span>
        </button>
      ))}
    </div>
    {selected && <div style={{ padding: 16 }}>
      <div className="panel-heading">
        <div>
          <h3>{selected.displayName}</h3>
          <p>{catalog.isSuperAdministrator ? 'Super Administrator can assign or revoke any role.' : 'Only roles below your hierarchy level can be changed.'}</p>
        </div>
        <div className="row-action-btns">
          {!selected.deletedAt ? (
            <>
              <button type="button" className="connector-btn" disabled={busy} onClick={() => startEdit(selected)}><Pencil size={13} /> Edit</button>
              <button type="button" className="connector-btn danger" disabled={busy} onClick={() => handleDelete(selected, false)}><Trash2 size={13} /> Soft delete</button>
              <button type="button" className="rbac-save-button" disabled={busy} onClick={() => run(() => replaceRbacRoles(selected.id, roleIds), `Updated roles for ${selected.displayName}.`)}><Check size={14} /> Save roles</button>
            </>
          ) : (
            <>
              <button type="button" className="connector-btn" disabled={busy} onClick={() => run(() => restoreRbacPrincipal(selected.id), `Restored ${selected.displayName}.`)}><RotateCcw size={13} /> Restore</button>
              {catalog?.isAdminOrSuper && (
                <button type="button" className="connector-btn danger" disabled={busy} onClick={() => handleDelete(selected, true)}><Trash2 size={13} /> Permanent delete</button>
              )}
            </>
          )}
        </div>
      </div>

      {editing && (
        <div className="inline-edit-row" style={{ marginBottom: 14 }}>
          <input value={editDraft.displayName} maxLength={200} onChange={(event) => setEditDraft((current) => ({ ...current, displayName: event.target.value }))} placeholder="Display name" />
          <input type="email" value={editDraft.email} maxLength={254} onChange={(event) => setEditDraft((current) => ({ ...current, email: event.target.value }))} placeholder="Email" />
          <label className="inline-check"><input type="checkbox" checked={editDraft.enabled} onChange={(event) => setEditDraft((current) => ({ ...current, enabled: event.target.checked }))} /> Enabled</label>
          <div className="row-action-btns">
            <button type="button" className="connector-btn confirm" disabled={busy || !editDraft.displayName.trim()} onClick={saveEdit}><Check size={13} /> Save details</button>
            <button type="button" className="connector-btn" disabled={busy} onClick={() => setEditing(false)}><X size={13} /> Cancel</button>
          </div>
        </div>
      )}

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        {catalog.roles.map((role) => <label key={role.id} style={{ display: 'inline-flex', gap: 8, padding: '8px 12px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 13, opacity: role.controllable ? 1 : 0.6 }}>
          <input type="checkbox" checked={roleIds.includes(role.id)} disabled={!role.controllable || Boolean(selected.deletedAt)} onChange={() => toggleRole(role.id)} />
          {role.name} (L{role.hierarchyLevel})
        </label>)}
      </div>
    </div>}
  </section>
}
