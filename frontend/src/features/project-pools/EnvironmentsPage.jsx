import { useEffect, useMemo, useState } from 'react'
import { ChevronLeft, ChevronRight, Clock3, ExternalLink, FileClock, Plus, RefreshCw, Search, Terminal as TerminalIcon, Trash2, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { toastAppError } from '../../app/errorNotifications.js'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import EnvironmentTerminalDialog from './EnvironmentTerminalDialog.jsx'
import './EnvironmentsPage.css'

const PAGE_SIZE = 10

async function request(path, options = {}, onSessionExpired) {
  const response = await fetch(path, {
    credentials: 'include',
    cache: 'no-store',
    ...options,
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
  })
  const payload = response.status === 204 ? {} : await response.json().catch(() => ({}))
  if (response.status === 401) {
    onSessionExpired?.()
    throw new Error('Your Observer session expired. Sign in again to continue.')
  }
  if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : 'The request could not be completed.')
  return payload
}

function shortDate(value) {
  if (!value) return '—'
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

function statusLabel(status) {
  return ({
    queued: 'Queued', preparing: 'Preparing', building: 'Building', starting: 'Starting', seeding: 'Seeding',
    ready: 'Ready', failed: 'Failed', cleanup_queued: 'Cleanup queued',
    deleting: 'Deleting', cleanup_failed: 'Cleanup failed', deleted: 'Deleted',
  })[status] || status
}

function pageItems(current, total) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  if (pages <= 5) return Array.from({ length: pages }, (_, index) => index + 1)
  const visible = new Set([1, pages, current, current - 1, current + 1].filter((page) => page >= 1 && page <= pages))
  return [...visible].sort((a, b) => a - b).flatMap((page, index, all) => index && page - all[index - 1] > 1 ? ['gap-' + page, page] : [page])
}

