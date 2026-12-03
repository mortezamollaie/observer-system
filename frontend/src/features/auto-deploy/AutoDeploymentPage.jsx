import { useEffect, useState } from 'react'
import { ArrowRight, GitBranch, Pause, Pencil, Play, Plus, RefreshCw, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import './AutoDeploymentPage.css'

const PAGE_SIZE = 8

function getPageItems(currentPage, pageCount) {
  const pages = [...new Set([1, pageCount, currentPage - 1, currentPage, currentPage + 1])]
    .filter((page) => page >= 1 && page <= pageCount)
    .sort((first, second) => first - second)
  return pages.flatMap((page, index) => {
    const previousPage = pages[index - 1]
    return [...(previousPage && page - previousPage > 1 ? [`gap-${previousPage}-${page}`] : []), page]
  })
}

function errorMessage(payload) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return 'The request could not be completed.'
}

function statusLabel(status) {
  return ({ queued: 'Queued', running: 'Running', success: 'Succeeded', failed: 'Failed', ignored: 'Ignored' })[status] || 'No deliveries'
}

export default function AutoDeploymentPage({ isAdmin = true, onNavigate, onSessionExpired }) {
  const [items, setItems] = useState([])
  const [pageInfo, setPageInfo] = useState({ total: 0, page: 1, page_size: PAGE_SIZE, total_pages: 1 })
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [busyIds, setBusyIds] = useState({})
  const [pendingAction, setPendingAction] = useState(null)

  async function request(path, options = {}) {
    const response = await fetch(path, {
      credentials: 'include',
      cache: 'no-store',
      ...options,
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
    })
    const payload = await response.json().catch(() => ({}))
    if (response.status === 401) {
      onSessionExpired()
      throw new Error('Your session expired. Sign in again to continue.')
    }
    if (!response.ok) throw new Error(errorMessage(payload))
    return payload
  }

  async function loadPage(signal) {
    setLoading(true)
    setLoadFailed(false)
    try {
      const params = new URLSearchParams({ page: String(page), page_size: String(PAGE_SIZE) })
      const response = await request(`/api/v1/auto-deploy?${params}`, { signal })
      setItems(Array.isArray(response.items) ? response.items : [])
      setPageInfo(response)
      if (response.page !== page) setPage(response.page)
    } catch (loadError) {
      if (!signal?.aborted) {
        setLoadFailed(true)
        toast.error(loadError.message, { id: 'auto-deploy-load-error' })
      }
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    void loadPage(controller.signal)
    return () => controller.abort()
  }, [page])

  const pageCount = pageInfo.total_pages || 1
  const pages = getPageItems(page, pageCount)
  const firstItem = pageInfo.total ? (pageInfo.page - 1) * PAGE_SIZE : 0

  async function toggleProject(project) {
    setBusyIds((current) => ({ ...current, [project.id]: true }))
    try {
      const updated = await request(`/api/v1/auto-deploy/${project.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ is_active: !project.is_active }),
      })
      setItems((current) => current.map((item) => item.id === project.id ? updated : item))
    } catch (toggleError) {
      toast.error(toggleError.message)
    } finally {
      setBusyIds((current) => ({ ...current, [project.id]: false }))
    }
  }

  async function archiveProject(project) {
    setBusyIds((current) => ({ ...current, [project.id]: true }))
    try {
      await request(`/api/v1/auto-deploy/${project.id}`, { method: 'DELETE' })
      if (items.length === 1 && page > 1) setPage((current) => current - 1)
      else await loadPage()
    } catch (archiveError) {
      toast.error(archiveError.message)
    } finally {
      setBusyIds((current) => ({ ...current, [project.id]: false }))
    }
  }

  return <div className="server-page-frame command-center auto-deploy-page">
    <section className="page-heading">
      <div><h1>Auto deployment</h1></div>
      <div className="command-heading-actions"><button className="icon-button" type="button" onClick={() => void loadPage()} disabled={loading} aria-label="Refresh deployments" title="Refresh"><RefreshCw size={15} /></button>{isAdmin && <button className="primary-button compact" type="button" onClick={() => onNavigate('/auto-deploy/new')}>
        <Plus size={15} aria-hidden="true" /> New deployment
      </button>}</div>
    </section>

    {loading ? <LoadingState className="command-empty-state" spinnerSize={20}>Loading deployments</LoadingState> : loadFailed ? <section className="command-empty-state"><button className="secondary-button compact" type="button" onClick={() => void loadPage()}><RefreshCw size={14} />Retry</button></section> : items.length === 0 ? <section className="command-empty-state">
      <h2>No deployment projects yet</h2>
      {isAdmin && <button className="primary-button compact" type="button" onClick={() => onNavigate('/auto-deploy/new')}><Plus size={15} />New deployment</button>}
    </section> : <>
      <div className="auto-deploy-table-wrap">
        <table className="auto-deploy-table">
          <thead><tr>
            <th scope="col">Project</th>
            <th scope="col">Repository</th>
            <th scope="col">Trigger</th>
            <th scope="col">Command</th>
            <th scope="col">Latest delivery</th>
            <th scope="col">Status</th>
            <th scope="col">Actions</th>
          </tr></thead>
          <tbody>{items.map((project) => {
            const latest = project.latest_delivery
            return <tr key={project.id}>
              <td><strong>{project.name}</strong><small>{project.provider === 'github' ? 'GitHub' : 'Gitea'}</small></td>
              <td><a className="auto-deploy-repository" href={project.repository_url} target="_blank" rel="noreferrer">{project.repository_url}<ArrowRight size={12} aria-hidden="true" /></a></td>
              <td><span className="auto-deploy-branch"><GitBranch size={13} aria-hidden="true" />{project.branch}</span><small>{project.trigger_event === 'both' ? 'On push or merged pull request' : project.trigger_event === 'push' ? 'On push' : 'On merged pull request'}</small></td>
              <td><strong>{project.command_name}</strong><small>{project.command_project_name}</small></td>
              <td><span className={`auto-deploy-delivery-status is-${latest?.status || 'none'}`}>{statusLabel(latest?.status)}</span><small>{latest?.received_at ? new Date(latest.received_at).toLocaleString() : '—'}</small></td>
              <td><span className={`auto-deploy-active-status ${project.is_active ? 'is-active' : 'is-paused'}`}>{project.is_active ? 'Active' : 'Paused'}</span></td>
              <td><div className="auto-deploy-row-actions">
                <button className="auto-deploy-icon-button" type="button" onClick={() => onNavigate(`/auto-deploy/${project.id}/edit`)} aria-label={`Edit ${project.name}`} title="Edit"><Pencil size={14} /></button>
                <button className={`auto-deploy-icon-button auto-deploy-status-action ${project.is_active ? 'is-active' : 'is-paused'}`} type="button" disabled={busyIds[project.id]} onClick={() => project.is_active ? setPendingAction({ type: 'deactivate', project }) : toggleProject(project)} aria-label={`${project.is_active ? 'Deactivate' : 'Activate'} ${project.name}`} title={project.is_active ? 'Deactivate' : 'Activate'}>{project.is_active ? <Pause size={14} /> : <Play size={14} />}</button>
                {isAdmin && <button className="auto-deploy-icon-button is-danger" type="button" disabled={busyIds[project.id]} onClick={() => setPendingAction({ type: 'archive', project })} aria-label={`Archive ${project.name}`} title="Archive"><Trash2 size={14} /></button>}
              </div></td>
            </tr>
          })}</tbody>
        </table>
      </div>
      <nav className="command-pagination auto-deploy-pagination" aria-label="Auto deployment project pages">
        <span className="command-pagination-summary">Showing {firstItem + 1}–{Math.min(firstItem + PAGE_SIZE, pageInfo.total)} of {pageInfo.total} projects</span>
        <div className="command-pagination-controls">
          <button className="command-pagination-arrow" type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page <= 1} aria-label="Previous page">‹</button>
          {pages.map((item) => typeof item === 'number'
            ? <button className={`command-pagination-page ${item === page ? 'active' : ''}`} type="button" key={item} onClick={() => setPage(item)} aria-label={`Page ${item}`} aria-current={item === page ? 'page' : undefined}>{item}</button>
            : <span className="command-pagination-gap" key={item} aria-hidden="true">…</span>)}
          <button className="command-pagination-arrow" type="button" onClick={() => setPage((current) => Math.min(pageCount, current + 1))} disabled={page >= pageCount} aria-label="Next page">›</button>
        </div>
      </nav>
    </>}
    {pendingAction && <ConfirmDialog
      title={pendingAction.type === 'deactivate' ? 'Deactivate deployment?' : 'Archive deployment?'}
      description={pendingAction.type === 'deactivate'
        ? <><strong>{pendingAction.project.name}</strong><br />New deliveries will stop until activated again.</>
        : <><strong>{pendingAction.project.name}</strong><br />This deployment will be removed from the list. Delivery history will be retained.</>}
      confirmLabel={pendingAction.type === 'deactivate' ? 'Deactivate' : 'Archive deployment'}
      destructive
      busy={busyIds[pendingAction.project.id]}
      onCancel={() => setPendingAction(null)}
      onConfirm={async () => {
        if (pendingAction.type === 'deactivate') await toggleProject(pendingAction.project)
        else await archiveProject(pendingAction.project)
        setPendingAction(null)
      }}
    />}
  </div>
}
