import { KeyRound, LogOut, SlidersHorizontal, UserRound, Volume2 } from 'lucide-react'
import { useState } from 'react'
import { playNotificationSound } from '../utils/notificationSound.js'

const tabs = [
  ['profile', 'Profile', UserRound],
  ['password', 'Security', KeyRound],
  ['preferences', 'Preferences', SlidersHorizontal],
  ['session', 'Session', LogOut],
]
const microsoftPasswordUrl = 'https://account.activedirectory.windowsazure.com/ChangePassword.aspx'
const readStartPage = () => {
  try { return localStorage.getItem('startPage') || 'dashboard' } catch { return 'dashboard' }
}

// onChangeUsername and onChangePassword need backend endpoints. Forms stay disabled until both are passed in.
export default function AccountSettingsView({ account, directMode, onSignOut, onChangeUsername, onChangePassword, soundEnabled = true, onToggleSound }) {
  const [tab, setTab] = useState('profile')
  const [username, setUsername] = useState('')
  const [passwords, setPasswords] = useState({ current: '', next: '', confirm: '' })
  const [startPage, setStartPage] = useState(readStartPage)
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (event, action, success) => {
    event.preventDefault()
    setBusy(true)
    setMessage('')
    try {
      await action()
      setMessage(success)
    } catch (error) {
      setMessage(error.message || 'The change could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  const changeStartPage = (event) => {
    setStartPage(event.target.value)
    try {
      localStorage.setItem('startPage', event.target.value)
      setMessage('Saved on this browser.')
    } catch {
      setMessage('This browser could not save the preference.')
    }
  }

  const mismatch = passwords.confirm && passwords.next !== passwords.confirm

  return <section className="settings-view">
    <div className="page-intro"><div><span className="eyebrow">MY ACCOUNT</span><h1>Settings</h1><p>Your profile, password and preferences.</p></div></div>
    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 32, alignItems: 'flex-start' }}>
    <nav aria-label="Settings sections" style={{ display: 'grid', gap: 4, width: 180 }}>
      {tabs.map(([id, label, Icon]) => <button key={id} type="button" aria-current={tab === id ? 'page' : undefined} onClick={() => { setTab(id); setMessage('') }}
        style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '9px 12px', border: 0, borderRadius: 6, font: 'inherit', fontSize: 14, textAlign: 'left', cursor: 'pointer', color: 'inherit', background: tab === id ? '#e3eefb' : 'transparent', fontWeight: tab === id ? 600 : 400 }}><Icon size={15} /> {label}</button>)}
    </nav>
    <div style={{ flex: '1 1 320px', maxWidth: 640 }}>
    {message && <div className="settings-saved" role="status">{message}</div>}

    <div className="panel connector-config-card" style={{ padding: 20 }}>
      {tab === 'profile' && <form onSubmit={(event) => submit(event, () => onChangeUsername(username.trim()), 'Username updated.')}>
        <h2>Profile</h2>
        <p>Name: <b>{account.name || '—'}</b></p>
        <p>Username: <b>{account.username}</b></p>
        {directMode ? <>
          <div className="connector-form-grid"><label>New username<input required minLength={3} maxLength={128} value={username} onChange={(event) => setUsername(event.target.value)} /></label></div>
          {!onChangeUsername && <p>Changing the username is not connected to the server yet.</p>}
          <div className="connector-form-actions"><button type="submit" disabled={busy || !onChangeUsername}>Change username</button></div>
        </> : <p>Your username is managed by Microsoft Entra ID.</p>}
      </form>}

      {tab === 'password' && (directMode ? <form onSubmit={(event) => submit(event, async () => { await onChangePassword(passwords.current, passwords.next); setPasswords({ current: '', next: '', confirm: '' }) }, 'Password updated.')}>
        <h2>Change password</h2>
        <div className="connector-form-grid">
          {[['current', 'Current password'], ['next', 'New password (8 or more characters)'], ['confirm', 'Confirm new password']].map(([key, label]) => <label key={key}>{label}<input required type="password" minLength={key === 'current' ? undefined : 8} autoComplete={key === 'current' ? 'current-password' : 'new-password'} value={passwords[key]} onChange={(event) => setPasswords({ ...passwords, [key]: event.target.value })} /></label>)}
        </div>
        {mismatch && <p role="alert" style={{ color: '#c53030' }}>The new passwords do not match.</p>}
        {!onChangePassword && <p>Changing the password is not connected to the server yet.</p>}
        <div className="connector-form-actions"><button type="submit" disabled={busy || !onChangePassword || mismatch}>Update password</button></div>
      </form> : <><h2>Password</h2><p>Your password is managed by Microsoft. <a href={microsoftPasswordUrl} target="_blank" rel="noreferrer">Change it on Microsoft’s page</a>.</p></>)}

      {tab === 'preferences' && <>
        <h2>Preferences</h2>
        <div className="connector-form-grid">
          <label>Page to open after sign-in<select value={startPage} onChange={changeStartPage}><option value="dashboard">Dashboard</option><option value="mailboxes">Mailbox View</option></select></label>
        </div>
        <div style={{ marginTop: 18, paddingTop: 16, borderTop: '1px solid #e2e8f0', display: 'flex', flexWrap: 'wrap', gap: 12, alignItems: 'center', justifyContent: 'space-between' }}>
          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, cursor: 'pointer', fontSize: 14 }}>
            <input
              type="checkbox"
              checked={soundEnabled}
              onChange={(event) => onToggleSound?.(event.target.checked)}
            />
            <span>Play professional chime on new email or alert notifications</span>
          </label>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="export-button" onClick={() => playNotificationSound('email', { force: true })}>
              <Volume2 size={14} /> Test Email Chime
            </button>
            <button type="button" className="export-button" onClick={() => playNotificationSound('alert', { force: true })}>
              <Volume2 size={14} /> Test Alert Chime
            </button>
          </div>
        </div>
      </>}

      {tab === 'session' && <>
        <h2>Session</h2>
        <p>Sign out when you finish, especially on a shared computer.</p>
        <div className="connector-form-actions"><button type="button" onClick={onSignOut}>Sign out</button></div>
      </>}
    </div>
    </div>
    </div>
  </section>
}