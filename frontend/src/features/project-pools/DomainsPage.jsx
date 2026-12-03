import { useEffect, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Globe2, LoaderCircle, Pencil, Plus, RefreshCw, Search, Trash2, Unlink, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { toastAppError } from '../../app/errorNotifications.js'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import './DomainsPage.css'

const PAGE_SIZE = 10

function errorMessage(payload, fallback) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return fallback
}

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
  if (!response.ok) throw new Error(errorMessage(payload, 'The request could not be completed.'))
  return payload
}

function pageItems(current, total) {
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE))
  if (pages <= 5) return Array.from({ length: pages }, (_, index) => index + 1)
  const visible = new Set([1, pages, current, current - 1, current + 1].filter((page) => page >= 1 && page <= pages))
  return [...visible].sort((a, b) => a - b).flatMap((page, index, all) => index && page - all[index - 1] > 1 ? [`gap-${page}`, page] : [page])
}

function bindingLabel(status) {
  return ({
    bound: 'Bound',
    not_bound: 'IP mismatch',
    dns_error: 'DNS lookup failed',
    server_unavailable: 'Server unavailable',
    unchecked: 'Not checked',
  })[status] || 'Not checked'
}

export default function ProjectPoolDomainsPage({ onSessionExpired }) {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [reloadToken, setReloadToken] = useState(0)
  const [data, setData] = useState({ items: [], total: 0 })
  const [servers, setServers] = useState([])
  const [serversLoading, setServersLoading] = useState(true)
  const [serversError, setServersError] = useState('')
  const [serversReload, setServersReload] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState({ title: '', domain: '', server_id: '', is_active: true, is_consumed: false })
  const [saving, setSaving] = useState(false)
  const [checkingDomainId, setCheckingDomainId] = useState(null)
  const [pendingDelete, setPendingDelete] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [pendingRelease, setPendingRelease] = useState(null)
  const [releasing, setReleasing] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    request('/api/v1/project-pools/domains/servers', { signal: controller.signal }, onSessionExpired)
      .then((payload) => { if (!controller.signal.aborted) setServers(Array.isArray(payload) ? payload : []) })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setServersError('failed')
          toastAppError(error, 'Could not load servers.')
        }
      })
      .finally(() => { if (!controller.signal.aborted) setServersLoading(false) })
    return () => controller.abort()
  }, [onSessionExpired, serversReload])

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setQuery(search.trim())
      setPage(1)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [search])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setLoadError('')
    const params = new URLSearchParams({ page: String(page), page_size: String(PAGE_SIZE), search: query })
    request(`/api/v1/project-pools/domains/page?${params}`, { signal: controller.signal }, onSessionExpired)
      .then((payload) => { if (!controller.signal.aborted) setData(payload) })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setLoadError('failed')
          toastAppError(error, 'Could not load domains.')
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [page, query, reloadToken, onSessionExpired])

  function openCreate() {
    setEditing(null)
    setForm({ title: '', domain: '', server_id: servers[0]?.id ?? '', is_active: true, is_consumed: false })
  }

  function openEdit(domain) {
    setEditing(domain)
    setForm({ title: domain.title, domain: domain.domain, server_id: domain.server_id ?? '', is_active: domain.is_active, is_consumed: domain.is_consumed })
  }

  function closeForm() {
    if (saving) return
    setEditing(false)
    setForm({ title: '', domain: '', server_id: '', is_active: true, is_consumed: false })
  }

  async function saveDomain(event) {
    event.preventDefault()
    const title = form.title.trim()
    const domain = form.domain.trim()
    if (!title || !domain || !form.server_id) {
      toast.error('Enter a title and domain, then select a server.')
      return
    }
    const previousDomain = editing && data.items.find((item) => item.id === editing.id)
    const needsImmediateCheck = !editing || previousDomain?.domain !== domain || previousDomain?.server_id !== Number(form.server_id)
    setSaving(true)
    try {
      const isEditing = Boolean(editing)
      await request(isEditing
        ? `/api/v1/project-pools/domains/${editing.id}`
        : '/api/v1/project-pools/domains', {
          method: isEditing ? 'PUT' : 'POST',
          body: JSON.stringify({ ...form, title, domain, server_id: Number(form.server_id) }),
        }, onSessionExpired)
      setEditing(false)
      setForm({ title: '', domain: '', server_id: '', is_active: true, is_consumed: false })
      setPage(1)
      setReloadToken((token) => token + 1)
      toast.success(needsImmediateCheck ? 'Domain saved and DNS binding checked.' : 'Domain updated.')
    } catch (error) {
      toastAppError(error, 'Could not save this domain.')
    } finally {
      setSaving(false)
    }
  }

  async function checkBinding(domain) {
    setCheckingDomainId(domain.id)
    try {
      const updated = await request(`/api/v1/project-pools/domains/${domain.id}/check`, { method: 'POST' }, onSessionExpired)
      setData((current) => ({ ...current, items: current.items.map((item) => item.id === updated.id ? updated : item) }))
      if (updated.binding_status === 'bound') toast.success(`${updated.domain} resolves to ${updated.server_address}.`)
      else toast.error(`${bindingLabel(updated.binding_status)}${updated.binding_error ? `: ${updated.binding_error}` : ''}`)
    } catch (error) {
      toastAppError(error, 'Could not check this domain.')
    } finally {
      setCheckingDomainId(null)
    }
  }

  async function deleteDomain() {
    if (!pendingDelete) return
    setDeleting(true)
    try {
      await request(`/api/v1/project-pools/domains/${pendingDelete.id}`, { method: 'DELETE' }, onSessionExpired)
      setPendingDelete(null)
      if (data.items.length === 1 && page > 1) setPage((current) => current - 1)
      else setReloadToken((token) => token + 1)
      toast.success('Domain deleted.')
    } catch (error) {
      toastAppError(error, 'Could not delete this domain.')
    } finally {
      setDeleting(false)
    }
  }

  async function releaseProjectRoute() {
    if (!pendingRelease) return
    setReleasing(true)
    try {
      const updated = await request(`/api/v1/project-pools/domains/${pendingRelease.id}/release-project-route`, { method: 'POST' }, onSessionExpired)
      setData((current) => ({ ...current, items: current.items.map((item) => item.id === updated.id ? updated : item) }))
      setPendingRelease(null)
      toast.success(`Nginx route removed from ${updated.domain}.`)
    } catch (error) {
      toastAppError(error, 'Could not remove this project route.')
    } finally {
      setReleasing(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil(data.total / PAGE_SIZE))
  const firstItem = data.total ? (page - 1) * PAGE_SIZE + 1 : 0
  const lastItem = Math.min(page * PAGE_SIZE, data.total)
  const serverOptions = [
    { value: '', label: serversLoading ? 'Loading servers…' : 'Select a server', disabled: true },
    ...servers.map((server) => ({
      value: String(server.id),
      label: server.name,
      detail: server.address,
    })),
  ]

  return <div className="server-page-frame command-center project-pool-domains-page">
    <section className="page-heading">
      <div><h1>Domains</h1></div>
      <div className="project-pool-domains-heading-actions">
        <label className="project-pool-domains-search">
          <Search size={15} aria-hidden="true" />
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search title or domain" aria-label="Search domains" />
          {search && <button type="button" onClick={() => setSearch('')} aria-label="Clear search"><X size={14} /></button>}
        </label>
        <button className="primary-button compact" type="button" onClick={openCreate}><Plus size={15} aria-hidden="true" /> Add domain</button>
      </div>
    </section>

    <section className="project-pool-domains-panel" aria-label="Project pool domains">
      {loadError && <div className="project-pool-domains-error"><button className="secondary-button" type="button" onClick={() => setReloadToken((token) => token + 1)}>Retry</button></div>}

      <div className="project-pool-domains-table-wrap" aria-busy={loading}>
        <table className="project-pool-domains-table">
          <thead><tr><th scope="col">Title</th><th scope="col">Domain</th><th scope="col">Server</th><th scope="col">Binding</th><th scope="col">Active</th><th scope="col">Consumed</th><th scope="col">Operation</th></tr></thead>
          <tbody>
            {loading && <tr><td colSpan="7"><LoadingState className="project-pool-domains-loading">Loading domains</LoadingState></td></tr>}
            {!loading && !loadError && data.items.map((domain) => <tr key={domain.id}>
              <td><strong>{domain.title}</strong></td>
              <td><span className="project-pool-domain-name"><Globe2 size={14} aria-hidden="true" /><span>{domain.domain}</span></span></td>
              <td><span className="project-pool-domain-server"><strong>{domain.server_name || 'Server removed'}</strong><span>{domain.server_address}</span></span></td>
              <td><span className={`project-pool-domain-binding is-${domain.binding_status}`}><i aria-hidden="true" />{bindingLabel(domain.binding_status)}</span><small className="project-pool-domain-check-details">{domain.observed_ips?.length ? domain.observed_ips.join(', ') : domain.binding_error || 'No IPs resolved'}</small></td>
              <td><span className={`project-pool-domain-state${domain.is_active ? ' is-active' : ''}`}><i aria-hidden="true" />{domain.is_active ? 'Active' : 'Inactive'}</span></td>
              <td>{domain.is_consumed ? <span className="project-pool-domain-consumed"><Check size={14} aria-hidden="true" /> Yes</span> : 'No'}
                {domain.project_name && <small className="project-pool-domain-route-details" title={`HTTPS route to ${domain.project_name} on port ${domain.project_port || 'unknown'}`}>
                  {domain.nginx_status === 'configuring' ? 'Nginx setup in progress' : domain.nginx_status === 'removing' ? 'Removing Nginx route' : domain.nginx_status === 'failed' ? 'Nginx needs attention' : `${domain.project_name} · :${domain.project_port || '—'}`}
                </small>}
              </td>
              <td className="project-pool-domain-actions">
                <button className="icon-button project-pool-domain-check-button" type="button" onClick={() => checkBinding(domain)} disabled={checkingDomainId !== null || domain.nginx_status === 'configuring' || domain.nginx_status === 'removing'} aria-label={`Check DNS binding for ${domain.domain}`} title="Check DNS binding now">{checkingDomainId === domain.id ? <LoaderCircle className="project-pool-domain-spin" size={14} /> : <RefreshCw size={14} />}</button>
                <button className="icon-button" type="button" onClick={() => openEdit(domain)} aria-label={`Edit ${domain.title}`} title="Edit domain"><Pencil size={14} aria-hidden="true" /></button>
                {domain.project_name && <button className="icon-button" type="button" onClick={() => setPendingRelease(domain)} disabled={domain.nginx_status === 'configuring' || domain.nginx_status === 'removing'} aria-label={`Remove project route for ${domain.domain}`} title="Remove Nginx route"><Unlink size={14} aria-hidden="true" /></button>}
                <button className="icon-button is-destructive" type="button" onClick={() => setPendingDelete(domain)} disabled={Boolean(domain.project_name)} aria-label={`Delete ${domain.title}`} title={domain.project_name ? 'Remove the Nginx route first' : 'Delete domain'}><Trash2 size={14} aria-hidden="true" /></button>
              </td>
            </tr>)}
            {!loading && !loadError && data.items.length === 0 && <tr><td className="project-pool-domains-empty" colSpan="7">{query ? `No domains match “${query}”.` : 'No domains have been added yet.'}</td></tr>}
          </tbody>
        </table>
      </div>

      {!loading && data.total > PAGE_SIZE && <nav className="command-pagination project-pool-domains-pagination" aria-label="Domain pages">
        <span className="command-pagination-summary">Showing {firstItem}–{lastItem} of {data.total}</span>
        <div className="command-pagination-controls">
          <button className="command-pagination-arrow" type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page <= 1} aria-label="Previous page"><ChevronLeft size={16} /></button>
          {pageItems(page, data.total).map((item) => typeof item === 'number'
            ? <button className={`command-pagination-page ${item === page ? 'active' : ''}`} type="button" key={item} onClick={() => setPage(item)} aria-label={`Page ${item}`} aria-current={item === page ? 'page' : undefined}>{item}</button>
            : <span className="command-pagination-gap" key={item} aria-hidden="true">…</span>)}
          <button className="command-pagination-arrow" type="button" onClick={() => setPage((current) => Math.min(totalPages, current + 1))} disabled={page >= totalPages} aria-label="Next page"><ChevronRight size={16} /></button>
        </div>
      </nav>}
    </section>

    {editing !== false && <div className="project-pool-domain-modal-backdrop" role="presentation" onKeyDown={(event) => { if (event.key === 'Escape') closeForm() }} onMouseDown={(event) => { if (event.target === event.currentTarget) closeForm() }}>
      <section className="project-pool-domain-modal" role="dialog" aria-modal="true" aria-labelledby="project-pool-domain-form-title">
        <button className="icon-button project-pool-domain-modal-close" type="button" onClick={closeForm} aria-label="Close domain form" disabled={saving}><X size={17} /></button>
        <h2 id="project-pool-domain-form-title">{editing ? 'Edit domain' : 'Add domain'}</h2>
        <form onSubmit={saveDomain}>
          <label>Title<input autoFocus required maxLength={160} value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} placeholder="e.g. Customer portal" /></label>
          <label>Domain<input required maxLength={253} value={form.domain} onChange={(event) => setForm((current) => ({ ...current, domain: event.target.value }))} placeholder="example.com" /></label>
          <label>Server<CustomSelect className="project-pool-domain-select" value={String(form.server_id)} onChange={(server_id) => setForm((current) => ({ ...current, server_id }))} options={serverOptions} ariaLabel="Choose the server for this domain" disabled={serversLoading || servers.length === 0} /></label>
          {!serversLoading && !serversError && servers.length === 0 && <p className="project-pool-domain-server-error">Add a server in Servers before tracking domain bindings.</p>}
          {serversError && <button className="secondary-button" type="button" onClick={() => { setServersLoading(true); setServersError(''); setServersReload((current) => current + 1) }}>Retry loading servers</button>}
          <label className="project-pool-domain-checkbox"><input type="checkbox" checked={form.is_active} onChange={(event) => setForm((current) => ({ ...current, is_active: event.target.checked }))} /> Active</label>
          <label className="project-pool-domain-checkbox"><input type="checkbox" checked={form.is_consumed} onChange={(event) => setForm((current) => ({ ...current, is_consumed: event.target.checked }))} /> Consumed</label>
          <div className="project-pool-domain-form-actions"><button className="secondary-button" type="button" onClick={closeForm} disabled={saving}>Cancel</button><button className="primary-button" type="submit" disabled={saving || serversLoading || servers.length === 0}>{saving ? 'Checking DNS…' : editing ? 'Save changes' : 'Add domain'}</button></div>
        </form>
      </section>
    </div>}

    {pendingDelete && <ConfirmDialog
      title="Delete domain?"
      description={<><strong>{pendingDelete.title}</strong> ({pendingDelete.domain}) will be removed from the project pool.</>}
      confirmLabel={deleting ? 'Deleting…' : 'Delete domain'}
      destructive
      busy={deleting}
      onCancel={() => setPendingDelete(null)}
      onConfirm={deleteDomain}
    />}
    {pendingRelease && <ConfirmDialog
      title="Remove project route?"
      description={<>The Observer-managed Nginx site for <strong>{pendingRelease.domain}</strong> will be removed from {pendingRelease.project_name} and this domain will become available again.</>}
      confirmLabel={releasing ? 'Removing…' : 'Remove route'}
      destructive
      busy={releasing}
      onCancel={() => setPendingRelease(null)}
      onConfirm={releaseProjectRoute}
    />}
  </div>
}
