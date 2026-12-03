import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Link2, Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { toastAppError } from '../../app/errorNotifications.js'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import './RepositoriesPage.css'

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

export default function ProjectPoolRepositoriesPage({ onSessionExpired }) {
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  const [query, setQuery] = useState('')
  const [reloadToken, setReloadToken] = useState(0)
  const [data, setData] = useState({ items: [], total: 0 })
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [editing, setEditing] = useState(false)
  const [form, setForm] = useState({ title: '', url: '' })
  const [saving, setSaving] = useState(false)
  const [pendingDelete, setPendingDelete] = useState(null)
  const [deleting, setDeleting] = useState(false)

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
    request(`/api/v1/project-pools/repositories/page?${params}`, { signal: controller.signal }, onSessionExpired)
      .then((payload) => { if (!controller.signal.aborted) setData(payload) })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setLoadError('failed')
          toastAppError(error, 'Could not load repositories.')
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [page, query, reloadToken, onSessionExpired])

  function openCreate() {
    setEditing(null)
    setForm({ title: '', url: '' })
  }

  function openEdit(repository) {
    setEditing(repository)
    setForm({ title: repository.title, url: repository.url })
  }

  function closeForm() {
    if (saving) return
    setEditing(false)
    setForm({ title: '', url: '' })
  }

  async function saveRepository(event) {
    event.preventDefault()
    const title = form.title.trim()
    const url = form.url.trim()
    if (!title || !url) {
      toast.error('Enter a title and repository link.')
      return
    }
    setSaving(true)
    try {
      const isEditing = Boolean(editing)
      await request(isEditing
        ? `/api/v1/project-pools/repositories/${editing.id}`
        : '/api/v1/project-pools/repositories', {
          method: isEditing ? 'PUT' : 'POST',
          body: JSON.stringify({ title, url }),
        }, onSessionExpired)
      setEditing(false)
      setForm({ title: '', url: '' })
      setPage(1)
      setReloadToken((token) => token + 1)
      toast.success(isEditing ? 'Repository updated.' : 'Repository added.')
    } catch (error) {
      toastAppError(error, 'Could not save this repository.')
    } finally {
      setSaving(false)
    }
  }

  async function deleteRepository() {
    if (!pendingDelete) return
    setDeleting(true)
    try {
      await request(`/api/v1/project-pools/repositories/${pendingDelete.id}`, { method: 'DELETE' }, onSessionExpired)
      setPendingDelete(null)
      if (data.items.length === 1 && page > 1) setPage((current) => current - 1)
      else setReloadToken((token) => token + 1)
      toast.success('Repository deleted.')
    } catch (error) {
      toastAppError(error, 'Could not delete this repository.')
    } finally {
      setDeleting(false)
    }
  }

  const totalPages = Math.max(1, Math.ceil(data.total / PAGE_SIZE))
  const firstItem = data.total ? (page - 1) * PAGE_SIZE + 1 : 0
  const lastItem = Math.min(page * PAGE_SIZE, data.total)

  return <div className="server-page-frame command-center project-pool-repositories-page">
    <section className="page-heading">
      <div><h1>Repositories</h1></div>
      <div className="project-pool-repositories-heading-actions">
        <label className="project-pool-repositories-search">
          <Search size={15} aria-hidden="true" />
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search title or link" aria-label="Search repositories" />
          {search && <button type="button" onClick={() => setSearch('')} aria-label="Clear search"><X size={14} /></button>}
        </label>
        <button className="primary-button compact" type="button" onClick={openCreate}><Plus size={15} aria-hidden="true" /> Add repository</button>
      </div>
    </section>

    <section className="project-pool-repositories-panel" aria-label="Project pool repositories">
      {loadError && <div className="project-pool-repositories-error"><button className="secondary-button" type="button" onClick={() => setReloadToken((token) => token + 1)}>Retry</button></div>}

      <div className="project-pool-repositories-table-wrap" aria-busy={loading}>
        <table className="project-pool-repositories-table">
          <thead><tr><th scope="col">Title</th><th scope="col">Link</th><th scope="col">Operation</th></tr></thead>
          <tbody>
            {loading && <tr><td colSpan="3"><LoadingState className="project-pool-repositories-loading">Loading repositories</LoadingState></td></tr>}
            {!loading && data.items.map((repository) => <tr key={repository.id}>
              <td><strong>{repository.title}</strong></td>
              <td><a className="project-pool-repository-link" href={repository.url} target="_blank" rel="noreferrer"><Link2 size={14} aria-hidden="true" /><span>{repository.url}</span></a></td>
              <td className="project-pool-repository-actions">
                <button className="icon-button" type="button" onClick={() => openEdit(repository)} aria-label={`Edit ${repository.title}`} title="Edit repository"><Pencil size={14} aria-hidden="true" /></button>
                <button className="icon-button is-destructive" type="button" onClick={() => setPendingDelete(repository)} aria-label={`Delete ${repository.title}`} title="Delete repository"><Trash2 size={14} aria-hidden="true" /></button>
              </td>
            </tr>)}
            {!loading && !loadError && data.items.length === 0 && <tr><td className="project-pool-repositories-empty" colSpan="3">{query ? `No repositories match “${query}”.` : 'No repositories have been added yet.'}</td></tr>}
          </tbody>
        </table>
      </div>

      {!loading && data.total > PAGE_SIZE && <nav className="command-pagination project-pool-repositories-pagination" aria-label="Repository pages">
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

    {editing !== false && <div className="project-pool-repository-modal-backdrop" role="presentation" onKeyDown={(event) => { if (event.key === 'Escape') closeForm() }} onMouseDown={(event) => { if (event.target === event.currentTarget) closeForm() }}>
      <section className="project-pool-repository-modal" role="dialog" aria-modal="true" aria-labelledby="project-pool-repository-form-title">
        <button className="icon-button project-pool-repository-modal-close" type="button" onClick={closeForm} aria-label="Close repository form" disabled={saving}><X size={17} /></button>
        <h2 id="project-pool-repository-form-title">{editing ? 'Edit repository' : 'Add repository'}</h2>
        <form onSubmit={saveRepository}>
          <label>Title<input autoFocus required maxLength={160} value={form.title} onChange={(event) => setForm((current) => ({ ...current, title: event.target.value }))} placeholder="e.g. Customer portal" /></label>
          <label>Link<input required type="url" maxLength={2000} value={form.url} onChange={(event) => setForm((current) => ({ ...current, url: event.target.value }))} placeholder="https://github.com/organization/repository" /></label>
          <div className="project-pool-repository-form-actions"><button className="secondary-button" type="button" onClick={closeForm} disabled={saving}>Cancel</button><button className="primary-button" type="submit" disabled={saving}>{saving ? 'Saving…' : editing ? 'Save changes' : 'Add repository'}</button></div>
        </form>
      </section>
    </div>}

    {pendingDelete && <ConfirmDialog
      title="Delete repository?"
      description={<><strong>{pendingDelete.title}</strong> will be removed from the project pool.</>}
      confirmLabel={deleting ? 'Deleting…' : 'Delete repository'}
      destructive
      busy={deleting}
      onCancel={() => setPendingDelete(null)}
      onConfirm={deleteRepository}
    />}
  </div>
}
