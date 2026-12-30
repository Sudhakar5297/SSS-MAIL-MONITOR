import {
  Activity,
  ArrowRight,
  Clock3,
  Eye,
  EyeOff,
  LockKeyhole,
  Mail,
  ShieldCheck,
  UserRound,
} from 'lucide-react'
import { useState } from 'react'

function MicrosoftMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 21 21" aria-hidden="true">
      <rect x="1" y="1" width="9" height="9" fill="#f25022" />
      <rect x="11" y="1" width="9" height="9" fill="#7fba00" />
      <rect x="1" y="11" width="9" height="9" fill="#00a4ef" />
      <rect x="11" y="11" width="9" height="9" fill="#ffb900" />
    </svg>
  )
}

export default function SignInScreen({
  onSignIn,
  onLocalSignIn,
  onCreateFirstDirectAccount,
  onForgotPassword,
  busy = false,
  error = '',
  setupRequired = false,
  directMode = false,
  dualMode = false,
  entraSetupPending = false,
  bootstrapRequired = false,
}) {
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [displayName, setDisplayName] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)

  const creating = directMode && bootstrapRequired
  const passwordsMismatch = creating && confirmPassword.length > 0 && confirmPassword !== password
  const passwordTooShort = creating && password.length > 0 && password.length < 8
  const showEntraButton = Boolean(onSignIn) && !setupRequired && !creating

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
            <i /> Live SLA &amp; Escalation Operations
          </span>
          <h1>
            Enterprise Mail
            <span>SLA Control</span>
          </h1>
          <p>
            Monitor shared Microsoft 365 mailboxes in real time, enforce 10–20 minute acknowledgement SLAs, and automate multi-level supervisor escalations via Mail &amp; Teams.
          </p>
          <div className="auth-feature-grid">
            <div className="auth-feature-item">
              <Mail size={16} />
              <div><b>Graph &amp; Subfolder Sync</b><small>Live delta ingestion &amp; reply</small></div>
            </div>
            <div className="auth-feature-item">
              <Clock3 size={16} />
              <div><b>Multi-Tier Escalations</b><small>5-min repeats &amp; L2 alerts</small></div>
            </div>
            <div className="auth-feature-item">
              <Activity size={16} />
              <div><b>Immutable Audit Trail</b><small>Full operator accountability</small></div>
            </div>
            <div className="auth-feature-item">
              <ShieldCheck size={16} />
              <div><b>Entra SSO &amp; MFA</b><small>Role-scoped mailbox access</small></div>
            </div>
          </div>
        </section>

        <section className="auth-card-column">
          <div className="auth-card">
            <div className="auth-card-brand">
              <img src="/sysnet-logo.png" alt="SYSNET logo" />
              <div>
                <b>SYSNET</b>
                <span>SYSTEM AND SOLUTIONS PTE LTD</span>
              </div>
            </div>

            <div className="auth-card-heading">
              <h2>
                {creating
                  ? 'Create Super Administrator'
                  : setupRequired
                    ? 'Entra setup required'
                    : 'Welcome back'}
              </h2>
              <p>
                {creating
                  ? 'Create the first Super Administrator account to manage users, roles, and mailbox permissions.'
                  : dualMode
                    ? 'Sign in with your organization account or fallback credentials.'
                    : directMode
                      ? 'Sign in to continue to Mail Monitoring Centre.'
                      : setupRequired
                        ? 'Microsoft Entra authentication is not configured for this frontend.'
                        : 'Sign in with your Microsoft Entra account to continue.'}
              </p>
            </div>

            {error && <div className="signin-error" role="alert">{error}</div>}

            {setupRequired ? (
              <div className="signin-error" role="alert">
                Set <code>VITE_ENTRA_TENANT_ID</code>, <code>VITE_ENTRA_CLIENT_ID</code>, and <code>VITE_ENTRA_API_SCOPE</code> in <code>frontend/.env</code>, then restart Vite.
              </div>
            ) : (
              <>
                {showEntraButton && !directMode && (
                  <>
                    <button
                      className="auth-primary-btn"
                      type="button"
                      onClick={onSignIn}
                      disabled={busy}
                    >
                      {busy ? <span className="signin-spinner" /> : <MicrosoftMark />}
                      {busy ? 'Redirecting to Microsoft…' : 'Sign in with Microsoft'}
                      {!busy && <ArrowRight size={17} />}
                    </button>
                    <div className="auth-card-links">
                      <button type="button" onClick={onForgotPassword}>Forgot password?</button>
                    </div>
                  </>
                )}

                {directMode && (
                  <>
                    <form
                      className="auth-form"
                      onSubmit={(event) => {
                        event.preventDefault()
                        if (creating) {
                          onCreateFirstDirectAccount(identifier.trim(), password, displayName.trim())
                        } else {
                          onLocalSignIn(identifier.trim(), password)
                        }
                      }}
                    >
                      {creating && (
                        <label htmlFor="signin-display-name">
                          <span>Display name</span>
                          <span className="auth-input-wrap">
                            <UserRound size={16} />
                            <input
                              id="signin-display-name"
                              autoComplete="name"
                              placeholder="Full name"
                              required
                              value={displayName}
                              onChange={(event) => setDisplayName(event.target.value)}
                            />
                          </span>
                        </label>
                      )}

                      <label htmlFor="signin-username">
                        <span>{creating ? 'Username' : 'Username'}</span>
                        <span className="auth-input-wrap">
                          <UserRound size={16} />
                          <input
                            id="signin-username"
                            autoComplete="username"
                            autoFocus
                            placeholder={creating ? 'admin.name' : 'username or name@company.com'}
                            required
                            value={identifier}
                            onChange={(event) => setIdentifier(event.target.value)}
                            aria-invalid={Boolean(error)}
                          />
                        </span>
                      </label>

                      <div>
                        <div className="auth-label-row">
                          <label htmlFor="signin-password">Password</label>
                          {!creating && (
                            <button type="button" className="auth-forgot-link" onClick={onForgotPassword}>
                              Forgot password?
                            </button>
                          )}
                        </div>
                        <span className="auth-input-wrap">
                          <LockKeyhole size={16} />
                          <input
                            id="signin-password"
                            type={showPassword ? 'text' : 'password'}
                            autoComplete={creating ? 'new-password' : 'current-password'}
                            placeholder={creating ? 'Minimum 8 characters' : 'Enter your password'}
                            required
                            value={password}
                            onChange={(event) => setPassword(event.target.value)}
                            aria-invalid={Boolean(error) || passwordTooShort}
                          />
                          <button
                            type="button"
                            className="auth-eye-btn"
                            onClick={() => setShowPassword((current) => !current)}
                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                          >
                            {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                          </button>
                        </span>
                        {passwordTooShort && (
                          <small className="auth-field-error">Password must be at least 8 characters.</small>
                        )}
                      </div>

                      {creating && (
                        <label htmlFor="signin-confirm-password">
                          <span>Confirm password</span>
                          <span className="auth-input-wrap">
                            <LockKeyhole size={16} />
                            <input
                              id="signin-confirm-password"
                              type={showPassword ? 'text' : 'password'}
                              autoComplete="new-password"
                              placeholder="Re-enter your password"
                              required
                              value={confirmPassword}
                              onChange={(event) => setConfirmPassword(event.target.value)}
                              aria-invalid={passwordsMismatch}
                            />
                          </span>
                          {passwordsMismatch && (
                            <small className="auth-field-error">Passwords do not match.</small>
                          )}
                        </label>
                      )}

                      <button
                        className="auth-primary-btn"
                        type="submit"
                        disabled={
                          busy ||
                          !identifier.trim() ||
                          !password ||
                          (creating && (!displayName.trim() || password.length < 8 || password !== confirmPassword))
                        }
                      >
                        {busy && <span className="signin-spinner" />}
                        {busy
                          ? (creating ? 'Creating account…' : 'Signing in…')
                          : (creating ? 'Create Super Administrator' : 'Sign In')}
                        {!busy && <ArrowRight size={17} />}
                      </button>
                    </form>

                    {showEntraButton && (
                      <>
                        <div className="auth-divider">
                          <span /><em>OR</em><span />
                        </div>
                        <button
                          className="auth-sso-btn"
                          type="button"
                          onClick={onSignIn}
                          disabled={busy}
                        >
                          <MicrosoftMark />
                          Continue with Microsoft (Entra ID)
                        </button>
                      </>
                    )}

                    {entraSetupPending && (
                      <div className="auth-setup-hint">
                        <ShieldCheck size={14} />
                        <span>Entra SSO ready once <code>VITE_ENTRA_*</code> variables are configured.</span>
                      </div>
                    )}
                  </>
                )}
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
