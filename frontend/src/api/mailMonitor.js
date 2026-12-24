import { getApiAccessToken } from '../auth/entra.js'

export class ApiError extends Error {
  constructor(message, { code, status }) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
  }
}

async function request(path, options = {}) {
  const accessToken = await getApiAccessToken()
  const response = await fetch(path, {
    ...options,
    headers: {
      Accept: 'application/json',
      Authorization: `Bearer ${accessToken}`,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...options.headers,
    },
  })
  const text = await response.text()
  let payload = {}
  if (text) {
    try {
      payload = JSON.parse(text)
    } catch {
      payload = { detail: text }
    }
  }
  if (!response.ok) {
    throw new ApiError(
      payload.error?.message ?? payload.detail ?? `Request failed (${response.status}).`,
      {
        code: payload.error?.code ?? payload.code,
        status: response.status,
      },
    )
  }
  return payload
}

export const getDashboard = () => request('/api/v1/dashboard')
export const getDeliveries = (params = {}) => {
  const query = new URLSearchParams(Object.entries(params).filter(([, value]) => value))
  return request(`/api/v1/deliveries?${query.toString()}`)
}
export const getHistory = () => request('/api/v1/history')

export const getApplicationSettings = () => request('/api/v1/settings')

export const updateApplicationSettings = (settings) =>
  request('/api/v1/settings', {
    method: 'PUT',
    body: JSON.stringify({ settings }),
  })

export const getConnectorStatus = () => request('/api/v1/connectors/status')

export const configureConnectorCredentials = (credentials) =>
  request('/api/v1/connectors/credentials', {
    method: 'PUT',
    body: JSON.stringify(credentials),
  })

export const testConnector = (mailboxEmail, folderId) =>
  request('/api/v1/connectors/test', {
    method: 'POST',
    body: JSON.stringify({ mailboxEmail, folderId }),
  })

export const configureConnectorMailbox = (mailbox) =>
  request('/api/v1/connectors/mailboxes', {
    method: 'POST',
    body: JSON.stringify(mailbox),
  })

export const updateConnectorMailbox = (mailboxId, enabled) =>
  request(`/api/v1/connectors/mailboxes/${encodeURIComponent(mailboxId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ enabled }),
  })

export const deleteConnectorMailbox = (mailboxId) =>
  request(`/api/v1/connectors/mailboxes/${encodeURIComponent(mailboxId)}`, {
    method: 'DELETE',
  })

export const getRbacCatalog = () => request('/api/v1/rbac/catalog')

export const createRbacRole = (role) => request('/api/v1/rbac/roles', {
  method: 'POST',
  body: JSON.stringify(role),
})

export const updateRbacRolePermissions = (roleId, permissionKeys) =>
  request(`/api/v1/rbac/roles/${encodeURIComponent(roleId)}/permissions`, {
    method: 'PUT',
    body: JSON.stringify({ permissionKeys }),
  })

export const createRbacPrincipal = (principal) =>
  request('/api/v1/rbac/principals', {
    method: 'POST',
    body: JSON.stringify(principal),
  })

export const assignRbacRole = (principalRowId, roleId) =>
  request(`/api/v1/rbac/principals/${encodeURIComponent(principalRowId)}/roles`, {
    method: 'POST',
    body: JSON.stringify({ roleId }),
  })

export const replaceRbacRoles = (principalRowId, roleIds) =>
  request(`/api/v1/rbac/principals/${encodeURIComponent(principalRowId)}/roles`, {
    method: 'PUT',
    body: JSON.stringify({ roleIds }),
  })

export const getMailboxGrants = () => request('/api/v1/rbac/mailbox-grants')

export const createMailboxGrant = (grant) =>
  request('/api/v1/rbac/mailbox-grants', {
    method: 'POST',
    body: JSON.stringify(grant),
  })

export const updateMailboxGrant = (grantId, updates) =>
  request(`/api/v1/rbac/mailbox-grants/${encodeURIComponent(grantId)}`, {
    method: 'PATCH',
    body: JSON.stringify(updates),
  })

export const createLocalUser = (user) =>
  request('/api/v1/auth/direct/users', {
    method: 'POST',
    body: JSON.stringify(user),
  })

export const getLocalUsers = () => request('/api/v1/auth/direct/users')

export const acknowledgeDelivery = (delivery) => request(`/api/v1/deliveries/${encodeURIComponent(delivery.id)}/ack`, {
  method: 'POST',
  headers: { 'Idempotency-Key': crypto.randomUUID() },
  body: JSON.stringify({ expectedVersion: delivery.version }),
})

export const reopenDelivery = (entry, reason) => request(`/api/v1/deliveries/${encodeURIComponent(entry.deliveryId)}/reopen`, {
  method: 'POST',
  body: JSON.stringify({ expectedVersion: entry.version, reason }),
})
