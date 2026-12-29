export const DEFAULT_TIMEZONE = 'Asia/Singapore'

let activeTimezone = DEFAULT_TIMEZONE

export function setActiveTimezone(tz) {
  if (typeof tz === 'string' && tz.trim()) {
    activeTimezone = tz.trim()
  }
}

export function getActiveTimezone() {
  return activeTimezone
}

export function formatAppDateTime(value, options = { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) {
  if (!value) return ''
  return new Date(value).toLocaleString([], { timeZone: activeTimezone, ...options })
}

export function formatAppTime(value, options = { hour: '2-digit', minute: '2-digit' }) {
  if (!value) return ''
  return new Date(value).toLocaleTimeString([], { timeZone: activeTimezone, ...options })
}

export function formatAppDate(value, options = { weekday: 'short', day: 'numeric', month: 'short' }) {
  if (!value) return ''
  return new Date(value).toLocaleDateString([], { timeZone: activeTimezone, ...options })
}

export const waitText = (email, now) => {
  const min = Math.max(0, Math.floor((now - Date.parse(email.receivedAt)) / 60000))
  if (min < 60) return `${min} min`
  if (min < 1440) return `${Math.floor(min / 60)} h ${min % 60} min`
  return `${Math.floor(min / 1440)} d`
}

export const isLate = (email, mailbox, now) =>
  now >= (email.dueAt ? Date.parse(email.dueAt) : Date.parse(email.receivedAt) + (mailbox?.ackSlaSeconds ?? 1200) * 1000)

export const isPendingWindow = (email, mailbox, now) => {
  if (email.status !== 'pending') return false
  const received = Date.parse(email.receivedAt)
  return now >= received + 600_000 && !isLate(email, mailbox, now)
}
