import { useEffect, useRef, useState } from 'react'
import { Plus, RefreshCw } from 'lucide-react'
import toast from 'react-hot-toast'
import ServerSetupPanel from './ServerSetupPanel.jsx'
import ServersList from './ServersList.jsx'
import ServerDeleteDialog from './ServerDeleteDialog.jsx'
import ServerEditDialog from './ServerEditDialog.jsx'

const PAGE_SIZE = 8

function detailFrom(payload, fallback) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) {
    return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  }
  return fallback
}

function needsDockerAccessCheck(server) {
  if (server.docker_access_status === 'unknown') return true
  if (!server.docker_access_checked_at) return false
  const checkedAt = Date.parse(server.docker_access_checked_at)
  return Number.isFinite(checkedAt) && Date.now() - checkedAt >= 24 * 60 * 60 * 1000
}

export default function ServersPage({ user, onSessionExpired, onNavigate }) {
  const [page, setPage] = useState(1)
  const [reloadToken, setReloadToken] = useState(0)
  const [pageData, setPageData] = useState({ items: [], total: 0, page: 1, page_size: PAGE_SIZE })
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [setup, setSetup] = useState(null)
  const [setupBusy, setSetupBusy] = useState(false)
  const [editingServer, setEditingServer] = useState(null)
  const [savingEdit, setSavingEdit] = useState(false)
  const [deletingServer, setDeletingServer] = useState(null)
  const [deletingServerBusy, setDeletingServerBusy] = useState(false)
  const deleteCancelButton = useRef(null)
  const [checkingServerId, setCheckingServerId] = useState(null)
  const [openingKeyId, setOpeningKeyId] = useState(null)
  const [copiedServerId, setCopiedServerId] = useState(null)
  const [checkingDockerServerIds, setCheckingDockerServerIds] = useState(() => new Set())
  const dockerChecksInFlight = useRef(new Set())
  const requestSequence = useRef(0)
  const canCreate = Boolean(user?.is_admin)

  useEffect(() => {
    if (deletingServer) deleteCancelButton.current?.focus()
  }, [deletingServer])

  useEffect(() => {
    if (!deletingServer) return undefined
    function handleDeleteDialogKeyDown(event) {
      if (event.key === 'Escape' && !deletingServerBusy) setDeletingServer(null)
    }
    window.addEventListener('keydown', handleDeleteDialogKeyDown)
    return () => window.removeEventListener('keydown', handleDeleteDialogKeyDown)
  }, [deletingServer, deletingServerBusy])

  async function request(path, options = {}) {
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
  }

  async function checkDockerAccess(serverId, signal) {
    if (dockerChecksInFlight.current.has(serverId)) return null
    dockerChecksInFlight.current.add(serverId)
    setCheckingDockerServerIds((current) => new Set(current).add(serverId))
    try {
      const result = await request(`/api/v1/servers/${serverId}/docker-access-check`, { method: 'POST', signal })
      setPageData((current) => ({
        ...current,
        items: current.items.map((server) => server.id === result.id
          ? {
              ...server,
              docker_access_status: result.docker_access_status,
              ssh_sudo_available: result.sudo_available,
              docker_access_checked_at: result.checked_at,
            }
          : server),
      }))
      return result
    } catch (error) {
      if (error.name !== 'AbortError') console.warn('Could not check Docker access for server.', serverId)
      return null
    } finally {
      dockerChecksInFlight.current.delete(serverId)
      setCheckingDockerServerIds((current) => {
        const next = new Set(current)
        next.delete(serverId)
        return next
      })
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    const sequence = ++requestSequence.current
    setLoading(true)
    setLoadError('')
    request(`/api/v1/servers/page?page=${page}&page_size=${PAGE_SIZE}`, { signal: controller.signal })
      .then((data) => {
        if (requestSequence.current === sequence) {
          setPageData(data)
          if (canCreate) {
            data.items.filter(needsDockerAccessCheck).forEach((server) => {
              void checkDockerAccess(server.id, controller.signal)
            })
          }
        }
      })
      .catch((error) => {
        if (error.name !== 'AbortError' && requestSequence.current === sequence) {
          setLoadError(error.message)
          toast.error(error.message || 'Could not load servers.')
        }
      })
      .finally(() => {
        if (requestSequence.current === sequence) setLoading(false)
      })
    return () => controller.abort()
  }, [page, reloadToken, canCreate])

  async function refreshList() {
    if (page !== 1) setPage(1)
    else setReloadToken((token) => token + 1)
  }

  async function openKeySetup(server) {
    setOpeningKeyId(server.id)
    try {
      const keyResult = await request(`/api/v1/servers/${server.id}/ssh-public-key`)
      const connectionCheck = await request(`/api/v1/servers/${server.id}/verify-ssh`, { method: 'POST' })
      setSetup({
        id: server.id,
        name: server.name,
        address: server.address,
        username: server.ssh_username,
        port: server.ssh_port,
        publicKey: keyResult.public_key,
        connectionCheck,
      })
      return connectionCheck
    } catch (error) {
      toast.error(error.message || 'Could not open SSH setup.')
    } finally {
      setOpeningKeyId(null)
    }
  }

  async function checkConnection() {
    if (!setup) return
    setSetupBusy(true)
    try {
      const connectionCheck = await request(`/api/v1/servers/${setup.id}/verify-ssh`, { method: 'POST' })
      setSetup((current) => ({ ...current, connectionCheck }))
      if (connectionCheck.status === 'success') {
        toast.success('SSH connection verified.')
        await checkDockerAccess(setup.id)
      }
      else toast.error(connectionCheck.error_message || 'SSH connection check failed.')
      await refreshList()
    } catch (error) {
      toast.error(error.message || 'Could not check the SSH connection.')
    } finally {
      setSetupBusy(false)
    }
  }

  async function confirmFingerprint() {
    if (!setup?.connectionCheck?.host_key_fingerprint) return
    setSetupBusy(true)
    try {
      const connectionCheck = await request(`/api/v1/servers/${setup.id}/trust-host-key`, {
        method: 'POST',
        body: JSON.stringify({ fingerprint: setup.connectionCheck.host_key_fingerprint }),
      })
      setSetup((current) => ({ ...current, connectionCheck }))
      if (connectionCheck.status === 'success') {
        toast.success('Host fingerprint verified and SSH connected.')
        await checkDockerAccess(setup.id)
      }
      else if (connectionCheck.host_key_trusted) toast.success('Fingerprint verified. Add the Observer key to authorized_keys, then check the connection again.')
      else toast.error(connectionCheck.error_message || 'Could not verify the host fingerprint.')
      await refreshList()
    } catch (error) {
      toast.error(error.message || 'Could not verify the host fingerprint.')
    } finally {
      setSetupBusy(false)
    }
  }

  async function copyText(value) {
    try {
      await navigator.clipboard.writeText(value)
      toast.success('Public key copied to clipboard.')
    } catch {
      toast.error('Clipboard access is unavailable. Select and copy the key manually.')
    }
  }

  async function copySetupKey() {
    if (!setup) return
    await copyText(setup.publicKey)
  }

  async function checkRow(server) {
    setCheckingServerId(server.id)
    const connectionCheck = await openKeySetup(server)
    if (connectionCheck?.status === 'success') {
      toast.success('SSH connection verified.')
      await checkDockerAccess(server.id)
    }
    else if (connectionCheck?.host_key_fingerprint && !connectionCheck.host_key_trusted) toast('Verify the SSH host fingerprint to continue.')
    else if (connectionCheck) toast.error(connectionCheck.error_message || 'SSH connection check failed.')
    await refreshList()
    setCheckingServerId(null)
  }

  async function copyRowAddress(server) {
    try {
      await navigator.clipboard.writeText(server.address)
      setCopiedServerId(server.id)
      setTimeout(() => setCopiedServerId(null), 1400)
      toast.success('Server address copied to clipboard.')
    } catch {
      toast.error('Clipboard access is unavailable. Select and copy the address manually.')
    }
  }

  function beginEdit(server) {
    setEditingServer({
      id: server.id,
      name: server.name,
      address: server.address,
      description: server.description || '',
      environment: server.environment || '',
      owner: server.owner || '',
      tags: (server.tags || []).join(', '),
    })
  }

  async function saveServer(event) {
    event.preventDefault()
    if (!editingServer) return
    setSavingEdit(true)
    const existingServer = pageData.items.find((server) => server.id === editingServer.id)
    const addressChanged = existingServer?.address !== editingServer.address.trim()
    try {
      const updated = await request(`/api/v1/servers/${editingServer.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name: editingServer.name.trim(),
          address: editingServer.address.trim(),
          description: editingServer.description,
          environment: editingServer.environment,
          owner: editingServer.owner,
          tags: editingServer.tags.split(',').map((tag) => tag.trim()).filter(Boolean),
        }),
      })
      setPageData((current) => ({ ...current, items: current.items.map((server) => server.id === updated.id ? updated : server) }))
      setEditingServer(null)
      if (addressChanged) {
        toast.success('Server address updated. Verify the new host fingerprint to reconnect.')
        await openKeySetup(updated)
      } else {
        toast.success('Server details updated.')
      }
      await refreshList()
    } catch (error) {
      toast.error(error.message || 'Could not update server details.')
    } finally {
      setSavingEdit(false)
    }
  }

  async function deleteServer() {
    if (!deletingServer) return
    setDeletingServerBusy(true)
    try {
      await request(`/api/v1/servers/${deletingServer.id}`, { method: 'DELETE' })
      const deletedName = deletingServer.name
      setDeletingServer(null)
      toast.success(`“${deletedName}” was deleted.`)
      if (page > 1 && pageData.items.length === 1) setPage((current) => current - 1)
      else setReloadToken((token) => token + 1)
    } catch (error) {
      toast.error(error.message || 'Could not delete this server.')
    } finally {
      setDeletingServerBusy(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil(pageData.total / PAGE_SIZE))

  return (
    <div className="servers-page">
      <header className="servers-page-heading">
        <div>
          <h1 id="server-list-title">Servers</h1>
        </div>
        {canCreate && (
          <button className="server-primary-button" type="button" onClick={() => onNavigate('/servers/new')}>
            <Plus size={16} /> Add Server
          </button>
        )}
      </header>

      {loadError && <button className="server-secondary-button server-load-retry" type="button" onClick={() => setReloadToken((token) => token + 1)}><RefreshCw size={14} />Retry</button>}
      {setup && setup.publicKey && (
        <ServerSetupPanel
          setup={setup}
          onDismiss={() => setSetup(null)}
          onConfirmFingerprint={confirmFingerprint}
          onCheck={checkConnection}
          checking={setupBusy}
          onCopy={copySetupKey}
        />
      )}

      <ServersList
        pageData={pageData}
        page={page}
        pageSize={PAGE_SIZE}
        totalPages={totalPages}
        loading={loading}
        checkingDockerServerIds={checkingDockerServerIds}
        copiedServerId={copiedServerId}
        checkingServerId={checkingServerId}
        openingKeyId={openingKeyId}
        canCreate={canCreate}
        onPageChange={setPage}
        onCopyAddress={copyRowAddress}
        onBeginEdit={beginEdit}
        onOpenKeySetup={openKeySetup}
        onCheckRow={checkRow}
        onDelete={setDeletingServer}
      />

      <ServerDeleteDialog
        server={deletingServer}
        busy={deletingServerBusy}
        cancelButtonRef={deleteCancelButton}
        onClose={() => setDeletingServer(null)}
        onConfirm={deleteServer}
      />

      <ServerEditDialog
        server={editingServer}
        busy={savingEdit}
        onClose={() => setEditingServer(null)}
        onChange={setEditingServer}
        onSubmit={saveServer}
      />
    </div>
  )
}
