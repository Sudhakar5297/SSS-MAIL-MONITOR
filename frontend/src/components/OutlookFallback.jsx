import { useEffect } from 'react'
import { Clock3 } from 'lucide-react'
import { formatAppDateTime } from '../utils/emailTime.js'

export default function OutlookFallback({ email, onClose }) {
  useEffect(() => {
    const closeOnEscape = (event) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onClose])

  if (!email) return null
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="email-modal" role="dialog" aria-modal="true" aria-labelledby="outlook-modal-title">
      <header className="modal-header"><div><span className="eyebrow">OUTLOOK SEARCH DETAILS</span><h2 id="outlook-modal-title">No Outlook link is available</h2></div><button className="modal-close" onClick={onClose} aria-label="Close details">×</button></header>
      <div className="outlook-fallback-note">Search for this message in Outlook using the exact details below. Opening or replying to it does not acknowledge it; acknowledge it explicitly in the portal after review.</div>
      <div className="modal-message-meta"><div><span>Mailbox</span><b>{email.mailboxName}</b><small>{email.mailboxEmail}</small></div><div><span>From</span><b>{email.senderName}</b><small>{email.senderAddress}</small></div><div><span>Subject</span><b>{email.subject}</b></div><div><span>Received</span><b>{formatAppDateTime(email.receivedAt)}</b></div></div>
      <footer className="modal-footer"><span><Clock3 size={14} /> No message body or attachment is stored in this portal.</span><button className="export-button" onClick={onClose}>Close</button></footer>
    </section>
  </div>
}