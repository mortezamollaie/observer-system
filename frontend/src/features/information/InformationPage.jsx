import { useCallback, useEffect, useState } from 'react'
import { Activity, Database, LoaderCircle, RefreshCw, ServerCog } from 'lucide-react'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import { toastAppError } from '../../app/errorNotifications.js'
import './InformationPage.css'

function detailFrom(payload, fallback) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return fallback
}

function formatBytes(value) {
  if (value === null || value === undefined) return 'Unavailable'
  const bytes = Math.max(0, Number(value))
  if (!Number.isFinite(bytes)) return 'Unavailable'
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB', 'PB']
  let size = bytes / 1024
  let unit = 0
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024
    unit += 1
  }
  return `${new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 }).format(size)} ${units[unit]}`
}

function formatUptime(value) {
  const totalSeconds = Math.max(0, Number(value) || 0)
  const days = Math.floor(totalSeconds / 86400)
  const hours = Math.floor((totalSeconds % 86400) / 3600)
  const minutes = Math.floor((totalSeconds % 3600) / 60)
  if (days) return `${days}d ${hours}h ${minutes}m`
  if (hours) return `${hours}h ${minutes}m`
  if (minutes) return `${minutes}m`
  return 'Less than a minute'
}

function formatDate(value) {
  if (!value) return 'Never'
  const date = new Date(value)
  return Number.isNaN(date.getTime())
    ? 'Unknown'
    : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

function statusLabel(status) {
  if (status === 'success') return 'Succeeded'
  if (status === 'failed') return 'Failed'
  if (status === 'running') return 'Running'
  return 'Not run'
}

export default function InformationPage({ onSessionExpired }) {
  const [information, setInformation] = useState(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState('')
  const [reloadToken, setReloadToken] = useState(0)

  const requestInformation = useCallback(async (signal) => {
    const response = await fetch('/api/v1/information', {
      credentials: 'include',
      cache: 'no-store',
      signal,
    })
    const payload = await response.json().catch(() => ({}))
    if (response.status === 401) {
      onSessionExpired()
      throw new Error('Your session has ended. Sign in again to continue.')
    }
    if (!response.ok) throw new Error(detailFrom(payload, 'Observer information could not be loaded. Try again.'))
    return payload
  }, [onSessionExpired])

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setError('')
    requestInformation(controller.signal)
      .then(setInformation)
      .catch((requestError) => {
        if (requestError.name !== 'AbortError') {
          setError('failed')
          toastAppError(requestError, 'Observer information could not be loaded.')
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [requestInformation, reloadToken])

  async function refreshInformation() {
    setRefreshing(true)
    setError('')
    try {
      setInformation(await requestInformation())
    } catch (requestError) {
      setError('failed')
      toastAppError(requestError, 'Observer information could not be refreshed.')
    } finally {
      setRefreshing(false)
    }
  }

  return (
    <div className="servers-page settings-page information-page" aria-busy={loading || refreshing}>
      <header className="servers-page-heading">
        <div><h1>Informations</h1></div>
        <button className="server-secondary-button" type="button" onClick={refreshInformation} disabled={loading || refreshing}>
          {refreshing ? <LoaderCircle className="server-spin" size={14} /> : <RefreshCw size={14} />}
          Refresh
        </button>
      </header>

      {error && <div className="server-feedback">
        {!information && <button type="button" onClick={() => setReloadToken((value) => value + 1)}>Retry</button>}
      </div>}

      {loading && !information ? <LoadingState className="settings-page-loader" spinnerSize={17}>Loading Observer information</LoadingState> : information && <div className="information-content">
        <section className="settings-panel information-database-panel" aria-labelledby="information-database-title">
          <div className="settings-panel-heading">
            <span><Database size={17} aria-hidden="true" /></span>
            <div><h2 id="information-database-title">Observer database</h2></div>
          </div>
          <div className="information-database-summary">
            <div className="information-database-size">
              <span>Current database size</span>
              <strong>{formatBytes(information.database.size_bytes)}</strong>
            </div>
            <dl className="information-database-details">
              <div><dt>Database engine</dt><dd>{information.database.engine}</dd></div>
              <div><dt>Connection</dt><dd><span className={`information-status is-${information.database.status}`}>{information.database.status === 'connected' ? 'Connected' : 'Unavailable'}</span></dd></div>
            </dl>
          </div>
        </section>

        <section className="settings-panel information-runtime-panel" aria-labelledby="information-runtime-title">
          <div className="settings-panel-heading">
            <span><Activity size={17} aria-hidden="true" /></span>
            <div><h2 id="information-runtime-title">Observer runtime</h2></div>
          </div>
          <dl className="information-runtime-details">
            <div><dt>API service</dt><dd><span className={`information-status is-${information.api_status}`}>{information.api_status === 'operational' ? 'Operational' : 'Unavailable'}</span></dd></div>
            <div><dt>API process uptime</dt><dd>{formatUptime(information.api_uptime_seconds)}</dd></div>
          </dl>
        </section>

        <section className="settings-panel information-jobs-panel" aria-labelledby="information-jobs-title">
          <div className="settings-panel-heading">
            <span><ServerCog size={17} aria-hidden="true" /></span>
            <div><h2 id="information-jobs-title">Background worker</h2></div>
          </div>
          <div className="settings-jobs-table-wrap information-jobs-table-wrap">
            <table className="settings-jobs-table information-jobs-table">
              <thead><tr><th>Job</th><th>Schedule</th><th>Last started</th><th>Last finished</th><th>Status</th></tr></thead>
              <tbody>{information.worker_jobs.map((job) => <tr key={job.job_id}>
                <td><strong>{job.name}</strong></td>
                <td>{job.schedule}</td>
                <td><time dateTime={job.last_started_at || undefined}>{formatDate(job.last_started_at)}</time></td>
                <td><time dateTime={job.last_finished_at || undefined}>{formatDate(job.last_finished_at)}</time></td>
                <td><span className={`settings-job-status is-${job.last_status}`}>{statusLabel(job.last_status)}</span></td>
              </tr>)}</tbody>
            </table>
            {!information.worker_jobs.length && <p className="settings-jobs-empty">No background jobs are configured.</p>}
          </div>
        </section>
      </div>}
    </div>
  )
}
