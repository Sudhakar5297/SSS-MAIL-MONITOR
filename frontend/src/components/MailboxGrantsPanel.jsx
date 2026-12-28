import { Check, Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import {
  createMailboxGrant,
  deleteMailboxGrant,
  getMailboxGrants,
  getRbacCatalog,
  restoreMailboxGrant,
  updateMailboxGrant,
} from '../api/mailMonitor.js'

const emptyGrant = { principalRowId: '', mailboxId: '', role: 'engineer' }

export default function MailboxGrantsPanel({ refreshKey }) {
  const [principals, setPrincipals] = useState([])
  const [state, setState] = useState({ grants: [], mailboxes: [], isAdminOrSuper: false })
  const [showDeleted, setShowDeleted] = useState(false)
  const [draft, setDraft] = useState(emptyGrant)
  const [editingId, setEditingId] = useState('')
  const [editDraft, setEditDraft] = useState(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(() => Promise.all([getRbacCatalog(), getMailboxGrants({ includeDeleted: showDeleted })])
    .then(([catalog, grants]) => {
      setPrincipals(catalog.principals)
      setState(grants)
    })
    .catch((requestError) => setError(requestError.message || 'Unable to load mailbox grants.')), [showDeleted])

  useEffect(() => { load() }, [load, refreshKey])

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

  const submit = (event) => {
    event.preventDefault()
    const principal = principals.find((item) => item.id === draft.principalRowId)
    if (!principal || !draft.mailboxId) return
    const { role, mailboxId } = draft
    const senior = role === 'supervisor' || role === 'admin'
    run(async () => {
      await createMailboxGrant({
        tenantId: principal.tenantId,
        principalType: 'user',
        principalId: principal.principalId,
        mailboxId,
        role,
        canViewMail: true,
        canAcknowledge: role !== 'management_tv',
        canReopen: senior,
        canExport: senior,
        canConfigure: role === 'admin',
      })
      setDraft(emptyGrant)
    })
  }

  const startEdit = (grant) => {
    setEditingId(grant.id)
    setEditDraft({
      role: grant.role,
      canViewMail: grant.canViewMail,
      canAcknowledge: grant.canAcknowledge,
      canReopen: grant.canReopen,
      canExport: grant.canExport,
      canConfigure: grant.canConfigure,
      enabled: grant.enabled,
    })
  }

  const saveEdit = (grantId) => {
    run(async () => {
      await updateMailboxGrant(grantId, editDraft)
      setEditingId('')
      setEditDraft(null)
    })
  }

  const handleDelete = (grant, permanent = false) => {
    const promptText = permanent
      ? `PERMANENTLY delete this mailbox grant for ${grant.mailboxName}? This cannot be undone.`
      : `Soft delete this mailbox grant for ${grant.mailboxName}?`
    if (!window.confirm(promptText)) return
    run(() => deleteMailboxGrant(grant.id, { permanent }))
  }

  const change = (key) => (event) => setDraft((current) => ({ ...current, [key]: event.target.value }))

  return <section className="panel rbac-principals">
    <div className="panel-heading">
      <div><h2>Mailbox access grants</h2><p>Grant named users scoped access to specific monitored mailboxes.</p></div>
      {state.isAdminOrSuper && (
        <button type="button" className={`rbac-pill-btn ${showDeleted ? 'active' : ''}`} onClick={() => setShowDeleted((current) => !current)}>
          {showDeleted ? 'Hide deleted' : 'Show deleted'}
        </button>
      )}
    </div>
    {error && <div className="api-error rbac-error" role="alert"><b>Mailbox grants unavailable</b><span>{error}</span><button type="button" onClick={() => { setError(''); load() }}>Retry</button></div>}
    <form className="rbac-assignment-bar" onSubmit={submit}>
      <select required value={draft.principalRowId} onChange={change('principalRowId')}>
        <option value="">Select principal</option>
        {principals.map((principal) => <option key={principal.id} value={principal.id}>{principal.displayName} ({principal.email})</option>)}
      </select>
      <select required value={draft.mailboxId} onChange={change('mailboxId')}>
        <option value="">Select mailbox</option>
        {state.mailboxes.map((mailbox) => <option key={mailbox.id} value={mailbox.id}>{mailbox.name} ({mailbox.email})</option>)}
      </select>
      <select value={draft.role} onChange={change('role')}>
        <option value="engineer">Engineer</option>
        <option value="supervisor">Supervisor</option>
        <option value="admin">Admin</option>
        <option value="management_tv">Management TV</option>
      </select>
      <button type="submit" disabled={busy || !draft.principalRowId || !draft.mailboxId}><Plus size={14} /> Grant mailbox</button>
    </form>
    <div className="connector-table">
      <div className="connector-table-head"><span>Mailbox</span><span>Principal ID</span><span>Role</span><span>Permissions</span><span>Status &amp; Actions</span></div>
      {state.grants.map((grant) => (
        <div className={`connector-table-row ${grant.deletedAt ? 'is-deleted' : ''}`} key={grant.id}>
          {editingId === grant.id && editDraft ? (
            <div className="inline-edit-row" style={{ gridColumn: '1 / -1' }}>
              <span><b>{grant.mailboxName}</b></span>
              <select value={editDraft.role} onChange={(event) => setEditDraft((current) => ({ ...current, role: event.target.value }))}>
                <option value="engineer">Engineer</option>
                <option value="supervisor">Supervisor</option>
                <option value="admin">Admin</option>
                <option value="management_tv">Management TV</option>
              </select>
              <label className="inline-check"><input type="checkbox" checked={editDraft.canViewMail} onChange={(event) => setEditDraft((current) => ({ ...current, canViewMail: event.target.checked }))} /> View</label>
              <label className="inline-check"><input type="checkbox" checked={editDraft.canAcknowledge} onChange={(event) => setEditDraft((current) => ({ ...current, canAcknowledge: event.target.checked }))} /> Ack</label>
              <label className="inline-check"><input type="checkbox" checked={editDraft.canReopen} onChange={(event) => setEditDraft((current) => ({ ...current, canReopen: event.target.checked }))} /> Reopen</label>
              <label className="inline-check"><input type="checkbox" checked={editDraft.canExport} onChange={(event) => setEditDraft((current) => ({ ...current, canExport: event.target.checked }))} /> Export</label>
              <label className="inline-check"><input type="checkbox" checked={editDraft.canConfigure} onChange={(event) => setEditDraft((current) => ({ ...current, canConfigure: event.target.checked }))} /> Configure</label>
              <div className="row-action-btns">
                <button type="button" className="connector-btn confirm" disabled={busy} onClick={() => saveEdit(grant.id)}><Check size={13} /> Save</button>
                <button type="button" className="connector-btn" disabled={busy} onClick={() => { setEditingId(''); setEditDraft(null) }}><X size={13} /> Cancel</button>
              </div>
            </div>
          ) : (
            <>
              <span data-label="Mailbox"><b>{grant.mailboxName}</b><small>{grant.mailboxEmail}</small></span>
              <span data-label="Principal ID"><small>{grant.principalId}</small></span>
              <span data-label="Role">{grant.role}</span>
              <span data-label="Permissions"><small>{[grant.canViewMail && 'View', grant.canAcknowledge && 'Ack', grant.canReopen && 'Reopen', grant.canExport && 'Export', grant.canConfigure && 'Configure'].filter(Boolean).join(', ') || 'None'}</small></span>
              <span data-label="Status & Actions" className="row-action-btns">
                {grant.deletedAt ? (
                  <>
                    <button type="button" className="connector-btn" disabled={busy} onClick={() => run(() => restoreMailboxGrant(grant.id))}><RotateCcw size={13} /> Restore</button>
                    {state.isAdminOrSuper && (
                      <button type="button" className="connector-btn danger" disabled={busy} onClick={() => handleDelete(grant, true)}><Trash2 size={13} /> Permanent delete</button>
                    )}
                  </>
                ) : (
                  <>
                    <button type="button" className="export-button" disabled={busy} onClick={() => run(() => updateMailboxGrant(grant.id, { enabled: !grant.enabled }))}>{grant.enabled ? 'Enabled' : 'Disabled'}</button>
                    <button type="button" className="connector-btn" disabled={busy} onClick={() => startEdit(grant)}><Pencil size={13} /> Edit</button>
                    <button type="button" className="connector-btn danger" disabled={busy} onClick={() => handleDelete(grant, false)}><Trash2 size={13} /> Delete</button>
                  </>
                )}
              </span>
            </>
          )}
        </div>
      ))}
      {!state.grants.length && <div className="connector-empty">No mailbox grants configured yet.</div>}
    </div>
  </section>
}
