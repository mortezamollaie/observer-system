import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Archive, ArrowDownToLine, Check, Clock3, LoaderCircle, Pencil, Play, Plus, RefreshCw, Server, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { toastAppError } from '../../app/errorNotifications.js'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import { LoadingSpinner, LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import './BackupPage.css'

const PAGE_SIZE = 8

function getPageItems(currentPage, pageCount) {
  const pages = [...new Set([1, pageCount, currentPage - 1, currentPage, currentPage + 1])]
    .filter((page) => page > 0 && page <= pageCount)
    .sort((left, right) => left - right)
  return pages.flatMap((page, index) => {
    const previousPage = pages[index - 1]
    return index > 0 && page - previousPage > 1
      ? [`gap-${previousPage}-${page}`, page]
      : [page]
  })
}

function errorMessage(payload) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return 'Observer could not complete the backup request.'
}

function formatBytes(value) {
  const bytes = Number(value) || 0
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB', 'PB']
  let size = bytes
  let unit = -1
  do {
    size /= 1024
    unit += 1
  } while (size >= 1024 && unit < units.length - 1)
  return `${new Intl.NumberFormat('en-US', { maximumFractionDigits: size >= 10 ? 1 : 2 }).format(size)} ${units[unit]}`
}

function formatDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? '—' : new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

function databaseLabel(type) {
  return ({ postgresql: 'PostgreSQL', mysql: 'MySQL', mariadb: 'MariaDB', mongodb: 'MongoDB', redis: 'Redis' })[type] || type || 'Database'
}

function statusLabel(status) {
  return ({ queued: 'Queued', running: 'Running', success: 'Complete', failed: 'Failed' })[status] || status || 'Unknown'
}

function StatusBadge({ status }) {
  const icon = status === 'success'
    ? <Check size={12} aria-hidden="true" />
    : status === 'running'
      ? <LoaderCircle className="backup-status-spin" size={12} aria-hidden="true" />
      : status === 'queued'
        ? <Clock3 size={12} aria-hidden="true" />
        : null
  return <span className={`backup-status is-${status || 'unknown'}`}>{icon}{statusLabel(status)}</span>
}

