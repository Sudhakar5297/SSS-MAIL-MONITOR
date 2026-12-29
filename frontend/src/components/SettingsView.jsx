import {
  BellRing,
  CloudCog,
  Database,
  KeyRound,
  ShieldCheck,
  Timer,
  Users,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import AccessManagementView from './AccessManagementView.jsx'
import UsersManagementView from './UsersManagementView.jsx'
import {
  getApplicationSettings,
  updateApplicationSettings,
} from '../api/mailMonitor.js'
import { setActiveTimezone } from '../utils/emailTime.js'

const TIMEZONE_OPTIONS = [
  ['Asia/Singapore', 'Asia/Singapore (SGT, UTC+8)'],
  ['UTC', 'UTC (Coordinated Universal Time)'],
  ['Asia/Kuala_Lumpur', 'Asia/Kuala_Lumpur (MYT, UTC+8)'],
  ['Asia/Tokyo', 'Asia/Tokyo (JST, UTC+9)'],
  ['Asia/Kolkata', 'Asia/Kolkata (IST, UTC+5:30)'],
  ['Asia/Dubai', 'Asia/Dubai (GST, UTC+4)'],
  ['Europe/London', 'Europe/London (GMT/BST)'],
  ['America/New_York', 'America/New_York (EST/EDT)'],
  ['Australia/Sydney', 'Australia/Sydney (AEST/AEDT)'],
]

const status = (ready, readyText = 'Configured', pendingText = 'Required') => (
  <span className={`config-status ${ready ? 'ready' : 'pending'}`}>
    <i /> {ready ? readyText : pendingText}
  </span>
)

function AuthenticationSettings({ dashboard, directMode }) {
  const identityConfigured = Boolean(dashboard.identityConfigured)
  return <div className="settings-tab-content">
    <article className="panel settings-card settings-card-wide">
      <div className="settings-card-icon"><Users size={20} /></div>
      <div>
        <div className="settings-card-heading">
          <h2>Authentication</h2>
          {status(directMode ? false : identityConfigured, 'Entra configured', 'Direct account login')}
        </div>
        <p>Choose the identity provider used to authenticate named operators. Access remains controlled separately by application roles and mailbox grants.</p>
        <dl>
          <div><dt>Authentication mode</dt><dd>{directMode ? 'Direct account login' : 'Microsoft Entra ID'}</dd></div>
          <div><dt>Identity source</dt><dd>{directMode ? 'Database-backed direct account' : 'Microsoft tenant'}</dd></div>
          <div><dt>Token validation</dt><dd>{directMode ? 'Signed direct-account token' : 'RS256 issuer, audience, tenant, scope'}</dd></div>
          <div><dt>Session lifetime</dt><dd>{directMode ? '8 hours' : 'Microsoft Entra policy'}</dd></div>
        </dl>
      </div>
    </article>
    <div className="settings-note">
      <KeyRound size={16} />
      <span><b>Authentication does not grant application access.</b> Assign roles and mailbox permissions from the Access tab.</span>
    </div>
  </div>
}

function SettingField({ label, settingKey, draft, onChange, type = 'text', suffix }) {
  return <label className="settings-edit-field">
    <span>{label}</span>
    <span className="settings-edit-input">
      <input
        type={type}
        min={type === 'number' ? 1 : undefined}
        value={draft[settingKey] ?? ''}
        onChange={(event) => onChange(
          settingKey,
          type === 'number' ? Number(event.target.value) : event.target.value,
        )}
      />
      {suffix && <small>{suffix}</small>}
    </span>
  </label>
}

function ApplicationSettings({ dashboard }) {
  const hasMailboxes = dashboard.totalMailboxes > 0
  const [settings, setSettings] = useState(null)
  const [draft, setDraft] = useState({})
  const [canConfigure, setCanConfigure] = useState(false)
  const [busy, setBusy] = useState(true)
  const [error, setError] = useState('')
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    let active = true
    getApplicationSettings()
      .then((response) => {
        if (!active) return
        setSettings(response.settings)
        setDraft(response.settings)
        setCanConfigure(response.canConfigure)
      })
      .catch((requestError) => {
        if (active) {
          setError(requestError instanceof Error ? requestError.message : 'Unable to load application settings.')
        }
      })
      .finally(() => {
        if (active) setBusy(false)
      })
    return () => { active = false }
  }, [])

  const changeSetting = (key, value) => {
    setDraft((current) => ({ ...current, [key]: value }))
    setSaved(false)
  }

  const save = async () => {
    setBusy(true)
    setError('')
    setSaved(false)
    try {
      const response = await updateApplicationSettings(draft)
      setSettings(response.settings)
      setDraft(response.settings)
      setCanConfigure(response.canConfigure)
      setActiveTimezone(response.settings['policy.reporting_timezone'])
      setSaved(true)
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Unable to save application settings.')
    } finally {
      setBusy(false)
    }
  }

  if (!settings && busy) {
    return <div className="settings-loading"><span className="loading-spinner" /> Loading application settings…</div>
  }

  return <div className="settings-tab-content">
    {error && <div className="api-error rbac-error" role="alert"><b>Settings unavailable</b><span>{error}</span></div>}
    {saved && <div className="settings-saved" role="status">Application settings saved to PostgreSQL.</div>}
    <div className="settings-grid">
      <article className="panel settings-card">
        <div className="settings-card-icon blue"><CloudCog size={20} /></div>
        <div>
          <div className="settings-card-heading"><h2>Microsoft 365 connector</h2>{status(dashboard.sourceMode === 'live', 'Live', 'Setup required')}</div>
          <p>A separate app-only ingestion credential reads approved source mailboxes.</p>
          <div className="settings-edit-list">
            <SettingField label="Graph application" settingKey="connector.graph_application" draft={draft} onChange={changeSetting} />
            <SettingField label="Required permission" settingKey="connector.required_permission" draft={draft} onChange={changeSetting} />
            <SettingField label="Exchange RBAC" settingKey="connector.exchange_rbac" draft={draft} onChange={changeSetting} />
          </div>
        </div>
      </article>

      <article className="panel settings-card">
        <div className="settings-card-icon amber"><Timer size={20} /></div>
        <div>
          <div className="settings-card-heading"><h2>Acknowledgement policy</h2>{status(hasMailboxes, 'Policy available', 'Policy required')}</div>
          <p>Each delivery stores an immutable due time when it is captured.</p>
          <div className="settings-edit-list">
            <SettingField label="Acknowledgement threshold" settingKey="policy.acknowledgement_minutes" draft={draft} onChange={changeSetting} type="number" suffix="minutes" />
            <SettingField label="Supervisor alert" settingKey="policy.supervisor_alert_minutes" draft={draft} onChange={changeSetting} type="number" suffix="minutes" />
            <SettingField label="Repeat interval" settingKey="policy.repeat_minutes" draft={draft} onChange={changeSetting} type="number" suffix="minutes" />
            <label className="settings-edit-field">
              <span>Reporting timezone</span>
              <span className="settings-edit-input">
                <select
                  value={draft['policy.reporting_timezone'] ?? 'Asia/Singapore'}
                  onChange={(event) => changeSetting('policy.reporting_timezone', event.target.value)}
                >
                  {draft['policy.reporting_timezone'] && !TIMEZONE_OPTIONS.some(([tz]) => tz === draft['policy.reporting_timezone']) && (
                    <option value={draft['policy.reporting_timezone']}>{draft['policy.reporting_timezone']}</option>
                  )}
                  {TIMEZONE_OPTIONS.map(([tz, label]) => (
                    <option key={tz} value={tz}>{label}</option>
                  ))}
                </select>
              </span>
            </label>
          </div>
        </div>
      </article>

      <article className="panel settings-card">
        <div className="settings-card-icon purple"><BellRing size={20} /></div>
        <div>
          <div className="settings-card-heading"><h2>Alert delivery</h2>{status(false, 'Configured', 'Provider required')}</div>
          <p>Escalations require an approved Teams or email provider and recipient list.</p>
          <div className="settings-edit-list">
            <SettingField label="Channel" settingKey="alerts.channel" draft={draft} onChange={changeSetting} />
            <SettingField label="Recipients" settingKey="alerts.recipients" draft={draft} onChange={changeSetting} />
            <SettingField label="Retry policy" settingKey="alerts.retry_policy" draft={draft} onChange={changeSetting} />
          </div>
        </div>
      </article>

      <article className="panel settings-card">
        <div className="settings-card-icon green"><Database size={20} /></div>
        <div>
          <div className="settings-card-heading"><h2>Data and retention</h2>{status(false, 'Approved', 'Owner review required')}</div>
          <p>Retention and backup rules must be approved by the data owner and infrastructure team.</p>
          <div className="settings-edit-list">
            <SettingField label="Delivery metadata" settingKey="retention.delivery_days" draft={draft} onChange={changeSetting} type="number" suffix="days" />
            <SettingField label="Audit history" settingKey="retention.audit_days" draft={draft} onChange={changeSetting} type="number" suffix="days" />
            <SettingField label="Technical logs" settingKey="retention.technical_log_days" draft={draft} onChange={changeSetting} type="number" suffix="days" />
            <SettingField label="Backup RPO" settingKey="backup.rpo_hours" draft={draft} onChange={changeSetting} type="number" suffix="hours" />
            <SettingField label="Backup RTO" settingKey="backup.rto_hours" draft={draft} onChange={changeSetting} type="number" suffix="hours" />
          </div>
        </div>
      </article>

      <article className="panel settings-card">
        <div className="settings-card-icon red"><ShieldCheck size={20} /></div>
        <div>
          <div className="settings-card-heading"><h2>Security boundaries</h2>{status(true, 'Controls present', 'Review required')}</div>
          <p>These controls protect mailbox metadata and prevent unsafe application behavior.</p>
          <div className="settings-edit-list">
            <SettingField label="Message content" settingKey="security.message_content" draft={draft} onChange={changeSetting} />
            <SettingField label="Secrets" settingKey="security.secret_storage" draft={draft} onChange={changeSetting} />
            <SettingField label="Outlook actions" settingKey="security.outlook_actions" draft={draft} onChange={changeSetting} />
            <SettingField label="TV mode" settingKey="security.tv_mode" draft={draft} onChange={changeSetting} />
          </div>
        </div>
      </article>
    </div>
    <div className="settings-save-bar">
      <span>{canConfigure ? 'Changes are saved to PostgreSQL and recorded by the current actor.' : 'Read-only: your role does not have settings.configure.'}</span>
      <button disabled={!canConfigure || busy} onClick={save}>{busy ? 'Saving…' : 'Save application settings'}</button>
    </div>
  </div>
}

