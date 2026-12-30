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
export const getDeliveryContent = (deliveryId, { readOnly = false } = {}) =>
  request(`/api/v1/deliveries/${encodeURIComponent(deliveryId)}/content${readOnly ? '?readonly=true' : ''}`)

export const claimDelivery = (deliveryId) =>
  request(`/api/v1/deliveries/${encodeURIComponent(deliveryId)}/claim`, {
    method: 'POST',
  })

export const releaseDelivery = (deliveryId) =>
  request(`/api/v1/deliveries/${encodeURIComponent(deliveryId)}/release`, {
    method: 'POST',
  })

export const bulkAcknowledgeDeliveries = (deliveryIds) =>
  request('/api/v1/deliveries/bulk-acknowledge', {
    method: 'POST',
    body: JSON.stringify({ deliveryIds }),
  })

export const bulkDeleteDeliveries = (deliveryIds) =>
  request('/api/v1/deliveries/bulk-delete', {
    method: 'POST',
    body: JSON.stringify({ deliveryIds }),
  })

export const replyToDelivery = (deliveryId, payload) =>
  request(`/api/v1/deliveries/${encodeURIComponent(deliveryId)}/reply`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })

export const createDeliveryTicket = (deliveryId, payload) =>
  request(`/api/v1/deliveries/${encodeURIComponent(deliveryId)}/ticket`, {
    method: 'POST',
    body: JSON.stringify(payload),
  })

export async function downloadDeliveryAttachment(deliveryId, attachmentId, filename) {
  const accessToken = await getApiAccessToken()
  const response = await fetch(
    `/api/v1/deliveries/${encodeURIComponent(deliveryId)}/attachments/${encodeURIComponent(attachmentId)}`,
    {
      headers: {
        Authorization: `Bearer ${accessToken}`,
      },
    },
  )
  if (!response.ok) {
    throw new ApiError(`Unable to download attachment (${response.status}).`, {
      status: response.status,
    })
  }
  const blob = await response.blob()
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename || 'attachment'
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}
export const getHistory = () => request('/api/v1/history')
export const getAlerts = () => request('/api/v1/alerts')
export const getMissedAlerts = () => request('/api/v1/alerts/missed')

export const getSmtpSettings = () => request('/api/v1/connectors/smtp')

export const saveSmtpSettings = (settings) =>
  request('/api/v1/connectors/smtp', {
    method: 'PUT',
    body: JSON.stringify(settings),
  })

export const testSmtpSettings = (toEmail) =>
  request('/api/v1/connectors/smtp/test', {
    method: 'POST',
    body: JSON.stringify({ toEmail }),
  })

export const getApplicationSettings = () => request('/api/v1/settings')

export const updateApplicationSettings = (settings) =>
  request('/api/v1/settings', {
    method: 'PUT',
    body: JSON.stringify({ settings }),
  })

export const getConnectorStatus = ({ includeDeleted = false } = {}) =>
  request(`/api/v1/connectors/status${includeDeleted ? '?include_deleted=true' : ''}`)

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

export const updateConnectorMailbox = (mailboxId, payload) =>
  request(`/api/v1/connectors/mailboxes/${encodeURIComponent(mailboxId)}`, {
    method: 'PATCH',
    body: JSON.stringify(typeof payload === 'boolean' ? { enabled: payload } : payload),
  })

export const deleteConnectorMailbox = (mailboxId, { permanent = false } = {}) =>
  request(`/api/v1/connectors/mailboxes/${encodeURIComponent(mailboxId)}${permanent ? '?permanent=true' : ''}`, {
    method: 'DELETE',
  })

export const restoreConnectorMailbox = (mailboxId) =>
  request(`/api/v1/connectors/mailboxes/${encodeURIComponent(mailboxId)}/restore`, {
    method: 'POST',
  })

export const syncConnectorMailbox = (mailboxId) =>
  request(`/api/v1/connectors/mailboxes/${encodeURIComponent(mailboxId)}/sync`, {
    method: 'POST',
  })

