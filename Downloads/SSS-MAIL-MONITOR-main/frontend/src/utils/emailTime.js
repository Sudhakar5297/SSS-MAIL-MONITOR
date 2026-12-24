export const waitText = (email, now) => {
  const min = Math.max(0, Math.floor((now - Date.parse(email.receivedAt)) / 60000))
  if (min < 60) return `${min} min`
  if (min < 1440) return `${Math.floor(min / 60)} h ${min % 60} min`
  return `${Math.floor(min / 1440)} d`
}

export const isLate = (email, mailbox, now) =>
  now > (email.dueAt ? Date.parse(email.dueAt) : Date.parse(email.receivedAt) + (mailbox?.ackSlaSeconds ?? 300) * 1000)