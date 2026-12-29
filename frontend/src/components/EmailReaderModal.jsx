import {
  Check,
  Copy,
  Download,
  Eye,
  EyeOff,
  Forward,
  Mail,
  Paperclip,
  Reply,
  ReplyAll,
  Send,
  ShieldCheck,
  Ticket,
  Trash2,
  X,
} from 'lucide-react'
import { useEffect, useState } from 'react'
import {
  createDeliveryTicket,
  downloadDeliveryAttachment,
  getDeliveryContent,
  replyToDelivery,
} from '../api/mailMonitor.js'
import { formatAppDateTime } from '../utils/emailTime.js'

function formatBytes(bytes) {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function maskMessageId(rawId) {
  const clean = String(rawId || '').replace(/^<|>$/g, '').trim()
  if (!clean) return 'Protected'
  const local = clean.includes('@') ? clean.split('@')[0] : clean
  const tail = local.slice(-6)
  return `ID ••••••••••••${tail}`
}

function splitAddresses(text) {
  return String(text || '')
    .split(/[;,]/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function uniqueAddresses(list, excludeAddress = '') {
  const excluded = excludeAddress.trim().toLowerCase()
  const seen = new Set()
  const result = []
  for (const item of list) {
    const clean = String(item || '').trim()
    const key = clean.toLowerCase()
    if (!clean || key === excluded || seen.has(key)) continue
    seen.add(key)
    result.push(clean)
  }
  return result
}

function prefixSubject(subject, prefix) {
  const clean = (subject || '(no subject)').trim()
  const lower = clean.toLowerCase()
  if (prefix === 'Re:' && lower.startsWith('re:')) return clean
  if (prefix === 'Fwd:' && (lower.startsWith('fwd:') || lower.startsWith('fw:'))) return clean
  return `${prefix} ${clean}`
}

function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => {
      const result = String(reader.result || '')
      const comma = result.indexOf(',')
      resolve(comma >= 0 ? result.slice(comma + 1) : result)
    }
    reader.onerror = () => reject(new Error(`Unable to read ${file.name}.`))
    reader.readAsDataURL(file)
  })
}

