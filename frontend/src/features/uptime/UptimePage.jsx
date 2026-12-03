import { useCallback, useEffect, useMemo, useState } from 'react'
import { Activity, ArrowLeft, ArrowUpRight, Plus, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import { toastAppError } from '../../app/errorNotifications.js'
import './UptimePage.css'

const HISTORY_SIZE = 40

function errorMessage(payload) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return 'The request could not be completed.'
}

function checkTone(check) {
  if (!check) return 'pending'
  if (check.status !== 'up') return 'down'
  if (check.latency_ms < 500) return 'fast'
  if (check.latency_ms < 1000) return 'steady'
  if (check.latency_ms < 2000) return 'slow'
  return 'very-slow'
}

function checkLabel(check) {
  if (!check) return 'Waiting for first check'
  if (check.status === 'timeout') return 'Timed out'
  if (check.status === 'http_error') return `HTTP ${check.status_code}`
  if (check.status !== 'up') return 'Unreachable'
  if (check.latency_ms >= 2000) return 'Very slow response'
  if (check.latency_ms >= 500) return 'Slow response'
  return 'Operational'
}

function relativeTime(timestamp) {
  if (!timestamp) return 'Waiting for first check'
  const elapsed = Math.max(0, Date.now() - new Date(timestamp).getTime())
  const minutes = Math.floor(elapsed / 60000)
  if (minutes < 1) return 'just now'
  if (minutes < 60) return `${minutes}m ago`
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return `${hours}h ago`
  return `${Math.floor(hours / 24)}d ago`
}

function uptimePercentage(checks) {
  if (!checks.length) return null
  const successful = checks.filter((check) => check.status === 'up').length
  return (successful / checks.length) * 100
}

function MonitorCard({ monitor, canManage, onDelete }) {
  const checks = monitor.checks || []
  const latest = checks.at(-1) || null
  const percentage = uptimePercentage(checks)
  const percentTone = percentage === null || percentage >= 99 ? 'good' : percentage >= 95 ? 'warning' : 'bad'
  const history = useMemo(
    () => [...Array(Math.max(0, HISTORY_SIZE - checks.length)).fill(null), ...checks.slice(-HISTORY_SIZE)],
    [checks],
  )

  return (
    <article className="uptime-monitor">
      <div className="uptime-monitor-heading">
        <div className="uptime-monitor-identity">
          <span className={`uptime-percentage uptime-percentage-${percentTone}`}>
            {percentage === null ? '—' : `${percentage.toFixed(percentage === 100 ? 0 : 2)}%`}
          </span>
          <div className="uptime-monitor-name-wrap">
            <h2 title={monitor.title}>{monitor.title}</h2>
            <a href={monitor.url} target="_blank" rel="noreferrer" title={monitor.url}>
              {monitor.url}<ArrowUpRight size={12} aria-hidden="true" />
            </a>
          </div>
        </div>
        {canManage && (
          <button className="uptime-delete-button" type="button" onClick={() => onDelete(monitor)} aria-label={`Delete ${monitor.title}`} title="Delete monitor">
            <Trash2 size={15} aria-hidden="true" />
          </button>
        )}
      </div>

      <div className="uptime-monitor-state">
        <span className={`uptime-state-dot uptime-state-dot-${checkTone(latest)}`} aria-hidden="true" />
        <span>{checkLabel(latest)}</span>
        {latest?.status_code && <span className="uptime-http-code">HTTP {latest.status_code}</span>}
        {latest?.latency_ms != null && <span className="uptime-latency">{Math.round(latest.latency_ms)} ms</span>}
      </div>

      <div className="uptime-history" role="img" aria-label={`Last ${checks.length} checks for ${monitor.title}`}>
        {history.map((check, index) => {
          const date = check?.checked_at ? new Date(check.checked_at) : null
          const details = check
            ? `${date?.toLocaleString() || ''} · ${checkLabel(check)}${check.latency_ms != null ? ` · ${Math.round(check.latency_ms)} ms` : ''}`
            : 'No check recorded'
          return <span className={`uptime-history-bar uptime-history-bar-${checkTone(check)}`} key={check?.id || `empty-${index}`} title={details} />
        })}
      </div>
      <div className="uptime-history-labels"><span>{relativeTime(checks[0]?.checked_at)}</span><span>{latest ? 'now' : '—'}</span></div>
    </article>
  )
}

