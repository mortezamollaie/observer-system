import { useEffect, useRef } from 'react'
import { Check, ChevronLeft, ChevronRight, Clock3, Copy, KeyRound, LoaderCircle, Pencil, RefreshCw, Server, Trash2 } from 'lucide-react'
import { LoadingSpinner, LoadingState } from '../../components/ui/LoadingSpinner.jsx'

function formatDate(value) {
  if (!value) return 'Never'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Unknown'
  return new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

function formatEndpoint(server) {
  const address = server.address.includes(':') ? `[${server.address}]` : server.address
  return `${address}:${server.ssh_port}`
}

function ConnectionStatus({ status, stale }) {
  // A stale result means no check finished recently, so the last "success" may be outdated.
  if (status === 'success' && stale) return <span className="server-status server-status-warning" title="No check finished within two check intervals; the monitoring worker may be stopped."><i />Stale check</span>
  if (status === 'success') return <span className="server-status server-status-success"><i />Connected</span>
  if (status === 'failed') return <span className="server-status server-status-failed"><i />Connection failed</span>
  return <span className="server-status server-status-pending"><i />Not checked</span>
}

function DockerAccessCell({ server, checking }) {
  const sudoCheckbox = useRef(null)
  const sudoKnown = typeof server.ssh_sudo_available === 'boolean'
  let accessLabel = 'Not checked'
  if (checking) accessLabel = <><LoadingSpinner size={13} /><span className="server-visually-hidden">Checking Docker access</span></>
  else if (server.docker_access_status === 'direct') accessLabel = 'docker ps: direct'
  else if (server.docker_access_status === 'sudo') accessLabel = 'docker ps: via sudo'
  else if (server.docker_access_status === 'unavailable') accessLabel = 'Docker unavailable'
  else if (server.docker_access_status === 'ssh-unavailable') accessLabel = 'SSH key unavailable'
  else if (server.docker_access_status === 'ssh-failed') accessLabel = 'SSH check failed'
  else if (server.docker_access_status === 'unverified') accessLabel = 'Verify SSH host key'

  useEffect(() => {
    if (sudoCheckbox.current) sudoCheckbox.current.indeterminate = !sudoKnown
  }, [sudoKnown])

  return (
    <div className="server-docker-access" title="Checks whether docker ps works directly or through passwordless sudo.">
      <label className="server-sudo-checkbox">
        <input
          ref={sudoCheckbox}
          type="checkbox"
          checked={server.ssh_sudo_available === true}
          disabled
          readOnly
          aria-label={sudoKnown ? `Passwordless sudo ${server.ssh_sudo_available ? 'available' : 'unavailable'}` : 'Passwordless sudo not verified'}
        />
        <span>sudo</span>
      </label>
      <span className="server-docker-access-label">{accessLabel}</span>
    </div>
  )
}

export default function ServersList({
  pageData,
  page,
  pageSize,
  totalPages,
  loading,
  checkingDockerServerIds,
  copiedServerId,
  checkingServerId,
  openingKeyId,
  canCreate,
  onPageChange,
  onCopyAddress,
  onBeginEdit,
  onOpenKeySetup,
  onCheckRow,
  onDelete,
}) {
  return (
    <section className="server-list-section" aria-labelledby="server-list-title">
      <div className="server-table-scroll" aria-busy={loading}>
        <table className="server-table">
          <thead>
            <tr>
              <th scope="col">Server</th>
              <th scope="col">Address</th>
              <th scope="col">Interval</th>
              <th scope="col">Last connection</th>
              <th scope="col">Status</th>
              <th scope="col" title="Checks whether docker ps works directly or through passwordless sudo.">Docker access</th>
              <th scope="col"><span className="server-visually-hidden">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {loading && <tr className="server-table-loading"><td colSpan="7"><LoadingState className="server-table-loading-content" spinnerSize={19}>Loading servers</LoadingState></td></tr>}
            {!loading && pageData.items.map((server) => (
              <tr key={server.id}>
                <td>
                  <div className="server-name-cell">
                    <span className="server-row-icon"><Server size={15} /></span>
                    <span><strong>{server.name}</strong><small>{server.ssh_username} · SSH</small></span>
                  </div>
                </td>
                <td>
                  <button className="server-address-button" type="button" onClick={() => onCopyAddress(server)} title="Copy IP address">
                    <span>{formatEndpoint(server)}</span>
                    {copiedServerId === server.id ? <Check size={13} /> : <Copy size={13} />}
                  </button>
                </td>
                <td>{server.ssh_check_interval_minutes} min</td>
                <td><span className="server-last-seen"><Clock3 size={14} />{formatDate(server.last_ssh_checked_at)}</span></td>
                <td><ConnectionStatus status={server.last_ssh_status} stale={server.is_stale} /></td>
                <td><DockerAccessCell server={server} checking={checkingDockerServerIds.has(server.id)} /></td>
                <td>
                  <div className="server-row-actions">
                    <button className="server-row-button" type="button" onClick={() => onBeginEdit(server)} disabled={!canCreate} title="Edit server details">
                      <Pencil size={14} />
                      <span>Edit</span>
                    </button>
                    <button className="server-row-button" type="button" onClick={() => onOpenKeySetup(server)} disabled={!canCreate || openingKeyId === server.id} title="SSH key setup">
                      {openingKeyId === server.id ? <LoaderCircle className="server-spin" size={15} /> : <KeyRound size={15} />}
                      <span>SSH key</span>
                    </button>
                    <button className="server-row-button server-row-check" type="button" onClick={() => onCheckRow(server)} disabled={!canCreate || checkingServerId === server.id} title="Check SSH connection">
                      {checkingServerId === server.id ? <LoaderCircle className="server-spin" size={15} /> : <RefreshCw size={15} />}
                      <span>Check</span>
                    </button>
                    <button className="server-row-button server-row-delete" type="button" onClick={() => onDelete(server)} disabled={!canCreate} title="Delete server">
                      <Trash2 size={14} />
                      <span>Delete</span>
                    </button>
                  </div>
                </td>
              </tr>
            ))}
            {!loading && pageData.items.length === 0 && <tr className="server-table-blank-row" aria-hidden="true"><td colSpan="7" /></tr>}
          </tbody>
        </table>
      </div>
      {!loading && pageData.total > pageSize && (
        <nav className="server-pagination" aria-label="Server list pages">
          <span>Page {page} of {totalPages}</span>
          <div>
            <button className="server-page-button" type="button" onClick={() => onPageChange((current) => Math.max(1, current - 1))} disabled={page <= 1} aria-label="Previous page"><ChevronLeft size={17} /></button>
            <button className="server-page-button" type="button" onClick={() => onPageChange((current) => Math.min(totalPages, current + 1))} disabled={page >= totalPages} aria-label="Next page"><ChevronRight size={17} /></button>
          </div>
        </nav>
      )}
    </section>
  )
}
