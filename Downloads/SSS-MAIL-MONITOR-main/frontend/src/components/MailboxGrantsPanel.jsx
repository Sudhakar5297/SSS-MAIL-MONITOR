import { Plus } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { createMailboxGrant, getMailboxGrants, getRbacCatalog, updateMailboxGrant } from '../api/mailMonitor.js'

const emptyGrant = { principalRowId: '', mailboxId: '', role: 'engineer' }

export default function MailboxGrantsPanel({ refreshKey }) {
  const [principals, setPrincipals] = useState([])
  const [state, setState] = useState({ grants: [], mailboxes: [] })
  const [draft, setDraft] = useState(emptyGrant)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(() => Promise.all([getRbacCatalog(), getMailboxGrants()])
    .then(([catalog, grants]) => {
      setPrincipals(catalog.principals)
      setState(grants)
    })
    .catch((requestError) => setError(requestError.message || 'Unable to load mailbox grants.')), [])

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

  const change = (key) => (event) => setDraft((current) => ({ ...current, [key]: event.target.value }))

  return <section className="panel rbac-principals">
    <div className="panel-heading"><div><h2>Mailbox access grants</h2><p>Grant named users scoped access to specific monitored mailboxes.</p></div></div>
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
      <div className="connector-table-head"><span>Mailbox</span><span>Principal ID</span><span>Role</span><span>Permissions</span><span>Status</span></div>
      {state.grants.map((grant) => (
        <div className="connector-table-row" key={grant.id}>
          <span data-label="Mailbox"><b>{grant.mailboxName}</b><small>{grant.mailboxEmail}</small></span>
          <span data-label="Principal ID"><small>{grant.principalId}</small></span>
          <span data-label="Role">{grant.role}</span>
          <span data-label="Permissions"><small>{[grant.canViewMail && 'View', grant.canAcknowledge && 'Ack', grant.canReopen && 'Reopen', grant.canExport && 'Export', grant.canConfigure && 'Configure'].filter(Boolean).join(', ') || 'None'}</small></span>
          <span data-label="Status"><button type="button" className="export-button" disabled={busy} onClick={() => run(() => updateMailboxGrant(grant.id, { enabled: !grant.enabled }))}>{grant.enabled ? 'Enabled' : 'Disabled'}</button></span>
        </div>
      ))}
      {!state.grants.length && <div className="connector-empty">No mailbox grants configured yet.</div>}
    </div>
  </section>
}