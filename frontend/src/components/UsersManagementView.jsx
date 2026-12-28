import { KeyRound, Plus, ShieldCheck, UserPlus, Users } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import {
  createLocalUser,
  getLocalUsers,
  getRbacCatalog,
} from '../api/mailMonitor.js'
import PrincipalAccessPanel from './PrincipalAccessPanel.jsx'

const emptyUser = {
  username: '',
  password: '',
  displayName: '',
  roleId: '',
}

export default function UsersManagementView() {
  const [catalog, setCatalog] = useState(null)
  const [users, setUsers] = useState([])
  const [draft, setDraft] = useState(emptyUser)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  const load = async () => {
    setBusy(true)
    setError('')
    try {
      const [rbac, localUsers] = await Promise.all([
        getRbacCatalog(),
        getLocalUsers(),
      ])
      setCatalog(rbac)
      setUsers(localUsers.users)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to load users.')
    } finally {
      setBusy(false)
    }
  }

  useEffect(() => {
    let active = true
    Promise.all([getRbacCatalog(), getLocalUsers()])
      .then(([rbac, localUsers]) => {
        if (!active) return
        setCatalog(rbac)
        setUsers(localUsers.users)
      })
      .catch((requestError) => {
        if (active) setError(requestError instanceof Error ? requestError.message : 'Unable to load users.')
      })
      .finally(() => {
        if (active) setBusy(false)
      })
    return () => { active = false }
  }, [])

  const roleLookup = useMemo(() => Object.fromEntries(
    (catalog?.roles ?? []).map((role) => [role.id, role.name]),
  ), [catalog])

  const changeDraft = (key, value) => {
    setDraft((current) => ({ ...current, [key]: value }))
    setSaved(false)
  }

  const submit = async (event) => {
    event.preventDefault()
    setBusy(true)
    setError('')
    setSaved(false)
    try {
      await createLocalUser(draft)
      setDraft(emptyUser)
      setSaved(true)
      await load()
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to create user.')
    } finally {
      setBusy(false)
    }
  }

  if (!catalog && busy) {
    return <div className="settings-loading"><span className="loading-spinner" /> Loading users…</div>
  }

  return <section className="users-view">
    {error && <div className="api-error rbac-error" role="alert"><b>User management unavailable</b><span>{error}</span><button onClick={load}>Retry</button></div>}
    {saved && <div className="settings-saved" role="status">User created. The username can now sign in.</div>}
    <div className="users-summary-grid">
      <article className="panel users-summary"><Users size={20} /><div><span>Direct users</span><b>{users.length}</b></div></article>
      <article className="panel users-summary"><ShieldCheck size={20} /><div><span>Available roles</span><b>{catalog?.roles.length ?? 0}</b></div></article>
      <article className="panel users-summary"><KeyRound size={20} /><div><span>Password storage</span><b>PBKDF2</b></div></article>
    </div>
    <div className="users-workspace">
      <section className="panel users-create-panel">
        <div className="panel-heading"><div><h2><UserPlus size={18} /> Create direct user</h2><p>Create a username, password, and assigned application role.</p></div></div>
        <form className="users-create-form" onSubmit={submit}>
          <label>Display name<input required maxLength={200} value={draft.displayName} onChange={(event) => changeDraft('displayName', event.target.value)} placeholder="Operator name" /></label>
          <label>Username<input required minLength={3} maxLength={128} value={draft.username} onChange={(event) => changeDraft('username', event.target.value)} placeholder="operator.name" /></label>
          <label>Password<input required type="password" minLength={8} maxLength={1024} value={draft.password} onChange={(event) => changeDraft('password', event.target.value)} placeholder="At least 8 characters" /></label>
          <label>Application role<select required value={draft.roleId} onChange={(event) => changeDraft('roleId', event.target.value)}><option value="">Select role</option>{(catalog?.roles ?? []).filter((role) => role.controllable).map((role) => <option key={role.id} value={role.id}>{role.name}</option>)}</select></label>
          <div className="users-form-note"><ShieldCheck size={15} /><span>The password is salted and hashed. The plain password is never stored or shown.</span></div>
          <div className="users-form-actions"><button type="button" onClick={() => setDraft(emptyUser)}>Clear</button><button type="submit" disabled={busy || !draft.username || !draft.displayName || draft.password.length < 8 || !draft.roleId}><Plus size={14} /> Create user</button></div>
        </form>
      </section>
      <section className="panel users-list-panel">
        <div className="panel-heading"><div><h2>Direct users</h2><p>Users created here can sign in with their username and password.</p></div></div>
        <div className="users-list">
          {users.map((user) => (
            <article className="users-list-row" key={user.id}>
              <span className="users-avatar">{user.displayName.slice(0, 2).toUpperCase()}</span>
              <span className="users-list-name"><b>{user.displayName}</b><small>{user.username}</small></span>
              <span className="users-role-list">{user.roleIds.map((roleId) => roleLookup[roleId]).filter(Boolean).join(', ') || 'No role assigned'}</span>
              <span className="users-enabled">{user.enabled ? 'Enabled' : 'Disabled'}</span>
            </article>
          ))}
          {users.length === 0 && <div className="users-empty"><Users size={18} /> No direct users have been created.</div>}
        </div>
      </section>
    </div>
    <PrincipalAccessPanel refreshKey={users.length} />
  </section>
}
