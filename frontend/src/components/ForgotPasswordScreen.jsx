import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  MailCheck,
  ShieldCheck,
  UserRound,
} from 'lucide-react'
import { useState } from 'react'

export default function ForgotPasswordScreen({ directMode = false, localMode = false, tenantId = '', onBack }) {
  const defaultTab = directMode || localMode ? 'username' : 'email'
  const [mode, setMode] = useState(defaultTab)
  const [email, setEmail] = useState('')
  const [username, setUsername] = useState('')
  const [submitted, setSubmitted] = useState(false)

  const continueToMicrosoft = (event) => {
    event.preventDefault()
    const tenant = tenantId.trim()
    const loginHint = email.trim()
    window.location.assign(
      tenant
        ? `https://passwordreset.microsoftonline.com/?whr=${encodeURIComponent(tenant)}&login_hint=${encodeURIComponent(loginHint)}`
        : `https://passwordreset.microsoftonline.com/?login_hint=${encodeURIComponent(loginHint)}`,
    )
  }

  const submitUsernameRecovery = (event) => {
    event.preventDefault()
    if (!username.trim()) return
    setSubmitted(true)
  }

  return (
    <main className="signin-screen">
      <section className="signin-layout forgot-layout">
        <div className="signin-visual">
          <div className="signin-brand">
            <span className="signin-brand-mark"><ShieldCheck size={26} /></span>
            <span>SYSNET ONE</span>
          </div>
          <div className="signin-visual-copy">
            <span className="signin-kicker">ACCOUNT RECOVERY</span>
            <h1>Regain secure access.</h1>
            <p>Recover access using your organization email (Microsoft Entra ID) or request an administrator reset for a direct username account.</p>
          </div>
          <div className="signin-features">
            <span><CheckCircle2 size={16} /> Microsoft Entra self-service recovery</span>
            <span><CheckCircle2 size={16} /> Admin-verified direct account resets</span>
            <span><CheckCircle2 size={16} /> Audit-safe role &amp; mailbox protection</span>
          </div>
          <div className="signin-visual-footer">
            <span><ShieldCheck size={14} /> Authorized account recovery</span>
            <small>Mail Monitoring Centre</small>
          </div>
        </div>

        <div className="signin-auth-panel">
          <div className="signin-auth-content">
            <button className="signin-back-button" type="button" onClick={onBack}>
              <ArrowLeft size={16} /> Back to sign in
            </button>

            <div className="signin-auth-heading forgot-heading">
              <span className="signin-mobile-brand"><ShieldCheck size={22} /></span>
              <span className="signin-mode">Password recovery</span>
              <h2>Reset your password</h2>
              <p>Choose whether you sign in with a work email (Microsoft Entra ID) or a direct username.</p>
            </div>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 18 }}>
              <button
                type="button"
                onClick={() => { setMode('email'); setSubmitted(false) }}
                style={{
                  padding: '9px 12px',
                  borderRadius: 10,
                  border: mode === 'email' ? '1.5px solid #1d4ed8' : '1px solid #cbd5e1',
                  background: mode === 'email' ? '#eff6ff' : '#ffffff',
                  color: mode === 'email' ? '#1d4ed8' : '#334155',
                  fontWeight: 600,
                  fontSize: 13,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                }}
              >
                <MailCheck size={15} /> Work email
              </button>
              <button
                type="button"
                onClick={() => { setMode('username'); setSubmitted(false) }}
                style={{
                  padding: '9px 12px',
                  borderRadius: 10,
                  border: mode === 'username' ? '1.5px solid #1d4ed8' : '1px solid #cbd5e1',
                  background: mode === 'username' ? '#eff6ff' : '#ffffff',
                  color: mode === 'username' ? '#1d4ed8' : '#334155',
                  fontWeight: 600,
                  fontSize: 13,
                  cursor: 'pointer',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                }}
              >
                <UserRound size={15} /> Username
              </button>
            </div>

            {mode === 'email' ? (
              <>
                <form className="signin-form" onSubmit={continueToMicrosoft}>
                  <label htmlFor="forgot-email">
                    Organization email
                    <span className="signin-field">
                      <MailCheck size={17} />
                      <input
                        id="forgot-email"
                        type="email"
                        autoComplete="email"
                        placeholder="name@company.com"
                        autoFocus
                        required
                        value={email}
                        onChange={(event) => setEmail(event.target.value)}
                      />
                    </span>
                  </label>
                  <button className="signin-button" type="submit" disabled={!email.trim()}>
                    Continue to Microsoft recovery <ArrowRight size={17} />
                  </button>
                </form>
                <div className="signin-security-note">
                  <ShieldCheck size={15} />
                  <span>You will continue on Microsoft’s secure account recovery portal for Entra ID accounts.</span>
                </div>
              </>
            ) : submitted ? (
              <>
                <div className="forgot-admin-note">
                  <KeyRound size={19} />
                  <div>
                    <b>Administrator reset required for <code>{username.trim()}</code></b>
                    <span>For security, direct account passwords cannot be reset from a public browser screen. Contact your Super Administrator to update your password or switch your account to Microsoft Entra ID SSO.</span>
                  </div>
                </div>
                <button className="signin-button" type="button" onClick={onBack}>
                  Return to sign in <ArrowRight size={17} />
                </button>
              </>
            ) : (
              <>
                <form className="signin-form" onSubmit={submitUsernameRecovery}>
                  <label htmlFor="forgot-username">
                    Direct username
                    <span className="signin-field">
                      <UserRound size={17} />
                      <input
                        id="forgot-username"
                        autoComplete="username"
                        placeholder="operator.name"
                        autoFocus
                        required
                        value={username}
                        onChange={(event) => setUsername(event.target.value)}
                      />
                    </span>
                  </label>
                  <button className="signin-button" type="submit" disabled={!username.trim()}>
                    View reset instructions <ArrowRight size={17} />
                  </button>
                </form>
                <div className="signin-security-note">
                  <ShieldCheck size={15} />
                  <span>Direct usernames are managed by your system administrator to protect mailbox and audit permissions.</span>
                </div>
              </>
            )}
          </div>
          <footer className="signin-auth-footer">
            <span>SYSNET ONE · Mail Monitoring Centre</span>
            <span>Authorized operations access only</span>
          </footer>
        </div>
      </section>
    </main>
  )
}
