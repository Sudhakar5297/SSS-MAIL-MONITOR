const DIRECT_TOKEN_KEY = 'sysnet-mail-monitor.direct-token'
const DIRECT_ACCOUNT_KEY = 'sysnet-mail-monitor.direct-account'

export const authMode = import.meta.env.VITE_AUTH_MODE?.trim().toLowerCase() || 'entra'
export const directAuthEnabled = authMode === 'direct' || authMode === 'dual'
export const entraAuthEnabled = authMode === 'entra' || authMode === 'dual'
export const dualAuthEnabled = authMode === 'dual'

export function hasDirectSession() {
  return Boolean(sessionStorage.getItem(DIRECT_TOKEN_KEY))
}

export function getDirectAccessToken() {
  const token = sessionStorage.getItem(DIRECT_TOKEN_KEY)
  if (!token) throw new Error('Sign in with a direct account to continue.')
  return token
}

export function getDirectAccount() {
  const account = sessionStorage.getItem(DIRECT_ACCOUNT_KEY)
  if (!account) return null
  try {
    return JSON.parse(account)
  } catch {
    signOutDirect()
    return null
  }
}

async function parseJsonSafe(response) {
  const text = await response.text()
  if (!text) return {}
  try {
    return JSON.parse(text)
  } catch {
    return { detail: text }
  }
}

async function directRequest(path, body) {
  const response = await fetch(path, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
  const payload = await parseJsonSafe(response)
  if (!response.ok) {
    throw new Error(payload.error?.message ?? payload.detail ?? `Request failed (${response.status}).`)
  }
  return payload
}

export async function signInDirect(username, password) {
  const payload = await directRequest('/api/v1/auth/direct/login', { username, password })
  sessionStorage.setItem(DIRECT_TOKEN_KEY, payload.accessToken)
  sessionStorage.setItem(DIRECT_ACCOUNT_KEY, JSON.stringify(payload.user))
  return payload.user
}

export async function getDirectBootstrapStatus() {
  const response = await fetch('/api/v1/auth/direct/bootstrap-status', {
    headers: { Accept: 'application/json' },
  })
  const payload = await parseJsonSafe(response)
  if (!response.ok) {
    throw new Error(payload.error?.message ?? payload.detail ?? 'Unable to check direct-account setup.')
  }
  return payload
}

export async function createFirstDirectAccount(username, password, displayName) {
  const payload = await directRequest('/api/v1/auth/direct/bootstrap', {
    username,
    password,
    displayName,
  })
  sessionStorage.setItem(DIRECT_TOKEN_KEY, payload.accessToken)
  sessionStorage.setItem(DIRECT_ACCOUNT_KEY, JSON.stringify(payload.user))
  return payload.user
}

export function signOutDirect() {
  sessionStorage.removeItem(DIRECT_TOKEN_KEY)
  sessionStorage.removeItem(DIRECT_ACCOUNT_KEY)
}