export default function UptimePage({ user, onNavigate, onSessionExpired, isCreatePage = false }) {
  const [monitors, setMonitors] = useState([])
  const [title, setTitle] = useState('')
  const [url, setUrl] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState(null)
  const [pendingDelete, setPendingDelete] = useState(null)
  const canManage = Boolean(user?.is_admin)

  const request = useCallback(async (path, options = {}) => {
    const response = await fetch(path, {
      credentials: 'include',
      cache: 'no-store',
      ...options,
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
    })
    const payload = await response.json().catch(() => ({}))
    if (response.status === 401) {
      onSessionExpired?.()
      throw new Error('Your session expired. Sign in again to continue.')
    }
    if (!response.ok) throw new Error(errorMessage(payload))
    return payload
  }, [onSessionExpired])

  const loadMonitors = useCallback(async (signal, silent = false) => {
    try {
      const items = await request('/api/v1/uptime', { signal })
      setMonitors(Array.isArray(items) ? items : [])
      setLoadError('')
    } catch (error) {
      if (signal?.aborted) return
      setLoadError('failed')
      if (!silent) toastAppError(error, 'Could not load uptime monitors.', { id: 'uptime-load-error' })
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }, [request])

  useEffect(() => {
    const controller = new AbortController()
    void loadMonitors(controller.signal)
    const refresh = window.setInterval(() => void loadMonitors(controller.signal, true), 30000)
    return () => {
      controller.abort()
      window.clearInterval(refresh)
    }
  }, [loadMonitors])

  async function addMonitor(event) {
    event.preventDefault()
    setSaving(true)
    try {
      const created = await request('/api/v1/uptime', {
        method: 'POST',
        body: JSON.stringify({ title: title.trim(), url: url.trim() }),
      })
      setMonitors((current) => [created, ...current])
      setTitle('')
      setUrl('')
      toast.success('Uptime monitor added. Its first check is starting.')
      onNavigate('/uptime')
    } catch (error) {
      toast.error(error.message)
    } finally {
      setSaving(false)
    }
  }

  async function deleteMonitor() {
    if (!pendingDelete) return
    setDeletingId(pendingDelete.id)
    try {
      await request(`/api/v1/uptime/${pendingDelete.id}`, { method: 'DELETE' })
      setMonitors((current) => current.filter((monitor) => monitor.id !== pendingDelete.id))
      toast.success('Uptime monitor deleted.')
      setPendingDelete(null)
    } catch (error) {
      toast.error(error.message)
    } finally {
      setDeletingId(null)
    }
  }

  if (isCreatePage) {
    return (
      <div className="command-center uptime-page">
        <header className="page-heading uptime-page-heading">
          <div><h1>Add uptime monitor</h1></div>
          <button className="secondary-button" type="button" onClick={() => onNavigate('/uptime')}>
            <ArrowLeft size={15} aria-hidden="true" /> Back to Uptime
          </button>
        </header>

        {canManage ? <form className="uptime-create-form uptime-create-form-page" onSubmit={addMonitor}>
          <label className="uptime-field">
            <span>Title</span>
            <input autoFocus value={title} onChange={(event) => setTitle(event.target.value)} maxLength={160} placeholder="Production API" required />
          </label>
          <label className="uptime-field">
            <span>Route</span>
            <input value={url} onChange={(event) => setUrl(event.target.value)} type="url" maxLength={2048} placeholder="https://example.com/health" required />
          </label>
          <button className="primary-button uptime-add-button" type="submit" disabled={saving}>
            <Plus size={15} aria-hidden="true" />{saving ? 'Adding…' : 'Add route'}
          </button>
        </form> : <div className="uptime-empty-state" role="alert"><strong>Administrator access required</strong><span>Only administrators can add uptime monitors.</span></div>}
      </div>
    )
  }

  return (
    <div className="command-center uptime-page">
      <header className="page-heading uptime-page-heading">
        <h1>Uptime</h1>
        <div className="uptime-page-actions">
          <span className="uptime-refresh-note"><Activity size={14} aria-hidden="true" /> Auto refresh · 30 sec</span>
          {canManage && <button className="uptime-add-button" type="button" onClick={() => onNavigate('/uptime/new')}>
            <Plus size={15} aria-hidden="true" /> Add route
          </button>}
        </div>
      </header>

      {loading ? <LoadingState label="Loading uptime monitors…" /> : loadError && !monitors.length ? (
        <div className="uptime-empty-state"><button className="secondary-button" type="button" onClick={() => void loadMonitors()}>Retry</button></div>
      ) : monitors.length ? (
        <section className="uptime-grid" aria-label="Uptime monitors">
          {monitors.map((monitor) => <MonitorCard key={monitor.id} monitor={monitor} canManage={canManage} onDelete={setPendingDelete} />)}
        </section>
      ) : (
        <div className="uptime-empty-state">
          <span className="uptime-empty-icon"><Activity size={20} aria-hidden="true" /></span>
          <strong>No routes yet</strong>
          <span>{canManage ? 'Add your first route to start monitoring.' : 'An administrator can add routes to start monitoring.'}</span>
        </div>
      )}

      {pendingDelete && <ConfirmDialog
        title="Delete uptime monitor?"
        description={<><strong>{pendingDelete.title}</strong><br />Its saved check history will be deleted too.</>}
        confirmLabel="Delete monitor"
        destructive
        busy={deletingId === pendingDelete.id}
        onCancel={() => setPendingDelete(null)}
        onConfirm={deleteMonitor}
      />}
    </div>
  )
}
