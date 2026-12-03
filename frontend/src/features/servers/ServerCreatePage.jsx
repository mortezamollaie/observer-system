import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, LoaderCircle, Plus, ShieldCheck } from 'lucide-react'
import toast from 'react-hot-toast'
import ServerSetupPanel from './ServerSetupPanel.jsx'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'

function detailFrom(payload, fallback) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return fallback
}

export default function ServerCreatePage({ user, onNavigate, onSessionExpired }) {
  const [form, setForm] = useState({ name: '', address: '', username: 'root', port: '22' })
  const [setup, setSetup] = useState(null)
  const [creating, setCreating] = useState(false)
  const [checking, setChecking] = useState(false)
  const [restoring, setRestoring] = useState(false)

  const request = useCallback(async (path, options = {}) => {
    const response = await fetch(path, {
      ...options,
      credentials: 'include',
      cache: 'no-store',
      headers: {
        ...(options.body ? { 'Content-Type': 'application/json' } : {}),
        ...options.headers,
      },
    })
    const payload = await response.json().catch(() => ({}))
    if (response.status === 401) {
      onSessionExpired()
      throw new Error('Your session has ended. Sign in again to continue.')
    }
    if (!response.ok) throw new Error(detailFrom(payload, 'Observer could not complete the request. Try again.'))
    return payload
  }, [onSessionExpired])

  const finishSetup = useCallback((result) => {
    if (result?.status === 'success') {
      window.sessionStorage.removeItem('observer-pending-server-setup')
      onNavigate('/servers')
    }
  }, [onNavigate])

  useEffect(() => {
    if (!user?.is_admin) return undefined
    const params = new URLSearchParams(window.location.search)
    const serverId = params.get('server_id') || window.sessionStorage.getItem('observer-pending-server-setup')
    if (!serverId) return undefined
    if (!/^\d+$/.test(serverId)) {
      toast.error('This server setup link is invalid. Start a new setup or return to the server list.')
      return undefined
    }
    if (!params.has('server_id')) {
      window.history.replaceState(window.history.state, '', `/servers/new?server_id=${serverId}`)
    }
    let active = true
    setRestoring(true)
    Promise.all([
      request(`/api/v1/servers/${serverId}`),
      request(`/api/v1/servers/${serverId}/ssh-public-key`),
    ])
      .then(async ([server, keyResult]) => {
        const connectionCheck = await request(`/api/v1/servers/${serverId}/verify-ssh`, { method: 'POST' })
        return {
          id: server.id,
          name: server.name,
          address: server.address,
          username: server.ssh_username,
          port: server.ssh_port,
          publicKey: keyResult.public_key,
          connectionCheck,
        }
      })
      .then((restoredSetup) => {
        if (!active) return
        setSetup(restoredSetup)
        finishSetup(restoredSetup.connectionCheck)
      })
      .catch((error) => {
        if (active) toast.error(error.message || 'Could not restore the SSH setup.')
      })
      .finally(() => {
        if (active) setRestoring(false)
      })
    return () => { active = false }
  }, [finishSetup, request, user?.is_admin])

  async function handleCreate(event) {
    event.preventDefault()
    setCreating(true)
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 30000)
    try {
      const result = await request('/api/v1/servers/managed', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({
          name: form.name.trim(),
          address: form.address.trim(),
          ssh_username: form.username.trim(),
          ssh_port: Number(form.port),
        }),
      })
      const nextSetup = {
        id: result.server.id,
        name: result.server.name,
        address: result.server.address,
        username: result.server.ssh_username,
        port: result.server.ssh_port,
        publicKey: result.public_key,
        connectionCheck: result.connection_check,
      }
      window.sessionStorage.setItem('observer-pending-server-setup', String(result.server.id))
      window.history.replaceState(window.history.state, '', `/servers/new?server_id=${result.server.id}`)
      setSetup(nextSetup)
      if (result.connection_check?.status === 'success') toast.success('Server created and connected.')
      else if (result.connection_check?.host_key_fingerprint && !result.connection_check?.host_key_trusted) toast('Server created. Verify the host fingerprint to continue.')
      else toast.success('Server created. Complete SSH setup to connect.')
      finishSetup(result.connection_check)
    } catch (error) {
      toast.error(error.name === 'AbortError'
        ? 'The setup request timed out. Refresh this page before trying again.'
        : error.message || 'Could not create the server.')
    } finally {
      clearTimeout(timeout)
      setCreating(false)
    }
  }

  async function checkConnection() {
    if (!setup) return
    setChecking(true)
    try {
      const connectionCheck = await request(`/api/v1/servers/${setup.id}/verify-ssh`, { method: 'POST' })
      setSetup((current) => ({ ...current, connectionCheck }))
      if (connectionCheck.status === 'success') toast.success('SSH connection verified.')
      else toast.error(connectionCheck.error_message || 'SSH connection check failed.')
      finishSetup(connectionCheck)
    } catch (error) {
      toast.error(error.message || 'Could not check the SSH connection.')
    } finally {
      setChecking(false)
    }
  }

  async function confirmFingerprint() {
    if (!setup?.connectionCheck?.host_key_fingerprint) return
    setChecking(true)
    try {
      const connectionCheck = await request(`/api/v1/servers/${setup.id}/trust-host-key`, {
        method: 'POST',
        body: JSON.stringify({ fingerprint: setup.connectionCheck.host_key_fingerprint }),
      })
      setSetup((current) => ({ ...current, connectionCheck }))
      if (connectionCheck.status === 'success') toast.success('Host fingerprint verified and SSH connected.')
      else if (connectionCheck.host_key_trusted) toast.success('Fingerprint verified. Add the Observer key to authorized_keys, then check the connection again.')
      else toast.error(connectionCheck.error_message || 'Could not verify the host fingerprint.')
      finishSetup(connectionCheck)
    } catch (error) {
      toast.error(error.message || 'Could not verify the host fingerprint.')
    } finally {
      setChecking(false)
    }
  }

  async function copySetupKey() {
    if (!setup) return
    try {
      await navigator.clipboard.writeText(setup.publicKey)
      toast.success('Public key copied to clipboard.')
    } catch {
      toast.error('Clipboard access is unavailable. Select and copy the key manually.')
    }
  }

  async function cancelSetup() {
    if (setup) {
      try {
        await request(`/api/v1/servers/${setup.id}/setup`, { method: 'DELETE' })
      } catch (error) {
        toast.error(error.message || 'Could not cancel server setup.')
        return
      }
    }
    window.sessionStorage.removeItem('observer-pending-server-setup')
    onNavigate('/servers')
  }

  const busy = creating || checking || restoring

  if (!user?.is_admin) {
    return (
      <div className="servers-page server-create-page">
        <section className="server-create-access-denied"><h1>Administrator access required</h1><p>Only administrators can add servers.</p></section>
        <button className="server-secondary-button" type="button" onClick={() => onNavigate('/servers')}>
          <ArrowLeft size={15} /> Back to servers
        </button>
      </div>
    )
  }

  return (
    <div className="servers-page server-create-page">
      <header className="servers-page-heading">
        <div>
          <h1 id="server-create-title">Add a server</h1>
        </div>
        <button className="server-secondary-button" type="button" onClick={cancelSetup} disabled={busy}>
          <ArrowLeft size={15} /> Back to servers
        </button>
      </header>

      {!setup && !restoring && (
        <section className="server-form-panel" aria-labelledby="server-create-form-title">
          <div className="server-form-heading">
            <div>
              <h2 id="server-create-form-title">Server connection</h2>
              <p>Observer will create a unique SSH key for this server.</p>
            </div>
            <ShieldCheck size={18} aria-hidden="true" />
          </div>
          <form className="server-form" onSubmit={handleCreate}>
            <label>
              <span>Server name</span>
              <input autoComplete="off" maxLength={160} placeholder="Production API" value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} required />
            </label>
            <label>
              <span>IP address</span>
              <input autoComplete="off" inputMode="text" maxLength={45} placeholder="203.0.113.10" value={form.address} onChange={(event) => setForm((current) => ({ ...current, address: event.target.value }))} required />
            </label>
            <label>
              <span>SSH username</span>
              <input autoComplete="username" maxLength={120} placeholder="root" value={form.username} onChange={(event) => setForm((current) => ({ ...current, username: event.target.value }))} required />
            </label>
            <label className="server-port-field">
              <span>SSH port</span>
              <input autoComplete="off" inputMode="numeric" maxLength={5} type="number" min="1" max="65535" value={form.port} onChange={(event) => setForm((current) => ({ ...current, port: event.target.value }))} required />
            </label>
            <div className="server-form-actions">
              <span className="server-form-security"><ShieldCheck size={15} />Global interval is set in Settings</span>
              <button className="server-primary-button" type="submit" disabled={busy || !form.name.trim() || !form.address.trim() || !form.username.trim() || !form.port}>
                {creating ? <LoaderCircle className="server-spin" size={16} /> : <Plus size={16} />}
                {creating ? 'Preparing SSH setup…' : 'Continue to SSH setup'}
              </button>
            </div>
          </form>
        </section>
      )}

      {restoring && <LoadingState className="server-create-loading" spinnerSize={17}>Restoring SSH setup</LoadingState>}

      {setup && (
        <ServerSetupPanel
          setup={setup}
          onDismiss={cancelSetup}
          onConfirmFingerprint={confirmFingerprint}
          onCheck={checkConnection}
          checking={checking}
          onCopy={copySetupKey}
        />
      )}
    </div>
  )
}