export default function BackupPage({ onNavigate, onSessionExpired }) {
  const [data, setData] = useState({
    jobs: [],
    runs: [],
    activeRuns: [],
    summary: { active_runs: 0 },
    runPagination: { page: 1, page_size: PAGE_SIZE, total: 0, total_pages: 1 },
  })
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [activeTab, setActiveTab] = useState('plans')
  const [planPage, setPlanPage] = useState(1)
  const [historyPage, setHistoryPage] = useState(1)
  const [busyAction, setBusyAction] = useState('')
  const [confirmation, setConfirmation] = useState(null)
  const [confirmBusy, setConfirmBusy] = useState(false)
  const previousStatuses = useRef(null)
  const firstLoad = useRef(true)
  const requestSequence = useRef(0)

  const loadBackups = useCallback(async ({ initial = false, page = historyPage } = {}) => {
    const requestId = ++requestSequence.current
    if (initial) setLoading(true)
    setLoadError('')
    try {
      const response = await fetch(`/api/v1/container-backups?run_page=${page}&run_page_size=${PAGE_SIZE}`, { credentials: 'include', cache: 'no-store' })
      const payload = await response.json().catch(() => ({}))
      if (requestId !== requestSequence.current) return
      if (response.status === 401) {
        onSessionExpired()
        throw new Error('Your session expired. Sign in again to continue.')
      }
      if (!response.ok) throw new Error(errorMessage(payload))
      const runs = Array.isArray(payload.runs) ? payload.runs : []
      const activeRuns = Array.isArray(payload.active_runs) ? payload.active_runs : []
      const nextStatuses = new Map([...runs, ...activeRuns].map((run) => [run.id, run]))
      let fetchLatestHistory = false
      if (previousStatuses.current) {
        for (const previous of previousStatuses.current.values()) {
          if (!['queued', 'running'].includes(previous.status)) continue
          const run = nextStatuses.get(previous.id)
          if (run?.status === 'success') {
            toast.success(`${run.backup_name} was backed up to ${run.bucket_name}.`)
          } else if (run?.status === 'failed') {
            toast.error(run.error_message || `${run.backup_name} failed.`)
          } else if (!run && page !== 1) {
            nextStatuses.set(previous.id, previous)
            fetchLatestHistory = true
          }
        }
      }
      previousStatuses.current = nextStatuses
      const jobs = Array.isArray(payload.jobs) ? payload.jobs : []
      const runPagination = payload.run_pagination || { page, page_size: PAGE_SIZE, total: runs.length, total_pages: 1 }
      setData({ jobs, runs, activeRuns, summary: payload.summary || { active_runs: activeRuns.length }, runPagination })
      setPlanPage((current) => Math.min(current, Math.max(1, Math.ceil(jobs.length / PAGE_SIZE))))
      setHistoryPage(runPagination.page || 1)
      if ((activeRuns.length > 0 || fetchLatestHistory) && page !== 1) setHistoryPage(1)
    } catch (error) {
      if (requestId === requestSequence.current) {
        setLoadError('failed')
        toastAppError(error, 'Observer could not load backups.')
      }
    } finally {
      if (initial && requestId === requestSequence.current) setLoading(false)
    }
  }, [historyPage, onSessionExpired])

  useEffect(() => {
    const initial = firstLoad.current
    firstLoad.current = false
    void loadBackups({ initial, page: historyPage })
  }, [historyPage, loadBackups])

  const hasActiveRuns = useMemo(() => data.activeRuns.length > 0, [data.activeRuns])
  useEffect(() => {
    if (!hasActiveRuns) return undefined
    const interval = window.setInterval(() => { void loadBackups() }, 2500)
    return () => window.clearInterval(interval)
  }, [hasActiveRuns, loadBackups])

  async function request(path, options = {}) {
    const response = await fetch(path, {
      credentials: 'include',
      cache: 'no-store',
      ...options,
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
    })
    if (response.status === 401) {
      onSessionExpired()
      throw new Error('Your session expired. Sign in again to continue.')
    }
    if (response.status === 204) {
      if (!response.ok) throw new Error('The backup request could not be completed.')
      return null
    }
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(errorMessage(payload))
    return payload
  }

  async function runNow(job) {
    setBusyAction(`run-${job.id}`)
    try {
      const run = await request(`/api/v1/container-backups/${job.id}/runs`, { method: 'POST' })
      previousStatuses.current = new Map([...(previousStatuses.current || new Map()), [run.id, run]])
      setData((current) => ({
        ...current,
        activeRuns: [run, ...current.activeRuns.filter((item) => item.id !== run.id)],
        summary: { ...current.summary, active_runs: Math.max(1, current.summary.active_runs || 0) },
      }))
      setHistoryPage(1)
      toast.success('Backup started.')
      if (historyPage === 1) void loadBackups({ page: 1 })
    } catch (error) {
      toast.error(error.message)
    } finally {
      setBusyAction('')
    }
  }

  async function downloadBackup(run) {
    setBusyAction(`download-${run.id}`)
    try {
      const result = await request(`/api/v1/container-backups/runs/${run.id}/download`)
      window.location.assign(result.url)
    } catch (error) {
      toast.error(error.message)
    } finally {
      setBusyAction('')
    }
  }

  async function confirmDestructiveAction() {
    if (!confirmation) return
    setConfirmBusy(true)
    try {
      const { type, item } = confirmation
      if (type === 'job') {
        await request(`/api/v1/container-backups/${item.id}`, { method: 'DELETE' })
        toast.success('Backup plan deleted. Existing S3 files were kept.')
      } else {
        await request(`/api/v1/container-backups/runs/${item.id}`, { method: 'DELETE' })
        toast.success(item.status === 'failed' ? 'Failed backup removed from history.' : 'Backup deleted from S3.')
      }
      setConfirmation(null)
      await loadBackups()
    } catch (error) {
      toast.error(error.message)
    } finally {
      setConfirmBusy(false)
    }
  }

  async function refresh() {
    setRefreshing(true)
    await loadBackups()
    setRefreshing(false)
  }

  const activeJobIds = useMemo(() => new Set(
    data.activeRuns.map((run) => run.job_id),
  ), [data.activeRuns])
  const activeRunByJob = useMemo(() => new Map(data.activeRuns.map((run) => [run.job_id, run])), [data.activeRuns])
  const planPageCount = Math.max(1, Math.ceil(data.jobs.length / PAGE_SIZE))
  const historyPageCount = data.runPagination.total_pages || 1
  const currentPlanPage = Math.min(planPage, planPageCount)
  const currentHistoryPage = Math.min(data.runPagination.page || historyPage, historyPageCount)
  const visibleJobs = data.jobs.slice((currentPlanPage - 1) * PAGE_SIZE, currentPlanPage * PAGE_SIZE)
  const visibleRuns = data.runs
  const planPageItems = getPageItems(currentPlanPage, planPageCount)
  const historyPageItems = getPageItems(currentHistoryPage, historyPageCount)

  if (loading) return <div className="server-page-frame command-center backup-page"><LoadingState className="command-empty-state" spinnerSize={20}>Loading backups</LoadingState></div>

  return <div className="server-page-frame command-center backup-page">
    <header className="page-heading backup-heading">
      <h1>Backup</h1>
      <div className="command-heading-actions">
        <button className="secondary-button compact" type="button" onClick={refresh} disabled={refreshing}>
          {refreshing ? <LoadingSpinner size={14} /> : <RefreshCw size={14} aria-hidden="true" />}Refresh
        </button>
        <button className="primary-button compact" type="button" onClick={() => onNavigate('/backups/new')}><Plus size={15} aria-hidden="true" />New backup</button>
      </div>
    </header>

    <nav className="telegram-tabs backup-tabs" aria-label="Backup sections" role="tablist">
      {[
        ['plans', 'Plans', 'backup-plans-panel', Archive],
        ['history', 'History', 'backup-history-panel', Clock3],
      ].map(([key, label, panelId, Icon]) => <button
        className={`telegram-tab${activeTab === key ? ' is-active' : ''}`}
        type="button"
        role="tab"
        aria-selected={activeTab === key}
        aria-controls={panelId}
        id={`backup-${key}-tab`}
        key={key}
        onClick={() => setActiveTab(key)}
      ><Icon size={15} aria-hidden="true" />{label}</button>)}
    </nav>

    {loadError && <div className="backup-load-error"><button className="text-button" type="button" onClick={refresh}>Retry</button></div>}

    {activeTab === 'plans' && <section className="backup-section" id="backup-plans-panel" role="tabpanel" aria-labelledby="backup-plans-tab">
      <header className="backup-section-heading">
        <div><Archive size={16} aria-hidden="true" /><h2 id="backup-plans-title">Backup plans</h2><span>{data.jobs.length}</span></div>
      </header>
      {data.jobs.length === 0 ? <div className="backup-empty-state">
        <Archive size={22} aria-hidden="true" />
        <strong>No backup plans yet</strong>
        <button className="primary-button compact" type="button" onClick={() => onNavigate('/backups/new')}><Plus size={14} aria-hidden="true" />Create backup plan</button>
      </div> : <>
        <div className="backup-table-scroll">
          <table className="backup-table backup-plans-table">
            <thead><tr><th>Container</th><th>Database</th><th>Schedule</th><th>Destination</th><th>Next backup</th><th>Status</th><th><span className="server-visually-hidden">Actions</span></th></tr></thead>
            <tbody>{visibleJobs.map((job) => {
              const active = activeJobIds.has(job.id)
              return <tr key={job.id}>
                <td><div className="backup-primary-cell"><strong title={job.container_name}>{job.container_name}</strong><span><Server size={12} aria-hidden="true" />{job.server_name}</span></div></td>
                <td><span className="backup-database-type">{databaseLabel(job.database_type)}</span></td>
                <td>Every {job.schedule_hours} {job.schedule_hours === 1 ? 'hour' : 'hours'}</td>
                <td><div className="backup-destination-cell"><strong title={job.bucket_name}>{job.bucket_name}</strong><span title={job.prefix || 'Bucket root'}>{job.prefix || 'Bucket root'}</span></div></td>
                <td>{job.is_active ? formatDate(job.next_run_at) : 'Paused'}</td>
                <td>{active ? <StatusBadge status={activeRunByJob.get(job.id)?.status} /> : <span className={`backup-plan-state${job.is_active ? ' is-active' : ''}`}><i aria-hidden="true" />{job.is_active ? 'Active' : 'Paused'}</span>}</td>
                <td><div className="backup-row-actions">
                  <button className="icon-button" type="button" onClick={() => void runNow(job)} disabled={active || busyAction === `run-${job.id}`} aria-label={`Run backup for ${job.container_name} now`} title="Run now">
                    {busyAction === `run-${job.id}` ? <LoadingSpinner size={14} /> : <Play size={14} aria-hidden="true" />}
                  </button>
                  <button className="icon-button" type="button" onClick={() => onNavigate(`/backups/${job.id}/edit`)} aria-label={`Edit backup plan for ${job.container_name}`} title="Edit"><Pencil size={14} aria-hidden="true" /></button>
                  <button className="icon-button is-destructive" type="button" onClick={() => setConfirmation({ type: 'job', item: job })} aria-label={`Delete backup plan for ${job.container_name}`} title="Delete"><Trash2 size={14} aria-hidden="true" /></button>
                </div></td>
              </tr>
            })}</tbody>
          </table>
        </div>
        {planPageCount > 1 && <nav className="command-pagination telegram-pagination backup-pagination" aria-label="Backup plan pages">
          <span className="command-pagination-summary">Showing {(currentPlanPage - 1) * PAGE_SIZE + 1}–{Math.min(currentPlanPage * PAGE_SIZE, data.jobs.length)} of {data.jobs.length} plans</span>
          <div className="command-pagination-controls">
            <button className="command-pagination-arrow" type="button" onClick={() => setPlanPage(Math.max(1, currentPlanPage - 1))} disabled={currentPlanPage <= 1} aria-label="Previous page">‹</button>
            {planPageItems.map((item) => typeof item === 'number'
              ? <button className={`command-pagination-page ${item === currentPlanPage ? 'active' : ''}`} type="button" key={item} onClick={() => setPlanPage(item)} aria-label={`Page ${item}`} aria-current={item === currentPlanPage ? 'page' : undefined}>{item}</button>
              : <span className="command-pagination-gap" key={item} aria-hidden="true">…</span>)}
            <button className="command-pagination-arrow" type="button" onClick={() => setPlanPage(Math.min(planPageCount, currentPlanPage + 1))} disabled={currentPlanPage >= planPageCount} aria-label="Next page">›</button>
          </div>
        </nav>}
      </>}
    </section>}

    {activeTab === 'history' && <section className="backup-section backup-history-section" id="backup-history-panel" role="tabpanel" aria-labelledby="backup-history-tab">
      <header className="backup-section-heading">
        <div><Clock3 size={16} aria-hidden="true" /><h2 id="backup-history-title">Backup history</h2><span>{data.runPagination.total}</span></div>
      </header>
      {data.runPagination.total === 0 ? <div className="backup-history-empty">No backups have been created.</div> : <div className="backup-table-scroll">
        <table className="backup-table backup-history-table">
          <thead><tr><th>Backup</th><th>Container</th><th>Created</th><th>Size</th><th>Status</th><th><span className="server-visually-hidden">Actions</span></th></tr></thead>
          <tbody>{visibleRuns.map((run) => <tr key={run.id}>
            <td><div className="backup-primary-cell"><strong className="backup-file-name" title={run.object_key || run.backup_name}>{run.object_key ? run.object_key.split('/').at(-1) : run.backup_name}</strong><span>{run.trigger_type === 'manual' ? 'Manual' : 'Scheduled'} · {databaseLabel(run.database_type)}</span></div>{run.error_message && <small className="backup-run-error" title={run.error_message}>{run.error_message}</small>}</td>
            <td><div className="backup-primary-cell"><strong title={run.container_name}>{run.container_name}</strong><span>{run.server_name}</span></div></td>
            <td>{formatDate(run.finished_at || run.created_at)}</td>
            <td>{run.status === 'success' ? formatBytes(run.size_bytes) : '—'}</td>
            <td><StatusBadge status={run.status} /></td>
            <td><div className="backup-row-actions">
              {run.status === 'success' && <>
                <button className="icon-button" type="button" onClick={() => void downloadBackup(run)} disabled={busyAction === `download-${run.id}`} aria-label={`Download ${run.backup_name}`} title="Download"><ArrowDownToLine size={15} aria-hidden="true" /></button>
              </>}
              {['success', 'failed'].includes(run.status) && <button className="icon-button is-destructive" type="button" onClick={() => setConfirmation({ type: 'run', item: run })} aria-label={run.status === 'failed' ? 'Delete failed backup' : `Delete ${run.backup_name} from S3`} title={run.status === 'failed' ? 'Delete failed backup' : 'Delete from S3'}><Trash2 size={14} aria-hidden="true" /></button>}
            </div></td>
          </tr>)}</tbody>
        </table>
        </div>}
      {data.runPagination.total > PAGE_SIZE && historyPageCount > 1 && <nav className="command-pagination telegram-pagination backup-pagination" aria-label="Backup history pages">
        <span className="command-pagination-summary">Showing {(currentHistoryPage - 1) * PAGE_SIZE + 1}–{Math.min(currentHistoryPage * PAGE_SIZE, data.runPagination.total)} of {data.runPagination.total} backups</span>
        <div className="command-pagination-controls">
          <button className="command-pagination-arrow" type="button" onClick={() => setHistoryPage(Math.max(1, currentHistoryPage - 1))} disabled={currentHistoryPage <= 1} aria-label="Previous page">‹</button>
          {historyPageItems.map((item) => typeof item === 'number'
            ? <button className={`command-pagination-page ${item === currentHistoryPage ? 'active' : ''}`} type="button" key={item} onClick={() => setHistoryPage(item)} aria-label={`Page ${item}`} aria-current={item === currentHistoryPage ? 'page' : undefined}>{item}</button>
            : <span className="command-pagination-gap" key={item} aria-hidden="true">…</span>)}
          <button className="command-pagination-arrow" type="button" onClick={() => setHistoryPage(Math.min(historyPageCount, currentHistoryPage + 1))} disabled={currentHistoryPage >= historyPageCount} aria-label="Next page">›</button>
        </div>
      </nav>}
    </section>
    }

    {confirmation && <ConfirmDialog
      title={confirmation.type === 'job' ? 'Delete backup plan?' : confirmation.item.status === 'failed' ? 'Delete failed backup run?' : 'Delete backup from S3?'}
      description={confirmation.type === 'job'
        ? `The schedule for ${confirmation.item.container_name} will be removed. Existing S3 backups will be kept.`
        : confirmation.item.status === 'failed'
          ? 'This failed attempt will be removed from backup history.'
          : `${confirmation.item.object_key.split('/').at(-1)} will be permanently deleted from ${confirmation.item.bucket_name}.`}
      confirmLabel={confirmBusy ? 'Deleting…' : confirmation.type === 'job' ? 'Delete plan' : 'Delete backup'}
      destructive
      busy={confirmBusy}
      onCancel={() => setConfirmation(null)}
      onConfirm={confirmDestructiveAction}
    />}
  </div>
}
