import {
  ArrowRight,
  CheckCircle2,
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
    <main className="signin-screen">
      <section className="signin-layout">
        <div className="signin-visual">
          <div className="signin-brand">
            <span className="signin-brand-mark"><ShieldCheck size={26} /></span>
            <span>SYSNET ONE</span>
          </div>
          <div className="signin-visual-copy">
            <span className="signin-kicker">MAIL OPERATIONS PLATFORM</span>
            <h1>Know what needs attention.</h1>
            <p>One secure view of incoming mail, acknowledgement SLAs, escalations, and immutable audit accountability across your monitored mailboxes.</p>
          </div>
          <div className="signin-features">
            <span><CheckCircle2 size={16} /> Explicit named-user acknowledgement</span>
            <span><CheckCircle2 size={16} /> Microsoft Entra ID &amp; RBAC security</span>
            <span><CheckCircle2 size={16} /> Durable audit and escalation history</span>
            <span><CheckCircle2 size={16} /> Mailbox-scoped access control</span>
          </div>
          <div className="signin-visual-footer">
            <span><LockKeyhole size={14} /> Protected operations access</span>
            <small>Mail Monitoring Centre</small>
          </div>
        </div>

        <div className="signin-auth-panel">
          <div className="signin-auth-content">
            <div className="signin-auth-heading">
              <span className="signin-mobile-brand"><ShieldCheck size={22} /></span>
              <span className="signin-mode">
                {creating
                  ? 'Initial Setup'
                  : dualMode
                    ? 'Enterprise SSO & Direct Sign-In'
                    : directMode
                      ? 'Direct Sign-In'
                      : setupRequired
                        ? 'Configuration Required'
                        : 'Enterprise SSO'}
              </span>
              <h2>
                {creating
                  ? 'Create Super Administrator'
                  : directMode
                    ? 'Sign in to Mail Monitor'
                    : setupRequired
                      ? 'Entra setup required'
                      : 'Welcome back'}
              </h2>
              <p>
                {creating
                  ? 'Create the first Super Administrator account to manage users, roles, and mailbox permissions.'
                  : dualMode
                    ? 'Sign in with Microsoft Entra ID (SSO + MFA) or use your direct fallback credentials.'
                    : directMode
                      ? 'Sign in using your username or work email address and password.'
                      : setupRequired
                        ? 'Microsoft Entra authentication is not configured for this frontend.'
                        : 'Sign in with your Microsoft Entra organization account to access Mail Monitor.'}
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
                      className="signin-button"
                      type="button"
                      onClick={onSignIn}
                      disabled={busy}
                    >
                      {busy ? <span className="signin-spinner" /> : <MicrosoftMark />}
                      {busy ? 'Redirecting to Microsoft…' : 'Sign in with Microsoft'}
                      {!busy && <ArrowRight size={17} />}
                    </button>
                    <div className="signin-form-options" style={{ marginTop: 14, justifyContent: 'center' }}>
                      <button type="button" onClick={onForgotPassword}>Forgot password?</button>
                    </div>
                    <div className="signin-security-note">
                      <ShieldCheck size={15} />
                      <span>Use your organization email via Microsoft Entra ID. Access is governed by assigned roles and mailbox grants.</span>
                    </div>
                  </>
                )}

                {directMode && (
                  <>
                    <form
                      className="signin-form"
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
                          Display name
                          <span className="signin-field">
                            <UserRound size={17} />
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
                        {creating ? 'Username' : 'Username or email'}
                        <span className="signin-field">
                          <Mail size={17} />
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

                      <label htmlFor="signin-password">
                        Password
                        <span className="signin-field password-field">
                          <LockKeyhole size={17} />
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
                            className="password-toggle"
                            onClick={() => setShowPassword((current) => !current)}
                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                          >
                            {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                          </button>
                        </span>
                        {passwordTooShort && (
                          <small style={{ color: '#b91c1c', fontWeight: 500 }}>Password must be at least 8 characters.</small>
                        )}
                      </label>

                      {creating && (
                        <label htmlFor="signin-confirm-password">
                          Confirm password
                          <span className="signin-field password-field">
                            <LockKeyhole size={17} />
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
                            <small style={{ color: '#b91c1c', fontWeight: 500 }}>Passwords do not match.</small>
                          )}
                        </label>
                      )}

                      {!creating && (
                        <div className="signin-form-options">
                          <span>Username or email login</span>
                          <button type="button" onClick={onForgotPassword}>Forgot password?</button>
                        </div>
                      )}

                      <button
                        className="signin-button"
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
                          : (creating ? 'Create Super Administrator' : 'Sign in securely')}
                        {!busy && <ArrowRight size={17} />}
                      </button>
                    </form>

                    {showEntraButton && (
                      <>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '18px 0', color: '#64748b', fontSize: 12 }}>
                          <span style={{ flex: 1, height: 1, background: '#e2e8f0' }} />
                          <span>OR</span>
                          <span style={{ flex: 1, height: 1, background: '#e2e8f0' }} />
                        </div>
                        <button
                          className="signin-button"
                          style={{ background: '#ffffff', color: '#0f172a', border: '1px solid #cbd5e1' }}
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
                      <div className="signin-security-note" style={{ marginTop: 12 }}>
                        <ShieldCheck size={15} />
                        <span>Entra ID SSO is in dual mode, awaiting <code>VITE_ENTRA_TENANT_ID</code>, <code>VITE_ENTRA_CLIENT_ID</code>, and <code>VITE_ENTRA_API_SCOPE</code> in <code>frontend/.env</code>.</span>
                      </div>
                    )}

                    <div className="signin-security-note">
                      <ShieldCheck size={15} />
                      <span>Database-backed role and mailbox permissions are enforced on every request.</span>
                    </div>
                  </>
                )}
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
