import { useCallback, useEffect, useState } from 'react'
import {
  Activity, ArrowUpRight, Box, Check, CircleAlert, CircleHelp, Clock3,
  ExternalLink, FolderOpen, Layers3, LoaderCircle, Pencil, RefreshCw,
  Server, X,
} from 'lucide-react'
import toast from 'react-hot-toast'
import { toastAppError } from '../../app/errorNotifications.js'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import './ConfigurationPage.css'

function requestError(payload) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return 'Could not complete the server configuration request.'
}

function formatCheckedAt(value) {
  if (!value) return 'Not checked yet'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? 'Not checked yet'
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

function SwarmStatus({ server }) {
  if (server.status === 'active') return <span className="project-pool-swarm-status is-active"><Check size={13} aria-hidden="true" />Active</span>
  if (server.status === 'inactive') return <span className="project-pool-swarm-status is-inactive"><X size={13} aria-hidden="true" />Inactive</span>
  return <span className="project-pool-swarm-status is-unavailable"><CircleHelp size={13} aria-hidden="true" />Unavailable</span>
}

function SummaryMetric({ icon: Icon, label, value, detail, accent = false }) {
  return <article className={'project-pool-config-metric' + (accent ? ' is-accent' : '')}>
    <span className="project-pool-config-metric-icon"><Icon size={16} aria-hidden="true" /></span>
    <div className="project-pool-config-metric-copy">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{detail}</small>
    </div>
  </article>
}

export default function ProjectPoolConfigurationPage({ onSessionExpired, onNavigate }) {
  const [servers, setServers] = useState([])
  const [overview, setOverview] = useState({
    running_projects: [],
    running_project_count: 0,
    running_container_count: 0,
    tracked_project_count: 0,
    scan_unavailable_servers: [],
    checked_at: '',
  })
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [editingBuildServerId, setEditingBuildServerId] = useState(null)
  const [buildPathDraft, setBuildPathDraft] = useState('')
  const [savingBuildServerId, setSavingBuildServerId] = useState(null)

  const loadStatus = useCallback(async (signal) => {
    setLoading(true)
    try {
      const response = await fetch('/api/v1/project-pools/configuration/servers', {
        credentials: 'include', cache: 'no-store', signal,
      })
      const payload = await response.json().catch(() => ({}))
      if (response.status === 401) {
        onSessionExpired?.()
        throw new Error('Your Observer session expired. Sign in again to continue.')
      }
      if (!response.ok) throw new Error(requestError(payload))
      if (!signal?.aborted) {
        setServers(Array.isArray(payload.servers) ? payload.servers : [])
        setOverview({
          running_projects: Array.isArray(payload.running_projects) ? payload.running_projects : [],
          running_project_count: Number(payload.running_project_count) || 0,
          running_container_count: Number(payload.running_container_count) || 0,
          tracked_project_count: Number(payload.tracked_project_count) || 0,
          scan_unavailable_servers: Array.isArray(payload.scan_unavailable_servers) ? payload.scan_unavailable_servers : [],
          checked_at: payload.checked_at || '',
        })
        setLoadFailed(false)
      }
    } catch (error) {
      if (error.name !== 'AbortError') {
        setLoadFailed(true)
        toastAppError(error, 'Could not load server and project status.')
      }
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [onSessionExpired])

  function startEditingBuildPath(server) {
    setEditingBuildServerId(server.id)
    setBuildPathDraft(server.build_path || '')
  }

  async function saveBuildPath(event, server) {
    event.preventDefault()
    setSavingBuildServerId(server.id)
    try {
      const response = await fetch('/api/v1/project-pools/configuration/servers/' + server.id + '/build-path', {
        method: 'PUT', credentials: 'include', cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ build_path: buildPathDraft.trim() }),
      })
      const payload = await response.json().catch(() => ({}))
      if (response.status === 401) {
        onSessionExpired?.()
        throw new Error('Your Observer session expired. Sign in again to continue.')
      }
      if (!response.ok) throw new Error(requestError(payload))
      setServers((current) => current.map((item) => item.id === server.id ? { ...item, build_path: payload.build_path } : item))
      setEditingBuildServerId(null)
      setBuildPathDraft('')
      toast.success('Build location saved.')
    } catch (error) {
      toastAppError(error, 'Could not save this server build location.')
    } finally {
      setSavingBuildServerId(null)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    void loadStatus(controller.signal)
    return () => controller.abort()
  }, [loadStatus, refreshVersion])

  const runningProjects = overview.running_projects
  const activeSwarmCount = servers.filter((server) => server.status === 'active').length
  const configuredBuildPathCount = servers.filter((server) => Boolean(server.build_path)).length
  const scanUnavailableNames = overview.scan_unavailable_servers.map((server) => server.server_name)

  function manageProject(project) {
    if (!onNavigate) return
    const params = new URLSearchParams({ folder: project.public_id, name: project.project_name })
    onNavigate('/project-pools/projects/' + encodeURIComponent(project.public_id) + '/manage/environment?' + params.toString())
  }

  return <div className="server-page-frame command-center project-pool-configuration-page">
    <header className="page-heading project-pool-configuration-header">
      <div>
        <p className="project-pool-config-eyebrow">PROJECT POOLS</p>
        <h1>Configuration</h1>
      </div>
    </header>

    {loading && servers.length === 0
      ? <LoadingState className="command-empty-state" spinnerSize={20}>Loading configuration</LoadingState>
      : loadFailed && servers.length === 0
        ? <div className="project-pool-config-load-error" role="alert">
          <CircleAlert size={17} aria-hidden="true" />
          <span>Configuration status could not be loaded.</span>
          <button className="secondary-button compact" type="button" onClick={() => setRefreshVersion((value) => value + 1)}>
            <RefreshCw size={14} aria-hidden="true" />Try again
          </button>
        </div>
        : <>
        <section className="project-pool-config-overview" aria-labelledby="project-pool-overview-title">
          <div className="project-pool-config-overview-intro">
            <span className="project-pool-config-overview-mark"><Activity size={19} aria-hidden="true" /></span>
            <div>
              <p className="project-pool-config-overview-kicker">INFRASTRUCTURE OVERVIEW</p>
              <h2 id="project-pool-overview-title">Deployment at a glance</h2>
              <p>Live container checks across configured servers.</p>
            </div>
            <span className="project-pool-config-checked"><Clock3 size={12} aria-hidden="true" />{formatCheckedAt(overview.checked_at)}</span>
          </div>
          <div className="project-pool-config-metrics">
            <SummaryMetric icon={Activity} label="Running projects" value={overview.running_project_count} detail={'of ' + overview.tracked_project_count + ' tracked'} accent />
            <SummaryMetric icon={Box} label="Running containers" value={overview.running_container_count} detail="across active projects" />
            <SummaryMetric icon={Layers3} label="Swarm ready" value={activeSwarmCount + ' / ' + servers.length} detail="servers with active Swarm" />
            <SummaryMetric icon={FolderOpen} label="Build locations" value={configuredBuildPathCount + ' / ' + servers.length} detail="servers configured" />
          </div>
        </section>

        <div className="project-pool-config-main-grid">
          <section className="project-pool-config-panel project-pool-config-running" aria-labelledby="project-pool-running-title">
            <header className="project-pool-config-panel-heading">
              <div>
                <span className="project-pool-config-panel-icon is-running"><Activity size={16} aria-hidden="true" /></span>
                <div><h2 id="project-pool-running-title">Running projects</h2><p>Projects with at least one active container</p></div>
              </div>
              <span className="project-pool-config-count">{overview.running_project_count}</span>
            </header>
            {scanUnavailableNames.length > 0 && <div className="project-pool-config-scan-warning" role="status">
              <CircleAlert size={15} aria-hidden="true" />
              <span>Could not scan {scanUnavailableNames.join(', ')}. The running count may be incomplete.</span>
            </div>}
            {loading && runningProjects.length === 0
              ? <LoadingState className="project-pool-config-empty">Scanning running projects</LoadingState>
              : runningProjects.length === 0
                ? <div className="project-pool-config-empty">
                  <span><Activity size={20} aria-hidden="true" /></span>
                  <strong>{overview.tracked_project_count ? 'No running projects found' : 'No projects have been created yet'}</strong>
                  <small>{overview.tracked_project_count ? 'Tracked projects will appear here when their containers are running.' : 'Created projects and their live status will appear here.'}</small>
                </div>
                : <div className="project-pool-running-list">
                  {runningProjects.map((project) => <article className="project-pool-running-row" key={project.public_id}>
                    <div className="project-pool-running-project">
                      <span className="project-pool-running-project-icon"><Box size={16} aria-hidden="true" /></span>
                      <div>
                        <strong title={project.project_name}>{project.project_name}</strong>
                        {project.assigned_domain
                          ? <a href={'https://' + project.assigned_domain} target="_blank" rel="noreferrer" title={project.assigned_domain}>{project.assigned_domain}<ExternalLink size={11} aria-hidden="true" /></a>
                          : <small className="project-pool-running-no-domain">No domain assigned</small>}
                      </div>
                    </div>
                    <div className="project-pool-running-server">
                      <Server size={14} aria-hidden="true" />
                      <span><strong>{project.server_name}</strong><small>{project.server_address}</small></span>
                    </div>
                    <div className="project-pool-running-containers">
                      <span className="project-pool-running-state"><i aria-hidden="true" />{project.container_count} {project.container_count === 1 ? 'container' : 'containers'}</span>
                      <small title={project.containers.map((container) => container.name).join(', ')}>
                        {project.containers.slice(0, 2).map((container) => container.name).join(', ')}
                        {project.container_count > 2 ? ' +' + (project.container_count - 2) : ''}
                      </small>
                    </div>
                    <button className="icon-button project-pool-running-open" type="button" onClick={() => manageProject(project)} aria-label={'Manage ' + project.project_name} title="Manage project">
                      <ArrowUpRight size={16} aria-hidden="true" />
                    </button>
                  </article>)}
                </div>}
          </section>

          <section className="project-pool-config-panel project-pool-config-servers" aria-labelledby="project-pool-servers-title">
            <header className="project-pool-config-panel-heading">
              <div>
                <span className="project-pool-config-panel-icon"><Server size={16} aria-hidden="true" /></span>
                <div><h2 id="project-pool-servers-title">Server health</h2><p>Docker Swarm status by server</p></div>
              </div>
              <span className="project-pool-config-count">{servers.length}</span>
            </header>
            {loading && servers.length === 0
              ? <LoadingState className="project-pool-config-empty">Checking server status</LoadingState>
              : servers.length === 0
                ? <div className="project-pool-config-empty">
                  <span><Server size={20} aria-hidden="true" /></span>
                  <strong>No servers configured</strong>
                  <small>Add a server to review its deployment readiness.</small>
                </div>
                : <div className="project-pool-config-server-list" aria-busy={loading}>
                  {servers.map((server) => <article className="project-pool-config-server-row" key={server.id}>
                    <span className={'project-pool-config-server-icon' + (server.status === 'active' ? ' is-active' : '')}><Server size={15} aria-hidden="true" /></span>
                    <div className="project-pool-config-server-copy">
                      <strong>{server.name}</strong>
                      <small>{server.address}</small>
                      {server.status !== 'active' && <small className="project-pool-config-server-detail">{server.detail}</small>}
                    </div>
                    <SwarmStatus server={server} />
                  </article>)}
                </div>}
          </section>
        </div>

        <section className="project-pool-config-panel project-pool-config-build" aria-labelledby="project-pool-build-title">
          <header className="project-pool-config-panel-heading">
            <div>
              <span className="project-pool-config-panel-icon"><FolderOpen size={16} aria-hidden="true" /></span>
              <div><h2 id="project-pool-build-title">Project build locations</h2><p>Server directories where project source folders are stored</p></div>
            </div>
            <span className="project-pool-config-count">{configuredBuildPathCount} configured</span>
          </header>
          {loading && servers.length === 0
            ? <LoadingState className="project-pool-config-empty">Loading build locations</LoadingState>
            : servers.length === 0
              ? <div className="project-pool-config-empty">No servers are configured.</div>
              : <div className="project-pool-build-list" aria-busy={loading}>
                {servers.map((server) => <article className="project-pool-build-row" key={server.id}>
                  <div className="project-pool-build-server">
                    <span className="project-pool-build-server-icon"><Server size={15} aria-hidden="true" /></span>
                    <span><strong>{server.name}</strong><small>{server.address}</small></span>
                  </div>
                  {editingBuildServerId === server.id
                    ? <form className="project-pool-build-form" onSubmit={(event) => saveBuildPath(event, server)}>
                      <input autoFocus type="text" maxLength={1024} value={buildPathDraft} onChange={(event) => setBuildPathDraft(event.target.value)} placeholder="/opt/project-pools/build" aria-label={'Build location on ' + server.name} />
                      <button className="project-pool-build-action is-save" type="submit" disabled={savingBuildServerId === server.id} aria-label={'Save build location for ' + server.name} title="Save location">
                        {savingBuildServerId === server.id ? <LoaderCircle className="server-spin" size={14} /> : <Check size={14} />}
                      </button>
                      <button className="project-pool-build-action" type="button" onClick={() => { setEditingBuildServerId(null); setBuildPathDraft('') }} disabled={savingBuildServerId === server.id} aria-label="Cancel editing" title="Cancel"><X size={14} /></button>
                    </form>
                    : <div className="project-pool-build-location">
                      <code title={server.build_path || 'Not configured'}>{server.build_path || 'Not configured'}</code>
                      <button className="project-pool-build-action" type="button" onClick={() => startEditingBuildPath(server)} aria-label={'Edit build location for ' + server.name} title="Edit location"><Pencil size={14} /></button>
                    </div>}
                </article>)}
              </div>}
        </section>
      </>}
  </div>
}