export default function ProjectPoolEnvironmentsPage({ onNavigate, onSessionExpired }) {
  const [options, setOptions] = useState({ projects: [], servers: [], domains: [] })
  const [items, setItems] = useState([])
  const [total, setTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [loading, setLoading] = useState(true)
  const [optionsLoading, setOptionsLoading] = useState(true)
  const [reload, setReload] = useState(0)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [form, setForm] = useState({ project_id: '', server_id: '', domain_id: '', branch: 'main', ttl_minutes: 480 })
  const [selectedProfile, setSelectedProfile] = useState(null)
  const [saving, setSaving] = useState(false)
  const [pendingDelete, setPendingDelete] = useState(null)
  const [busyId, setBusyId] = useState(null)
  const [eventsFor, setEventsFor] = useState(null)
  const [events, setEvents] = useState([])
  const [eventsLoading, setEventsLoading] = useState(false)
  const [terminalEnvironment, setTerminalEnvironment] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    request('/api/v1/project-pools/environments/options', { signal: controller.signal }, onSessionExpired)
      .then((value) => { if (!controller.signal.aborted) setOptions(value) })
      .catch((error) => { if (!controller.signal.aborted) toastAppError(error, 'Could not load environment options.') })
      .finally(() => { if (!controller.signal.aborted) setOptionsLoading(false) })
    return () => controller.abort()
  }, [onSessionExpired, reload])

  useEffect(() => {
    const timer = window.setTimeout(() => { setQuery(search.trim()); setPage(1) }, 250)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    const controller = new AbortController()
    const load = () => {
      const params = new URLSearchParams({ page: String(page), page_size: String(PAGE_SIZE), search: query })
      request('/api/v1/project-pools/environments/page?' + params, { signal: controller.signal }, onSessionExpired)
        .then((value) => { if (!controller.signal.aborted) { setItems(value.items || []); setTotal(value.total || 0) } })
        .catch((error) => { if (!controller.signal.aborted) toastAppError(error, 'Could not load environments.') })
        .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    }
    setLoading(true)
    load()
    const interval = window.setInterval(load, 5000)
    return () => { controller.abort(); window.clearInterval(interval) }
  }, [page, query, reload, onSessionExpired])

  const availableServers = options.servers.filter((server) => server.ssh_ready && server.host_key_trusted)
  const availableDomains = options.domains.filter((domain) => String(domain.server_id) === String(form.server_id) && domain.binding_status === 'bound')

  useEffect(() => {
    const project = options.projects.find((item) => String(item.id) === String(form.project_id))
    setSelectedProfile(project || null)
    if (project?.default_ttl_minutes) setForm((current) => ({ ...current, ttl_minutes: project.default_ttl_minutes }))
  }, [form.project_id, options.projects])

  function openCreate() {
    setForm({ project_id: '', server_id: '', domain_id: '', branch: 'main', ttl_minutes: 480 })
    setSelectedProfile(null)
    setDialogOpen(true)
  }

  async function createEnvironment(event) {
    event.preventDefault()
    if (!form.project_id || !form.server_id || !form.domain_id || !form.branch.trim()) {
      toast.error('Choose a configured project, server, and bound domain, then enter a branch.')
      return
    }
    setSaving(true)
    try {
      await request('/api/v1/project-pools/environments', {
        method: 'POST',
        body: JSON.stringify({
          project_id: Number(form.project_id),
          server_id: Number(form.server_id),
          domain_id: Number(form.domain_id),
          branch: form.branch.trim(),
          ttl_minutes: Number(form.ttl_minutes),
          idempotency_key: crypto.randomUUID(),
        }),
      }, onSessionExpired)
      setDialogOpen(false)
      setPage(1)
      setReload((value) => value + 1)
      toast.success('Environment request queued.')
    } catch (error) {
      toastAppError(error, 'Could not start this environment.')
    } finally {
      setSaving(false)
    }
  }

  async function deleteEnvironment() {
    if (!pendingDelete) return
    setBusyId(pendingDelete.id)
    try {
      await request('/api/v1/project-pools/environments/' + pendingDelete.id, { method: 'DELETE' }, onSessionExpired)
      setPendingDelete(null)
      setReload((value) => value + 1)
      toast.success('Environment cleanup queued.')
    } catch (error) {
      toastAppError(error, 'Could not stop this environment.')
    } finally {
      setBusyId(null)
    }
  }

  async function retryEnvironment(environment) {
    setBusyId(environment.id)
    try {
      await request('/api/v1/project-pools/environments/' + environment.id + '/retry', { method: 'POST' }, onSessionExpired)
      setReload((value) => value + 1)
      toast.success('Environment operation queued again.')
    } catch (error) {
      toastAppError(error, 'Could not retry this environment.')
    } finally {
      setBusyId(null)
    }
  }

  async function showEvents(environment) {
    setEventsFor(environment)
    setEventsLoading(true)
    try {
      const rows = await request('/api/v1/project-pools/environments/' + environment.id + '/events', {}, onSessionExpired)
      setEvents(rows)
    } catch (error) {
      toastAppError(error, 'Could not load environment activity.')
      setEvents([])
    } finally {
      setEventsLoading(false)
    }
  }

  const projectOptions = useMemo(() => [
    { value: '', label: optionsLoading ? 'Loading projects…' : 'Select a project', disabled: true },
    ...options.projects.map((project) => ({
      value: String(project.id),
      label: project.title + (project.configured ? '' : ' · profile required'),
      detail: project.repository_title,
      disabled: !project.configured,
    })),
  ], [options.projects, optionsLoading])

  const serverOptions = [
    { value: '', label: 'Select a server', disabled: true },
    ...availableServers.map((server) => ({ value: String(server.id), label: server.name, detail: server.address })),
  ]
  const domainOptions = [
    { value: '', label: form.server_id ? 'Select a bound domain' : 'Choose a server first', disabled: true },
    ...availableDomains.map((domain) => ({ value: String(domain.id), label: domain.domain, detail: domain.title })),
  ]
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  const first = total ? (page - 1) * PAGE_SIZE + 1 : 0
  const last = Math.min(page * PAGE_SIZE, total)

  return <div className="server-page-frame command-center project-pool-environments-page">
    <section className="page-heading">
      <div><h1>Environments</h1></div>
      <div className="project-pool-environments-actions">
        <label className="project-pool-environments-search"><Search size={15} aria-hidden="true" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search project, branch, or domain" aria-label="Search environments" />{search && <button type="button" onClick={() => setSearch('')} aria-label="Clear search"><X size={14} /></button>}</label>
        <button className="primary-button compact" type="button" onClick={openCreate} disabled={optionsLoading}><Plus size={15} aria-hidden="true" /> Create environment</button>
      </div>
    </section>

    <section className="project-pool-environments-panel" aria-label="Development environments">
      <div className="project-pool-environments-table-wrap" aria-busy={loading}>
        <table className="project-pool-environments-table">
          <thead><tr><th>Project</th><th>Branch / commit</th><th>Preview domain</th><th>Server</th><th>Status</th><th>Expires</th><th>Operation</th></tr></thead>
          <tbody>
            {loading && <tr><td colSpan="7"><LoadingState className="project-pool-environments-loading">Loading environments</LoadingState></td></tr>}
            {!loading && items.map((environment) => <tr key={environment.id}>
              <td><strong>{environment.project_title}</strong></td>
              <td><span>{environment.branch}</span><small>{environment.commit_sha ? environment.commit_sha.slice(0, 12) : 'Commit pending'}</small></td>
              <td>{environment.ready_url ? <a href={environment.ready_url} target="_blank" rel="noreferrer">{environment.domain}<ExternalLink size={12} /></a> : environment.domain}</td>
              <td>{environment.server_name}</td>
              <td><span className={'environment-status environment-status-' + environment.status}><i />{statusLabel(environment.status)}</span>{environment.last_error && <small className="environment-error" title={environment.last_error}>{environment.last_error}</small>}</td>
              <td>{environment.expires_at ? <><Clock3 size={12} aria-hidden="true" /> {shortDate(environment.expires_at)}</> : '—'}</td>
              <td className="project-pool-environment-operation">
                <button className="icon-button" type="button" onClick={() => showEvents(environment)} title="View activity" aria-label={'View activity for ' + environment.project_title}><FileClock size={14} /></button>
                {environment.status === 'ready' && <button className="icon-button" type="button" onClick={() => setTerminalEnvironment(environment)} title="Open environment terminal" aria-label={'Open terminal for ' + environment.project_title}><TerminalIcon size={14} /></button>}
                {['failed', 'cleanup_failed'].includes(environment.status) && <button className="icon-button" type="button" onClick={() => retryEnvironment(environment)} disabled={busyId === environment.id} title="Retry" aria-label="Retry environment operation"><RefreshCw size={14} /></button>}
                {!['deleted', 'deleting', 'cleanup_queued'].includes(environment.status) && <button className="icon-button is-destructive" type="button" onClick={() => setPendingDelete(environment)} disabled={busyId === environment.id} title="Stop environment" aria-label="Stop environment"><Trash2 size={14} /></button>}
              </td>
            </tr>)}
            {!loading && items.length === 0 && <tr><td className="project-pool-environments-empty" colSpan="7">{query ? 'No environments match this search.' : 'No development environments have been started yet.'}</td></tr>}
          </tbody>
        </table>
      </div>
      {!loading && total > PAGE_SIZE && <nav className="command-pagination project-pool-environments-pagination" aria-label="Environment pages">
        <span className="command-pagination-summary">Showing {first}–{last} of {total}</span><div className="command-pagination-controls">
          <button className="command-pagination-arrow" type="button" onClick={() => setPage((value) => Math.max(1, value - 1))} disabled={page <= 1} aria-label="Previous page"><ChevronLeft size={16} /></button>
          {pageItems(page, total).map((item) => typeof item === 'number' ? <button className={'command-pagination-page ' + (item === page ? 'active' : '')} type="button" key={item} onClick={() => setPage(item)} aria-current={item === page ? 'page' : undefined}>{item}</button> : <span className="command-pagination-gap" key={item}>…</span>)}
          <button className="command-pagination-arrow" type="button" onClick={() => setPage((value) => Math.min(totalPages, value + 1))} disabled={page >= totalPages} aria-label="Next page"><ChevronRight size={16} /></button>
        </div>
      </nav>}
    </section>

    {dialogOpen && <div className="project-pool-project-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setDialogOpen(false) }}>
      <section className="project-pool-profile-modal project-pool-environment-dialog" role="dialog" aria-modal="true" aria-labelledby="create-environment-title">
        <button className="icon-button project-pool-project-modal-close" type="button" onClick={() => setDialogOpen(false)} disabled={saving} aria-label="Close create environment"><X size={17} /></button>
        <h2 id="create-environment-title">Create development environment</h2>
        <p className="project-pool-profile-intro">Observer clones the selected branch, builds its Dockerfile, creates a private database, then routes the domain through host Nginx and requests HTTPS with Certbot.</p>
        <form onSubmit={createEnvironment}>
          <label>Project<CustomSelect className="project-pool-project-select" value={String(form.project_id)} onChange={(project_id) => setForm((current) => ({ ...current, project_id }))} options={projectOptions} ariaLabel="Choose a configured project" disabled={optionsLoading} /></label>
          {options.projects.some((project) => !project.configured) && <p className="project-pool-environment-hint"><button type="button" onClick={() => { setDialogOpen(false); onNavigate('/project-pools/projects') }}>Project profiles need a repository Dockerfile path. Configure them in Projects.</button></p>}
          <label>Server<CustomSelect className="project-pool-project-select" value={String(form.server_id)} onChange={(server_id) => setForm((current) => ({ ...current, server_id, domain_id: '' }))} options={serverOptions} ariaLabel="Choose a server" disabled={optionsLoading || availableServers.length === 0} /></label>
          {options.servers.length > 0 && availableServers.length === 0 && <p className="project-pool-environment-hint">A server needs an SSH key and a verified host key before it can run environments.</p>}
          <label>Preview domain<CustomSelect className="project-pool-project-select" value={String(form.domain_id)} onChange={(domain_id) => setForm((current) => ({ ...current, domain_id }))} options={domainOptions} ariaLabel="Choose a bound preview domain" disabled={!form.server_id || availableDomains.length === 0} /></label>
          {form.server_id && availableDomains.length === 0 && <p className="project-pool-environment-hint">No active, unused domain currently points to this server.</p>}
          <div className="project-pool-environment-form-row">
            <label>Git branch<input required maxLength={255} value={form.branch} onChange={(event) => setForm((current) => ({ ...current, branch: event.target.value }))} placeholder="main" /></label>
            <label>Lifetime · minutes<input type="number" min="15" max={selectedProfile?.max_ttl_minutes || 10080} required value={form.ttl_minutes} onChange={(event) => setForm((current) => ({ ...current, ttl_minutes: event.target.value }))} /></label>
          </div>
          <p className="project-pool-environment-hint">A maximum of two environments can be active for your account at once. Domain DNS and Swarm readiness are checked when you submit.</p>
          <div className="project-pool-project-form-actions"><button className="secondary-button" type="button" onClick={() => setDialogOpen(false)} disabled={saving}>Cancel</button><button className="primary-button" type="submit" disabled={saving || optionsLoading || !selectedProfile?.configured}>{saving ? 'Queueing…' : 'Create environment'}</button></div>
        </form>
      </section>
    </div>}

    {eventsFor && <div className="project-pool-project-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setEventsFor(null) }}>
      <section className="project-pool-profile-modal project-pool-events-dialog" role="dialog" aria-modal="true" aria-labelledby="environment-events-title">
        <button className="icon-button project-pool-project-modal-close" type="button" onClick={() => setEventsFor(null)} aria-label="Close environment activity"><X size={17} /></button>
        <h2 id="environment-events-title">{'Environment activity · ' + eventsFor.domain}</h2>
        {eventsLoading ? <LoadingState>Loading activity</LoadingState> : events.length ? <ol className="project-pool-environment-events">
          {events.map((event) => <li key={event.id}><span className={'environment-status environment-status-' + event.status}>{statusLabel(event.status)}</span><time>{shortDate(event.created_at)}</time><p>{event.message}</p></li>)}
        </ol> : <p>No activity has been recorded.</p>}
      </section>
    </div>}

    {terminalEnvironment && <EnvironmentTerminalDialog environment={terminalEnvironment} onClose={() => setTerminalEnvironment(null)} onSessionExpired={onSessionExpired} />}

    {pendingDelete && <ConfirmDialog title="Stop environment?" description={<>Observer will remove the application, private database, workspace, network, and release the <strong>{pendingDelete.domain}</strong> lease.</>} confirmLabel={busyId === pendingDelete.id ? 'Queueing cleanup…' : 'Stop environment'} destructive busy={busyId === pendingDelete.id} onCancel={() => setPendingDelete(null)} onConfirm={deleteEnvironment} />}
  </div>
}
