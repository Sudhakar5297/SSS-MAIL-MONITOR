import {
  Activity,
  ArrowLeft,
  ArrowRight,
  Clock3,
  KeyRound,
  Mail,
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
    <main className="auth-hero-screen">
      <div className="auth-hero-container">
        <section className="auth-hero-copy">
          <div className="auth-brand-banner">
            <img src="/sysnet-logo.png" alt="SYSNET ONE" />
            <div>
              <strong>SYSNET ONE</strong>
              <span>Mail Monitoring Centre</span>
            </div>
          </div>
          <span className="auth-status-pill">
            <i /> Secure Account Recovery
          </span>
          <h1>
            Regain Secure
            <span>Operator Access</span>
          </h1>
          <p>
            Recover access using Microsoft Entra ID Self-Service Password Reset or request an administrator reset for a direct Mail Monitoring Centre account.
          </p>
          <div className="auth-feature-grid">
            <div className="auth-feature-item">
              <Mail size={16} />
              <div><b>Entra ID Recovery</b><small>Direct Microsoft reset portal</small></div>
            </div>
            <div className="auth-feature-item">
              <Clock3 size={16} />
              <div><b>Zero Downtime</b><small>Resume SLA monitoring fast</small></div>
            </div>
            <div className="auth-feature-item">
              <Activity size={16} />
              <div><b>Audited Security</b><small>Protected credential flow</small></div>
            </div>
            <div className="auth-feature-item">
              <ShieldCheck size={16} />
              <div><b>MFA Protected</b><small>Verified identity enforcement</small></div>
            </div>
          </div>
        </section>

        <section className="auth-card-column">
          <div className="auth-card">
            <button className="auth-back-link" type="button" onClick={onBack}>
              <ArrowLeft size={15} /> Back to sign in
            </button>

            <div className="auth-card-brand">
              <img src="/sysnet-logo.png" alt="SYSNET logo" />
              <div>
                <b>SYSNET</b>
                <span>SYSTEM AND SOLUTIONS PTE LTD</span>
              </div>
            </div>

            <div className="auth-card-heading">
              <h2>Reset your password</h2>
              <p>Choose your Microsoft Entra work email or direct username.</p>
            </div>

            <div className="auth-mode-switch">
              <button
                type="button"
                className={mode === 'email' ? 'active' : ''}
                onClick={() => { setMode('email'); setSubmitted(false) }}
              >
                <MailCheck size={15} /> Work email
              </button>
              <button
                type="button"
                className={mode === 'username' ? 'active' : ''}
                onClick={() => { setMode('username'); setSubmitted(false) }}
              >
                <UserRound size={15} /> Username
              </button>
            </div>

            {mode === 'email' ? (
              <>
                <form className="auth-form" onSubmit={continueToMicrosoft}>
                  <label htmlFor="forgot-email">
                    <span>Organization email</span>
                    <span className="auth-input-wrap">
                      <MailCheck size={16} />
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
                  <button className="auth-primary-btn" type="submit" disabled={!email.trim()}>
                    Continue to Microsoft recovery <ArrowRight size={17} />
                  </button>
                </form>
                <div className="auth-setup-hint">
                  <ShieldCheck size={14} />
                  <span>You will continue on Microsoft’s secure account recovery portal.</span>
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
                <button className="auth-primary-btn" type="button" onClick={onBack}>
                  Return to sign in <ArrowRight size={17} />
                </button>
              </>
            ) : (
              <>
                <form className="auth-form" onSubmit={submitUsernameRecovery}>
                  <label htmlFor="forgot-username">
                    <span>Direct username</span>
                    <span className="auth-input-wrap">
                      <UserRound size={16} />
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
                  <button className="auth-primary-btn" type="submit" disabled={!username.trim()}>
                    View reset instructions <ArrowRight size={17} />
                  </button>
                </form>
                <div className="auth-setup-hint">
                  <ShieldCheck size={14} />
                  <span>Direct usernames are managed by your system administrator.</span>
                </div>
              </>
            )}
          </div>
          <footer className="auth-card-footer">
            © 2026 SYSNET ONE · Mail Monitoring Centre
          </footer>
        </section>
      </div>
    </main>
  )
}
