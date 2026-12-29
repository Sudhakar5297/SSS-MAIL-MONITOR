import { Check, ExternalLink, Mail, Paperclip, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { getDeliveryContent } from '../api/mailMonitor.js'
import { formatAppDateTime } from '../utils/emailTime.js'

export default function EmailReaderModal({
  email,
  canAcknowledge = false,
  acknowledging = false,
  onAcknowledge,
  onOpenOutlook,
  onClose,
}) {
  const [content, setContent] = useState(null)
  const [loading, setLoading] = useState(Boolean(email))
  const [error, setError] = useState('')

  useEffect(() => {
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onClose])

  useEffect(() => {
    if (!email?.id) return undefined
    let active = true
    getDeliveryContent(email.id)
      .then((payload) => {
        if (active) {
          setContent(payload)
          setError('')
        }
      })
      .catch((requestError) => {
        if (active) {
          setError(requestError instanceof Error ? requestError.message : 'Unable to load full email content.')
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [email?.id])

  if (!email) return null

  const htmlDocument = content?.bodyType === 'html'
    ? `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;padding:16px;font-family:'Segoe UI',system-ui,sans-serif;font-size:14px;line-height:1.6;color:#0f172a;word-break:break-word;}img{max-width:100%;height:auto;}table{max-width:100%;}</style></head><body>${content.bodyContent}</body></html>`
    : ''

  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section className="email-modal email-reader-modal" role="dialog" aria-modal="true" aria-labelledby="email-reader-title">
        <header className="modal-header">
          <div style={{ minWidth: 0 }}>
            <span className="eyebrow" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
              <Mail size={12} /> {email.mailboxName}
            </span>
            <h2 id="email-reader-title">{content?.subject || email.subject || '(no subject)'}</h2>
          </div>
          <button type="button" className="modal-close" onClick={onClose} aria-label="Close email viewer">
            <X size={16} />
          </button>
        </header>

        <div className="email-reader-meta">
          <div><span>From</span><b>{email.senderName} &lt;{email.senderAddress}&gt;</b></div>
          <div><span>Received</span><b>{formatAppDateTime(email.receivedAt)}</b></div>
          {content?.toRecipients?.length > 0 && (
            <div style={{ gridColumn: '1 / -1' }}><span>To</span><b>{content.toRecipients.join(', ')}</b></div>
          )}
          {content?.ccRecipients?.length > 0 && (
            <div style={{ gridColumn: '1 / -1' }}><span>Cc</span><b>{content.ccRecipients.join(', ')}</b></div>
          )}
          {content?.hasAttachments && (
            <div style={{ gridColumn: '1 / -1' }}>
              <span className="mv-badge neutral" style={{ width: 'fit-content' }}>
                <Paperclip size={12} /> Has attachments (open in Outlook to download)
              </span>
            </div>
          )}
        </div>

        <div className="email-reader-body">
          {loading ? (
            <div className="email-reader-loading">
              <span className="loading-spinner" /> Fetching full email from Microsoft Graph…
            </div>
          ) : error ? (
            <div className="api-error" style={{ margin: 16 }}>
              <b>Unable to load message body</b>
              <span>{error}</span>
            </div>
          ) : content?.bodyType === 'html' ? (
            <iframe
              title={content.subject || 'Email body'}
              className="email-reader-iframe"
              sandbox=""
              srcDoc={htmlDocument}
            />
          ) : (
            <pre className="email-reader-text">{content?.bodyContent || content?.bodyPreview || '(Empty message body)'}</pre>
          )}
        </div>

        <footer className="modal-footer">
          <span style={{ fontSize: 12, color: '#64748b' }}>Live fetch · Not stored in portal database</span>
          <div className="row-action-btns">
            {canAcknowledge && email.status === 'pending' && (
              <button
                type="button"
                className="ack-button"
                style={{ height: 32, padding: '0 12px', fontSize: 12.5 }}
                disabled={acknowledging}
                onClick={() => onAcknowledge(email)}
              >
                <Check size={14} /> {acknowledging ? 'Saving…' : 'Acknowledge'}
              </button>
            )}
            <button type="button" className="export-button" style={{ height: 32, padding: '0 12px', fontSize: 12.5 }} onClick={() => onOpenOutlook(email)}>
              <ExternalLink size={13} /> Open in Outlook
            </button>
            <button type="button" className="export-button" style={{ height: 32, padding: '0 12px', fontSize: 12.5 }} onClick={onClose}>
              Close
            </button>
          </div>
        </footer>
      </section>
    </div>
  )
}
