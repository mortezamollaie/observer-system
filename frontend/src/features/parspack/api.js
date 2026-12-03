export async function parsPackDnsRequest(path, options = {}, onSessionExpired) {
  try {
    const response = await fetch(path, {
      credentials: 'include',
      cache: 'no-store',
      ...options,
      headers: { 'Content-Type': 'application/json', ...options.headers },
    })
    if (response.status === 401) {
      onSessionExpired?.()
      throw Object.assign(new Error('Your session has expired. Sign in again.'), { status: 401 })
    }
    if (response.status === 204) return null
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(payload.detail || 'The ParsPack DNS request could not be completed.')
    return payload
  } catch (error) {
    if (error.status === 401) throw error
    if (error instanceof TypeError) throw new Error('Could not reach Observer. Check your connection and try again.')
    throw error
  }
}
