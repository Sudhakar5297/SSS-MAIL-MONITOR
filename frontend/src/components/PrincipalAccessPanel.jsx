import { Check, Plus } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { createRbacPrincipal, getRbacCatalog, replaceRbacRoles } from '../api/mailMonitor.js'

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
  const [selectedId, setSelectedId] = useState('')
  const [roleIds, setRoleIds] = useState([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  const load = useCallback(() => getRbacCatalog()
    .then(setCatalog)
    .catch((requestError) => setError(requestError.message || 'Unable to load user access.')), [])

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
    setRoleIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id])
  }

  return <section className="panel rbac-principals">
    <div className="panel-heading"><div><h2>User and group access</h2><p>Add named Entra principals and assign application roles.</p></div><button type="button" className="rbac-add-button" onClick={() => setShowForm((current) => !current)}><Plus size={14} /> Add Entra principal</button></div>
    {error && <div className="api-error rbac-error" role="alert"><b>User access unavailable</b><span>{error}</span><button type="button" onClick={() => { setError(''); load() }}>Retry</button></div>}
    {notice && <div className="settings-saved" role="status">{notice}</div>}
    {showForm && <form className="rbac-principal-form" onSubmit={submit}>
      {fields.map(([key, label, props]) => <label key={key}>{label}<input required {...props} value={draft[key]} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} /></label>)}
      <div className="rbac-form-actions"><button type="button" onClick={() => setShowForm(false)}>Cancel</button><button type="submit" disabled={busy}>Add principal</button></div>
    </form>}
    <div className="rbac-principal-grid">
      {(catalog?.principals ?? []).map((principal) => (
        <button type="button" key={principal.id} className={selectedId === principal.id ? 'selected' : ''} onClick={() => { setSelectedId(principal.id); setRoleIds(principal.roleIds ?? []); setNotice('') }}>
          <span className="rbac-principal-avatar">{principal.displayName.slice(0, 2).toUpperCase()}</span>
          <span><b>{principal.displayName}</b><small>{principal.email}</small><em>{principal.roleIds.length} role{principal.roleIds.length === 1 ? '' : 's'}</em></span>
        </button>
      ))}
    </div>
    {selected && <div style={{ padding: 16 }}>
      <div className="panel-heading">
        <div><h3>{selected.displayName}</h3><p>{catalog.isSuperAdministrator ? 'Super Administrator can assign or revoke any role.' : 'Only roles below your hierarchy level can be changed.'}</p></div>
        <button type="button" className="rbac-save-button" disabled={busy} onClick={() => run(() => replaceRbacRoles(selected.id, roleIds), `Updated roles for ${selected.displayName}.`)}><Check size={14} /> Save roles</button>
      </div>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        {catalog.roles.map((role) => <label key={role.id} style={{ display: 'inline-flex', gap: 8, padding: '8px 12px', border: '1px solid #cbd5e1', borderRadius: 8, fontSize: 13, opacity: role.controllable ? 1 : 0.6 }}>
          <input type="checkbox" checked={roleIds.includes(role.id)} disabled={!role.controllable} onChange={() => toggleRole(role.id)} />
          {role.name} (L{role.hierarchyLevel})
        </label>)}
      </div>
    </div>}
  </section>
}