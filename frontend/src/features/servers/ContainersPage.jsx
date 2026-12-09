import { useEffect, useMemo, useState } from 'react'
import { Box, ChevronLeft, ChevronRight, RefreshCw, ScrollText, Server, SquareTerminal, X } from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import { LoadingSpinner, LoadingState } from '../../components/ui/LoadingSpinner.jsx'

const PAGE_SIZE = 8
const POLL_INTERVAL_MS = 60_000

function getPageItems(currentPage, pageCount) {
  const pages = [...new Set([1, pageCount, currentPage - 1, currentPage, currentPage + 1])]
    .filter((page) => page >= 1 && page <= pageCount)
    .sort((first, second) => first - second)

  return pages.flatMap((page, index) => {
    const previousPage = pages[index - 1]
    return [
      ...(previousPage && page - previousPage > 1 ? [`gap-${previousPage}-${page}`] : []),
      page,
    ]
  })
}

function responseError(payload) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return 'Observer could not load container inventory. Try again.'
}

function formatDate(value) {
  if (!value) return 'Not synced yet'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Unknown'
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

function ContainerStatus({ state, status }) {
  const normalizedState = (state || '').toLowerCase()
  const tone = normalizedState === 'running' ? 'running' : ['exited', 'dead'].includes(normalizedState) ? 'stopped' : 'neutral'
  return <span className={`containers-status is-${tone}`} title={state || status || 'Unknown'}><i aria-hidden="true" />{status || state || 'Unknown'}</span>
}

export default function ContainersPage({ onNavigate, onSessionExpired }) {
  const [data, setData] = useState({ containers: [], servers: [], total: 0, page: 1, page_size: PAGE_SIZE, total_pages: 1 })
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reloadToken, setReloadToken] = useState(0)
  const [selectedServerId, setSelectedServerId] = useState('all')
  const [page, setPage] = useState(1)
  const [showRefreshModal, setShowRefreshModal] = useState(false)
  const [refreshServerId, setRefreshServerId] = useState('')
  const [refreshingServerId, setRefreshingServerId] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    const params = new URLSearchParams({ page: String(page), page_size: String(PAGE_SIZE) })
    if (selectedServerId !== 'all') params.set('server_id', selectedServerId)
    setLoading(true)
    setLoadError('')
    fetch(`/api/v1/containers?${params}`, { credentials: 'include', cache: 'no-store', signal: controller.signal })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}))
        if (response.status === 401) {
          onSessionExpired()
          throw new Error('Your session has ended. Sign in again to continue.')
        }
        if (!response.ok) throw new Error(responseError(payload))
        return payload
      })
      .then((payload) => {
        if (active) {
          setData(payload)
          if (payload.page !== page) setPage(payload.page)
        }
      })
      .catch((error) => {
        if (active && error.name !== 'AbortError') {
          setLoadError(error.message || 'Observer could not load container inventory.')
          toast.error(error.message || 'Observer could not load container inventory.', { id: 'containers-inventory-load-error' })
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
      controller.abort()
    }
  }, [page, reloadToken, selectedServerId, onSessionExpired])

  useEffect(() => {
    const interval = window.setInterval(() => setReloadToken((current) => current + 1), POLL_INTERVAL_MS)
    return () => window.clearInterval(interval)
  }, [])

  useEffect(() => {
    if (!showRefreshModal) return undefined
    const closeOnEscape = (event) => {
      if (event.key === 'Escape' && refreshingServerId === null) setShowRefreshModal(false)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [refreshingServerId, showRefreshModal])

  const serverOptions = useMemo(() => [
    { value: 'all', label: 'All servers' },
    ...data.servers.map((server) => ({ value: String(server.id), label: server.name, detail: server.address })),
  ], [data.servers])
  const refreshServerOptions = useMemo(() => data.servers.map((server) => ({
    value: String(server.id),
    label: server.name,
    detail: server.address,
  })), [data.servers])
  const selectedServer = data.servers.find((server) => String(server.id) === selectedServerId) || null
  const containers = data.containers
  const pageCount = data.total_pages || 1
  const pageItems = getPageItems(page, pageCount)
  const firstContainerIndex = data.total ? (data.page - 1) * PAGE_SIZE : 0

  async function refreshSelectedServer(event) {
    event.preventDefault()
    if (!refreshServerId || refreshingServerId !== null) return
    const serverId = Number(refreshServerId)
    setRefreshingServerId(serverId)
    try {
      const response = await fetch(`/api/v1/containers/servers/${serverId}/refresh`, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
      })
      const payload = await response.json().catch(() => ({}))
      if (response.status === 401) {
        onSessionExpired()
        throw new Error('Your session has ended. Sign in again to continue.')
      }
      if (!response.ok) throw new Error(responseError(payload))
      if (payload.sync_status === 'success') toast.success(`Container list refreshed · ${payload.container_count} found.`)
      else toast.error(payload.sync_error || 'Could not refresh containers from this server.')
      setShowRefreshModal(false)
      setReloadToken((current) => current + 1)
    } catch (error) {
      toast.error(error.message || 'Could not refresh containers from this server.')
    } finally {
      setRefreshingServerId(null)
    }
  }

  const emptyHeading = data.servers.length === 0
    ? 'No servers are available'
    : selectedServer?.sync_status === 'failed'
      ? 'Container inventory is unavailable'
      : selectedServer?.sync_status === 'success' || (!selectedServer && data.servers.every((server) => server.sync_status === 'success'))
        ? 'No containers found'
        : 'Waiting for the first inventory'
  const emptyDescription = data.servers.length === 0
    ? 'Add an SSH-monitored server to collect its Docker containers.'
    : selectedServer?.sync_status === 'failed'
      ? selectedServer.sync_error || 'Check the server SSH and Docker access, then refresh its inventory.'
      : selectedServer?.sync_status === 'success' || (!selectedServer && data.servers.every((server) => server.sync_status === 'success'))
        ? 'There are no containers in the latest Docker snapshot for this selection.'
        : 'The worker collects the initial Docker inventory when it next checks each server over SSH.'

  return (
    <div className="containers-page command-center">
      <section className="page-heading containers-heading">
        <div><h1>Containers</h1></div>
        <div className="command-heading-actions containers-actions">
          <div className="command-center-filter-select">
            <CustomSelect
              value={selectedServerId}
              onChange={(value) => { setSelectedServerId(value); setPage(1) }}
              options={serverOptions}
              ariaLabel="Filter containers by server"
              disabled={refreshingServerId !== null}
            />
          </div>
          <button
            className="secondary-button compact containers-refresh-button"
            type="button"
            onClick={() => { setRefreshServerId(''); setShowRefreshModal(true) }}
            disabled={!data.servers.length || refreshingServerId !== null}
            title="Choose a server and refresh its containers"
          >
            <RefreshCw size={15} />
            Refresh server
          </button>
        </div>
      </section>

      {selectedServer?.sync_status === 'failed' && (
        <div className="containers-sync-warning" role="status">
          <strong>Last refresh failed.</strong>
          <span>{selectedServer.sync_error || 'Check SSH and Docker access, then try again.'} Last successful sync: {formatDate(selectedServer.sync_last_success_at)}.</span>
        </div>
      )}
      {loadError && <button className="text-button" type="button" onClick={() => setReloadToken((current) => current + 1)}>Retry loading containers</button>}

      {loading ? (
        <LoadingState className="containers-empty-state" spinnerSize={22}>Loading containers</LoadingState>
      ) : loadError && data.servers.length === 0 ? (
        <div className="containers-empty-state"><Box size={22} aria-hidden="true" /><strong>No container data available</strong></div>
      ) : containers.length === 0 ? (
        <div className="containers-empty-state">
          <Box size={22} aria-hidden="true" />
          <strong>{emptyHeading}</strong>
          <span>{emptyDescription}</span>
        </div>
      ) : (
        <div className="containers-table-scroll" aria-busy={refreshingServerId !== null}>
          <table className="containers-table">
            <thead><tr><th scope="col">Container</th><th scope="col">Server</th><th scope="col">Image</th><th scope="col">Status</th><th scope="col">Actions</th></tr></thead>
            <tbody>{containers.map((container) => {
              const containerServer = data.servers.find((server) => server.id === container.server_id)
              const canViewLogs = containerServer?.can_view_logs
              const canOpenTerminal = containerServer?.can_open_terminal && (container.state || '').toLowerCase() === 'running'
              return <tr key={container.id}>
                <td><strong className="containers-name" title={container.name}>{container.name || 'Unnamed container'}</strong></td>
                <td><span className="containers-server-name"><Server size={13} aria-hidden="true" />{container.server_name}</span><small className="containers-server-address">{container.server_address}</small></td>
                <td className="containers-image-cell"><span className="containers-data-value" title={container.image}>{container.image || '—'}</span></td>
                <td><ContainerStatus state={container.state} status={container.status} /></td>
                <td className="containers-actions-cell"><div className="containers-row-actions">
                  <button className="containers-logs-button" type="button" disabled={!canViewLogs} onClick={() => onNavigate?.(`/containers/${container.server_id}/${encodeURIComponent(container.container_id)}/logs`)} aria-label={`View live logs for ${container.name || 'container'}`} title={canViewLogs ? 'View live container logs' : 'Container logs require the Maintainer role'}><ScrollText size={13} aria-hidden="true" /><span>Logs</span></button>
                  <button className="containers-logs-button" type="button" disabled={!canOpenTerminal} onClick={() => onNavigate?.(`/containers/${container.server_id}/${encodeURIComponent(container.container_id)}/terminal`)} aria-label={`Open terminal for ${container.name || 'container'}`} title={canOpenTerminal ? 'Open an interactive shell in this container' : (container.state || '').toLowerCase() === 'running' ? 'Container terminal requires the Maintainer role' : 'Start the container to open a terminal'}><SquareTerminal size={13} aria-hidden="true" /><span>Terminal</span></button>
                </div></td>
              </tr>
            })}</tbody>
          </table>
        </div>
      )}

      {!loading && !loadError && pageCount > 1 && <nav className="command-pagination" aria-label="Container pages">
        <span className="command-pagination-summary">Showing {firstContainerIndex + 1}–{Math.min(firstContainerIndex + PAGE_SIZE, data.total)} of {data.total} containers</span>
        <div className="command-pagination-controls">
          <button className="command-pagination-arrow" type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page <= 1} aria-label="Previous page" title="Previous page"><ChevronLeft size={16} /></button>
          {pageItems.map((item) => typeof item === 'number'
            ? <button className={`command-pagination-page ${item === page ? 'active' : ''}`} type="button" key={item} onClick={() => setPage(item)} aria-label={`Page ${item}`} aria-current={item === page ? 'page' : undefined}>{item}</button>
            : <span className="command-pagination-gap" key={item} aria-hidden="true">…</span>)}
          <button className="command-pagination-arrow" type="button" onClick={() => setPage((current) => Math.min(pageCount, current + 1))} disabled={page >= pageCount} aria-label="Next page" title="Next page"><ChevronRight size={16} /></button>
        </div>
      </nav>}

      {showRefreshModal && <div className="modal-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget && refreshingServerId === null) setShowRefreshModal(false) }}>
        <section className="confirm-modal containers-refresh-dialog" role="dialog" aria-modal="true" aria-labelledby="containers-refresh-title">
          <button className="icon-button modal-close" type="button" onClick={() => setShowRefreshModal(false)} disabled={refreshingServerId !== null} aria-label="Close refresh dialog"><X size={17} /></button>
          <p className="eyebrow">CONTAINERS</p>
          <h2 id="containers-refresh-title">Refresh containers</h2>
          <form onSubmit={refreshSelectedServer}>
            <div className="containers-refresh-server-field">
              <span>Server</span>
              <CustomSelect value={refreshServerId} onChange={setRefreshServerId} options={refreshServerOptions} placeholder="Select a server" ariaLabel="Select a server to refresh" disabled={refreshingServerId !== null} />
            </div>
            <div className="modal-actions">
              <button className="secondary-button" type="button" onClick={() => setShowRefreshModal(false)} disabled={refreshingServerId !== null}>Cancel</button>
              <button className="primary-button" type="submit" disabled={!refreshServerId || refreshingServerId !== null}>
                {refreshingServerId !== null && <LoadingSpinner size={14} />}
                {refreshingServerId !== null ? 'Refreshing…' : 'Start refresh'}
              </button>
            </div>
          </form>
        </section>
      </div>}
    </div>
  )
}