export const getRbacCatalog = ({ includeDeleted = false } = {}) =>
  request(`/api/v1/rbac/catalog${includeDeleted ? '?include_deleted=true' : ''}`)

export const createRbacRole = (role) => request('/api/v1/rbac/roles', {
  method: 'POST',
  body: JSON.stringify(role),
})

export const updateRbacRole = (roleId, role) =>
  request(`/api/v1/rbac/roles/${encodeURIComponent(roleId)}`, {
    method: 'PATCH',
    body: JSON.stringify(role),
  })

export const deleteRbacRole = (roleId, { permanent = false } = {}) =>
  request(`/api/v1/rbac/roles/${encodeURIComponent(roleId)}${permanent ? '?permanent=true' : ''}`, {
    method: 'DELETE',
  })

export const restoreRbacRole = (roleId) =>
  request(`/api/v1/rbac/roles/${encodeURIComponent(roleId)}/restore`, {
    method: 'POST',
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

export const updateRbacPrincipal = (principalRowId, payload) =>
  request(`/api/v1/rbac/principals/${encodeURIComponent(principalRowId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })

export const deleteRbacPrincipal = (principalRowId, { permanent = false } = {}) =>
  request(`/api/v1/rbac/principals/${encodeURIComponent(principalRowId)}${permanent ? '?permanent=true' : ''}`, {
    method: 'DELETE',
  })

export const restoreRbacPrincipal = (principalRowId) =>
  request(`/api/v1/rbac/principals/${encodeURIComponent(principalRowId)}/restore`, {
    method: 'POST',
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

export const getMailboxGrants = ({ includeDeleted = false } = {}) =>
  request(`/api/v1/rbac/mailbox-grants${includeDeleted ? '?include_deleted=true' : ''}`)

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

export const deleteMailboxGrant = (grantId, { permanent = false } = {}) =>
  request(`/api/v1/rbac/mailbox-grants/${encodeURIComponent(grantId)}${permanent ? '?permanent=true' : ''}`, {
    method: 'DELETE',
  })

export const restoreMailboxGrant = (grantId) =>
  request(`/api/v1/rbac/mailbox-grants/${encodeURIComponent(grantId)}/restore`, {
    method: 'POST',
  })

export const createLocalUser = (user) =>
  request('/api/v1/auth/direct/users', {
    method: 'POST',
    body: JSON.stringify(user),
  })

export const getLocalUsers = ({ includeDeleted = false } = {}) =>
  request(`/api/v1/auth/direct/users${includeDeleted ? '?include_deleted=true' : ''}`)

export const updateLocalUser = (userId, payload) =>
  request(`/api/v1/auth/direct/users/${encodeURIComponent(userId)}`, {
    method: 'PATCH',
    body: JSON.stringify(payload),
  })

export const deleteLocalUser = (userId, { permanent = false } = {}) =>
  request(`/api/v1/auth/direct/users/${encodeURIComponent(userId)}${permanent ? '?permanent=true' : ''}`, {
    method: 'DELETE',
  })

export const restoreLocalUser = (userId) =>
  request(`/api/v1/auth/direct/users/${encodeURIComponent(userId)}/restore`, {
    method: 'POST',
  })

export const acknowledgeDelivery = (delivery) => request(`/api/v1/deliveries/${encodeURIComponent(delivery.id)}/ack`, {
  method: 'POST',
  headers: { 'Idempotency-Key': crypto.randomUUID() },
  body: JSON.stringify({ expectedVersion: delivery.version }),
})

export const reopenDelivery = (entry, reason) => request(`/api/v1/deliveries/${encodeURIComponent(entry.deliveryId)}/reopen`, {
  method: 'POST',
  body: JSON.stringify({ expectedVersion: entry.version, reason }),
})

export const deleteDelivery = (deliveryId, { permanent = false } = {}) =>
  request(`/api/v1/deliveries/${encodeURIComponent(deliveryId)}${permanent ? '?permanent=true' : ''}`, {
    method: 'DELETE',
  })