export default function SettingsView({ dashboard, directMode }) {
  const [section, setSection] = useState('authentication')
  return <section className="settings-view">
    <div className="page-intro">
      <div>
        <span className="eyebrow">APPLICATION CONFIGURATION</span>
        <h1>Administration Settings</h1>
        <p>Authentication, role-based access, and application controls.</p>
      </div>
    </div>
    <div className="settings-tabs" role="tablist" aria-label="Settings sections">
      <button className={section === 'authentication' ? 'active' : ''} onClick={() => setSection('authentication')}><Users size={15} /> Authentication</button>
      <button className={section === 'roles' ? 'active' : ''} onClick={() => setSection('roles')}><ShieldCheck size={15} /> Roles</button>
      <button className={section === 'create-user' ? 'active' : ''} onClick={() => setSection('create-user')}><Users size={15} /> Create User</button>
      <button className={section === 'users' ? 'active' : ''} onClick={() => setSection('users')}><Users size={15} /> Users</button>
      <button className={section === 'application' ? 'active' : ''} onClick={() => setSection('application')}><CloudCog size={15} /> Application</button>
    </div>
    {section === 'authentication' && <AuthenticationSettings dashboard={dashboard} directMode={directMode} />}
    {section === 'roles' && <AccessManagementView />}
    {section === 'create-user' && <UsersManagementView mode="create" />}
    {section === 'users' && <UsersManagementView mode="list" />}
    {section === 'application' && <ApplicationSettings dashboard={dashboard} />}
  </section>
}