export default function EmailReaderModal({
  email,
  canAcknowledge = false,
  acknowledging = false,
  onAcknowledge,
  onReplySent,
  onTicketCreated,
  onClose,
}) {
  const [content, setContent] = useState(null)
  const [loading, setLoading] = useState(Boolean(email))
  const [error, setError] = useState('')
  const [copiedId, setCopiedId] = useState(false)
  const [showMessageId, setShowMessageId] = useState(false)
  const [downloadingAttId, setDownloadingAttId] = useState('')

  // Reply / Reply All / Forward composer state
  const [composeMode, setComposeMode] = useState('')
  const [toField, setToField] = useState('')
  const [ccField, setCcField] = useState('')
  const [bccField, setBccField] = useState('')
  const [showBcc, setShowBcc] = useState(false)
  const [subjectField, setSubjectField] = useState('')
  const [bodyField, setBodyField] = useState('')
  const [attachments, setAttachments] = useState([])
  const [ackAfterSend, setAckAfterSend] = useState(true)
  const [sending, setSending] = useState(false)
  const [composeError, setComposeError] = useState('')
  const [composeSuccess, setComposeSuccess] = useState('')

  // Create Ticket state
  const [ticketOpen, setTicketOpen] = useState(false)
  const [ticketTitle, setTicketTitle] = useState('')
  const [ticketPriority, setTicketPriority] = useState('medium')
  const [ticketCategory, setTicketCategory] = useState('Support')
  const [ticketNotes, setTicketNotes] = useState('')
  const [creatingTicket, setCreatingTicket] = useState(false)
  const [ticketError, setTicketError] = useState('')
  const [createdTicket, setCreatedTicket] = useState(null)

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
    getDeliveryContent(email.id, { readOnly: Boolean(email.readOnly) })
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
  }, [email?.id, email?.readOnly])

  if (!email) return null

  const readOnly = Boolean(email.readOnly)
  const mailboxEmail = content?.mailboxEmail || email.mailboxEmail || ''
  const trackedMessageId = content?.messageId || email.providerMessageId || email.id
  const visibleAttachments = (content?.attachments || []).filter((item) => !item.isInline)

  const openCompose = (mode) => {
    const baseSubject = content?.subject || email.subject || '(no subject)'
    const replyToAddresses = (content?.replyToRecipients || []).map((item) => item.address)
    const primarySender = replyToAddresses.length > 0 ? replyToAddresses : [email.senderAddress]
    const allToAddresses = (content?.toRecipientDetails || []).map((item) => item.address)
    const allCcAddresses = (content?.ccRecipientDetails || []).map((item) => item.address)

    if (mode === 'reply') {
      setToField(uniqueAddresses(primarySender, mailboxEmail).join(', '))
      setCcField('')
      setSubjectField(prefixSubject(baseSubject, 'Re:'))
    } else if (mode === 'reply_all') {
      setToField(uniqueAddresses([...primarySender, ...allToAddresses], mailboxEmail).join(', '))
      setCcField(uniqueAddresses(allCcAddresses, mailboxEmail).join(', '))
      setSubjectField(prefixSubject(baseSubject, 'Re:'))
    } else {
      setToField('')
      setCcField('')
      setSubjectField(prefixSubject(baseSubject, 'Fwd:'))
    }
    setBccField('')
    setShowBcc(false)
    setBodyField('')
    setAttachments([])
    setAckAfterSend(Boolean(canAcknowledge && email.status === 'pending'))
    setComposeError('')
    setComposeSuccess('')
    setTicketOpen(false)
    setComposeMode(mode)
  }

  const openTicketForm = () => {
    setTicketTitle(content?.subject || email.subject || 'Email follow-up ticket')
    setTicketPriority(email.slaState === 'overdue' ? 'high' : 'medium')
    setTicketCategory('Support')
    setTicketNotes('')
    setTicketError('')
    setComposeMode('')
    setTicketOpen((prev) => !prev)
  }

  const handleCopyMessageId = async () => {
    try {
      await navigator.clipboard.writeText(trackedMessageId)
      setCopiedId(true)
      setTimeout(() => setCopiedId(false), 1800)
    } catch {
      // Clipboard API unavailable
    }
  }

  const handleDownloadAttachment = async (attachment) => {
    setDownloadingAttId(attachment.id)
    try {
      await downloadDeliveryAttachment(email.id, attachment.id, attachment.name)
    } catch (downloadError) {
      setError(downloadError instanceof Error ? downloadError.message : 'Unable to download attachment.')
    } finally {
      setDownloadingAttId('')
    }
  }

  const handleAddFiles = async (event) => {
    const files = Array.from(event.target.files || [])
    event.target.value = ''
    if (files.length === 0) return
    try {
      const encoded = await Promise.all(
        files.map(async (file) => ({
          id: `${file.name}-${file.size}-${Date.now()}-${Math.random()}`,
          name: file.name,
          size: file.size,
          contentType: file.type || 'application/octet-stream',
          contentBytes: await fileToBase64(file),
        })),
      )
      setAttachments((prev) => [...prev, ...encoded])
      setComposeError('')
    } catch (fileError) {
      setComposeError(fileError instanceof Error ? fileError.message : 'Failed to attach selected file.')
    }
  }

  const handleSend = async (event) => {
    event.preventDefault()
    const toList = splitAddresses(toField)
    if (toList.length === 0) {
      setComposeError('Please enter at least one recipient in the To field.')
      return
    }
    if (!bodyField.trim()) {
      setComposeError('Please enter a message before sending.')
      return
    }
    setSending(true)
    setComposeError('')
    try {
      const result = await replyToDelivery(email.id, {
        mode: composeMode,
        to: toList,
        cc: splitAddresses(ccField),
        bcc: splitAddresses(bccField),
        subject: subjectField.trim() || '(no subject)',
        body: bodyField,
        attachments: attachments.map(({ name, contentType, contentBytes }) => ({
          name,
          contentType,
          contentBytes,
        })),
        acknowledgeAfterSend: Boolean(canAcknowledge && email.status === 'pending' && ackAfterSend),
      })
      setComposeSuccess('Message sent via Microsoft Graph.')
      setComposeMode('')
      if (onReplySent) await onReplySent(result)
    } catch (sendError) {
      setComposeError(sendError instanceof Error ? sendError.message : 'Unable to send email.')
    } finally {
      setSending(false)
    }
  }

  const handleCreateTicket = async (event) => {
    event.preventDefault()
    if (!ticketTitle.trim()) {
      setTicketError('Ticket title is required.')
      return
    }
    setCreatingTicket(true)
    setTicketError('')
    try {
      const created = await createDeliveryTicket(email.id, {
        title: ticketTitle.trim(),
        priority: ticketPriority,
        category: ticketCategory,
        notes: ticketNotes.trim(),
      })
      setCreatedTicket(created)
      setTicketOpen(false)
      if (onTicketCreated) onTicketCreated(created)
    } catch (err) {
      setTicketError(err instanceof Error ? err.message : 'Unable to create ticket.')
    } finally {
      setCreatingTicket(false)
    }
  }

  const htmlDocument = content?.bodyType === 'html'
    ? `<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;padding:16px;font-family:'Segoe UI',system-ui,sans-serif;font-size:14px;line-height:1.6;color:#0f172a;word-break:break-word;}img{max-width:100%;height:auto;}table{max-width:100%;}</style></head><body>${content.bodyContent}</body></html>`
    : ''

  return (
    <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
      <section className="email-modal email-reader-modal" role="dialog" aria-modal="true" aria-labelledby="email-reader-title">
        <header className="modal-header">
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span className="eyebrow" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                <Mail size={12} /> {email.mailboxName}
                {mailboxEmail ? ` · ${mailboxEmail}` : ''}
              </span>
              {email.status === 'acknowledged' ? (
                <span className="mv-badge ok" style={{ fontSize: 11, padding: '1px 8px' }}>Acknowledged</span>
              ) : email.slaState === 'overdue' ? (
                <span className="mv-badge danger" style={{ fontSize: 11, padding: '1px 8px' }}>Overdue</span>
              ) : (
                <span className="mv-badge warn" style={{ fontSize: 11, padding: '1px 8px' }}>Pending</span>
              )}
            </div>
            <h2 id="email-reader-title">{content?.subject || email.subject || '(no subject)'}</h2>
          </div>

          <div className="email-reader-actions">
            {!readOnly && (
              <>
                <button
                  type="button"
                  className={`reply-icon-btn reply-purple${composeMode === 'reply' ? ' active' : ''}`}
                  title="Reply"
                  onClick={() => openCompose('reply')}
                >
                  <Reply size={16} />
                  <span>Reply</span>
                </button>
                <button
                  type="button"
                  className={`reply-icon-btn reply-purple${composeMode === 'reply_all' ? ' active' : ''}`}
                  title="Reply All"
                  onClick={() => openCompose('reply_all')}
                >
                  <ReplyAll size={16} />
                  <span>Reply All</span>
                </button>
                <button
                  type="button"
                  className={`reply-icon-btn reply-blue${composeMode === 'forward' ? ' active' : ''}`}
                  title="Forward"
                  onClick={() => openCompose('forward')}
                >
                  <Forward size={16} />
                  <span>Forward</span>
                </button>
              </>
            )}
            <button type="button" className="modal-close" onClick={onClose} aria-label="Close email viewer">
              <X size={16} />
            </button>
          </div>
        </header>

        <div className="email-reader-meta">
          <div>
            <span>From</span>
            <b>{email.senderName} &lt;{email.senderAddress}&gt;</b>
          </div>
          <div>
            <span>Received</span>
            <b>{formatAppDateTime(email.receivedAt)}</b>
          </div>
          <div style={{ gridColumn: '1 / -1' }}>
            <span>Subject</span>
            <b>{content?.subject || email.subject || '(no subject)'}</b>
          </div>
          {content?.toRecipients?.length > 0 && (
            <div style={{ gridColumn: '1 / -1' }}>
              <span>To</span>
              <b>{content.toRecipients.join(', ')}</b>
            </div>
          )}
          {content?.ccRecipients?.length > 0 && (
            <div style={{ gridColumn: '1 / -1' }}>
              <span>Cc</span>
              <b>{content.ccRecipients.join(', ')}</b>
            </div>
          )}
          <div style={{ gridColumn: '1 / -1' }}>
            <span>Message ID</span>
            <div className="email-msg-id-row">
              <code className="email-msg-id-pill protected">
                <ShieldCheck size={12} />
                {showMessageId ? trackedMessageId : maskMessageId(trackedMessageId)}
              </code>
              <button
                type="button"
                className="email-msg-copy-btn"
                onClick={() => setShowMessageId((prev) => !prev)}
                title={showMessageId ? 'Hide Message ID' : 'Reveal Message ID'}
              >
                {showMessageId ? <EyeOff size={12} /> : <Eye size={12} />}
                {showMessageId ? 'Hide' : 'Reveal'}
              </button>
              <button
                type="button"
                className="email-msg-copy-btn"
                onClick={handleCopyMessageId}
                title="Copy Message ID"
              >
                <Copy size={12} /> {copiedId ? 'Copied' : 'Copy'}
              </button>
            </div>
          </div>
        </div>

        {visibleAttachments.length > 0 && (
          <div className="email-attachments-bar">
            <span className="email-attachments-label">
              <Paperclip size={13} /> {visibleAttachments.length} attachment{visibleAttachments.length > 1 ? 's' : ''}
            </span>
            <div className="email-attachments-list">
              {visibleAttachments.map((att) => (
                <button
                  key={att.id}
                  type="button"
                  className="email-attachment-chip"
                  disabled={downloadingAttId === att.id}
                  onClick={() => handleDownloadAttachment(att)}
                >
                  <Download size={12} />
                  <span>{att.name}</span>
                  <small>{formatBytes(att.size)}</small>
                </button>
              ))}
            </div>
          </div>
        )}

        {composeSuccess && (
          <div className="email-inline-banner success">
            <Check size={14} /> {composeSuccess}
          </div>
        )}

        {composeMode && (
          <form className="email-compose-panel" onSubmit={handleSend}>
            <div className="email-compose-header">
              <strong>
                {composeMode === 'reply' ? 'Reply' : composeMode === 'reply_all' ? 'Reply All' : 'Forward'}
              </strong>
              <span className="email-compose-from">
                From: <b>{mailboxEmail || email.mailboxName}</b>
              </span>
              <div style={{ marginLeft: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
                <button
                  type="button"
                  className="email-link-btn"
                  onClick={() => setShowBcc((prev) => !prev)}
                >
                  {showBcc ? 'Hide Bcc' : '+ Bcc'}
                </button>
                <button
                  type="button"
                  className="email-link-btn"
                  onClick={() => setComposeMode('')}
                >
                  Discard
                </button>
              </div>
            </div>

            <div className="email-compose-fields">
              <label className="email-compose-row">
                <span>To</span>
                <input
                  type="text"
                  value={toField}
                  onChange={(e) => setToField(e.target.value)}
                  placeholder="recipient@company.com (comma separated)"
                  required
                />
              </label>
              <label className="email-compose-row">
                <span>Cc</span>
                <input
                  type="text"
                  value={ccField}
                  onChange={(e) => setCcField(e.target.value)}
                  placeholder="cc@company.com (optional)"
                />
              </label>
              {showBcc && (
                <label className="email-compose-row">
                  <span>Bcc</span>
                  <input
                    type="text"
                    value={bccField}
                    onChange={(e) => setBccField(e.target.value)}
                    placeholder="bcc@company.com (optional)"
                  />
                </label>
              )}
              <label className="email-compose-row">
                <span>Subject</span>
                <input
                  type="text"
                  value={subjectField}
                  onChange={(e) => setSubjectField(e.target.value)}
                  required
                />
              </label>
            </div>

            <textarea
              className="email-compose-textarea"
              rows={5}
              value={bodyField}
              onChange={(e) => setBodyField(e.target.value)}
              placeholder="Write your reply here… Original thread and Message-ID headers are preserved automatically."
              required
            />

            {attachments.length > 0 && (
              <div className="email-compose-attachments">
                {attachments.map((att) => (
                  <span key={att.id} className="email-compose-att-chip">
                    <Paperclip size={12} />
                    <span>{att.name}</span>
                    <small>{formatBytes(att.size)}</small>
                    <button
                      type="button"
                      onClick={() => setAttachments((prev) => prev.filter((item) => item.id !== att.id))}
                      aria-label={`Remove ${att.name}`}
                    >
                      <Trash2 size={12} />
                    </button>
                  </span>
                ))}
              </div>
            )}

            {composeError && (
              <div className="email-inline-banner error">{composeError}</div>
            )}

            <div className="email-compose-footer">
              <label className="email-attach-btn">
                <Paperclip size={13} /> Attach files
                <input type="file" multiple hidden onChange={handleAddFiles} />
              </label>

              {canAcknowledge && email.status === 'pending' && (
                <label className="email-ack-checkbox">
                  <input
                    type="checkbox"
                    checked={ackAfterSend}
                    onChange={(e) => setAckAfterSend(e.target.checked)}
                  />
                  <span>Acknowledge after sending</span>
                </label>
              )}

              <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
                <button type="submit" className="ack-button" disabled={sending}>
                  <Send size={13} /> {sending ? 'Sending…' : 'Send'}
                </button>
              </div>
            </div>
          </form>
        )}

        {ticketOpen && (
          <form className="email-ticket-panel" onSubmit={handleCreateTicket}>
            <div className="email-compose-header">
              <strong><Ticket size={14} /> Create Support Ticket</strong>
              <span className="email-compose-from">Linked: <code>{maskMessageId(trackedMessageId)}</code></span>
              <button
                type="button"
                className="email-link-btn"
                style={{ marginLeft: 'auto' }}
                onClick={() => setTicketOpen(false)}
              >
                Cancel
              </button>
            </div>
            <div className="email-ticket-grid">
              <label className="email-compose-row" style={{ gridColumn: '1 / -1' }}>
                <span>Title</span>
                <input
                  type="text"
                  value={ticketTitle}
                  onChange={(e) => setTicketTitle(e.target.value)}
                  required
                />
              </label>
              <label className="email-compose-row">
                <span>Priority</span>
                <select value={ticketPriority} onChange={(e) => setTicketPriority(e.target.value)}>
                  <option value="low">Low</option>
                  <option value="medium">Medium</option>
                  <option value="high">High</option>
                  <option value="urgent">Urgent</option>
                </select>
              </label>
              <label className="email-compose-row">
                <span>Category</span>
                <select value={ticketCategory} onChange={(e) => setTicketCategory(e.target.value)}>
                  <option value="Support">Support</option>
                  <option value="Incident">Incident</option>
                  <option value="Change Request">Change Request</option>
                  <option value="Escalation">Escalation</option>
                </select>
              </label>
            </div>
            <textarea
              className="email-compose-textarea"
              rows={2}
              value={ticketNotes}
              onChange={(e) => setTicketNotes(e.target.value)}
              placeholder="Optional ticket notes or action summary…"
            />
            {ticketError && <div className="email-inline-banner error">{ticketError}</div>}
            <div className="email-compose-footer">
              <button type="submit" className="ack-button" style={{ marginLeft: 'auto' }} disabled={creatingTicket}>
                <Ticket size={13} /> {creatingTicket ? 'Creating…' : 'Submit Ticket'}
              </button>
            </div>
          </form>
        )}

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
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 12, color: '#64748b', display: 'inline-flex', alignItems: 'center', gap: 5 }}>
              <ShieldCheck size={13} color="#0f766e" />
              {readOnly ? 'Read-only · History & Audit view' : 'Live fetch · Message ID protected'}
            </span>
            {createdTicket && (
              <span className="mv-badge ok" style={{ fontSize: 11.5 }}>
                <Ticket size={12} /> {createdTicket.ticketId}
              </span>
            )}
          </div>
          <div className="email-reader-footer-actions">
            {!readOnly && (
              <button
                type="button"
                className="export-button"
                onClick={() => openCompose('reply')}
              >
                <Reply size={14} /> Reply
              </button>
            )}
            <button
              type="button"
              className="ticket-button"
              onClick={openTicketForm}
            >
              <Ticket size={14} /> Create Ticket
            </button>
            {!readOnly && canAcknowledge && email.status === 'pending' && (
              <button
                type="button"
                className="ack-button"
                disabled={acknowledging}
                onClick={() => onAcknowledge(email)}
              >
                <Check size={14} /> {acknowledging ? 'Saving…' : 'Acknowledge'}
              </button>
            )}
          </div>
        </footer>
      </section>
    </div>
  )
}
