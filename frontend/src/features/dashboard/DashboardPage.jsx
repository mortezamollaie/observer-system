import { useEffect, useState } from 'react'
import {
  ArrowUpRight,
  Box,
  CircleAlert,
  Clock3,
  GitBranch,
  PauseCircle,
  RefreshCw,
  Server,
  Terminal,
  Wifi,
} from 'lucide-react'
import { toastAppError } from '../../app/errorNotifications.js'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'

function detailFrom(payload, fallback) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return fallback
}

function formatDate(value) {
  if (!value) return 'Never'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Unknown'
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

function connectionState(server) {
  if (!server.is_active) return { label: 'Paused', tone: 'paused' }
  if (server.last_ssh_status === 'success' && !server.is_stale) return { label: 'Online', tone: 'online' }
  if (server.last_ssh_status === 'failed') return { label: 'Connection failed', tone: 'failed' }
  if (server.is_stale) return { label: 'Stale check', tone: 'stale' }
  return { label: 'Not checked', tone: 'pending' }
}

function activityState(status) {
  const normalized = String(status || 'unknown').toLowerCase()
  if (normalized === 'connected') return { label: 'Connected', tone: 'online' }
  if (['success', 'completed'].includes(normalized)) return { label: 'Success', tone: 'online' }
  if (['failed', 'error'].includes(normalized)) return { label: 'Failed', tone: 'failed' }
  if (['running', 'queued', 'accepted'].includes(normalized)) return { label: normalized, tone: 'pending' }
  if (['ignored', 'skipped'].includes(normalized)) return { label: normalized, tone: 'paused' }
  if (normalized === 'not_configured') return { label: 'Not configured', tone: 'paused' }
  return { label: normalized.replaceAll('_', ' '), tone: 'stale' }
}

function ActivityStatus({ status }) {
  const state = activityState(status)
  return <span className={`dashboard-status dashboard-status-${state.tone}`}><i />{state.label}</span>
}

function MetricCell({ value }) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) {
    return <span className="dashboard-metric-empty">—</span>
  }
  const numericValue = Number(value)
  const tone = numericValue >= 90 ? 'critical' : numericValue >= 75 ? 'warning' : 'normal'
  return (
    <div className={`dashboard-metric dashboard-metric-${tone}`}>
      <span>{numericValue.toFixed(1)}%</span>
      <i><b style={{ width: `${Math.min(100, Math.max(0, numericValue))}%` }} /></i>
    </div>
  )
}

function SummaryCard({ icon: Icon, label, value, detail, tone = '' }) {
  return (
    <article className={`dashboard-summary-card${tone ? ` dashboard-summary-card-${tone}` : ''}`}>
      <span className="dashboard-summary-icon"><Icon size={17} aria-hidden="true" /></span>
      <div className="dashboard-summary-copy"><span>{label}</span><strong>{value}</strong><small>{detail}</small></div>
    </article>
  )
}

export default function DashboardPage({ user, onNavigate, onSessionExpired }) {
  const [summary, setSummary] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [refreshing, setRefreshing] = useState(false)
  const [refreshToken, setRefreshToken] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setLoadError('')
    if (!summary) setLoading(true)
    else setRefreshing(true)

    fetch('/api/v1/servers/dashboard/summary', {
      credentials: 'include',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}))
        if (response.status === 401) {
          onSessionExpired()
          throw new Error('Your session has ended. Sign in again to continue.')
        }
        if (!response.ok) throw new Error(detailFrom(payload, 'Observer could not load the dashboard. Try again.'))
        return payload
      })
      .then(setSummary)
      .catch((requestError) => {
        if (requestError.name !== 'AbortError') {
          setLoadError('failed')
          toastAppError(requestError, 'Observer could not load the dashboard. Try again.')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setLoading(false)
          setRefreshing(false)
        }
      })

    return () => controller.abort()
  }, [onSessionExpired, refreshToken])

  const servers = summary?.servers || []
  const notCheckedCount = servers.filter((server) => (
    server.is_active && !server.last_ssh_checked_at && server.last_ssh_status !== 'failed'
  )).length
  const needsAttention = Math.max(0, (summary?.active_servers || 0) - (summary?.ssh_reachable || 0) - notCheckedCount)
  const containerStatus = summary?.container_status
  const recentDeployments = summary?.recent_deployments || []
  const recentCommandRuns = summary?.recent_command_runs || []

  return (
    <div className="dashboard-page">
      <header className="dashboard-page-heading">
        <div>
          <h1>Dashboard</h1>
        </div>
        <div className="dashboard-page-actions">
          <button className="server-secondary-button" type="button" onClick={() => setRefreshToken((value) => value + 1)} disabled={loading || refreshing}>
            <RefreshCw className={refreshing ? 'server-spin' : ''} size={15} /> Refresh
          </button>
          {user?.is_admin && <button className="server-primary-button" type="button" onClick={() => onNavigate('/servers/new')}>
            <Server size={15} /> Add server
          </button>}
        </div>
      </header>

      <section className="dashboard-summary-grid" aria-label="Server fleet summary" aria-busy={loading}>
        <SummaryCard icon={Server} label="Total servers" value={summary?.total_servers ?? '—'} detail="Available in your workspace" />
        <SummaryCard icon={Wifi} label="Online" value={summary?.ssh_reachable ?? '—'} detail="Recent SSH checks succeeded" tone="online" />
        <SummaryCard icon={CircleAlert} label="Needs attention" value={summary ? needsAttention : '—'} detail="Failed or overdue checks" tone="attention" />
        <SummaryCard icon={PauseCircle} label="Monitoring paused" value={summary?.inactive_servers ?? '—'} detail="Inactive servers" tone="paused" />
      </section>

      <section className="dashboard-servers-section" aria-labelledby="dashboard-servers-title">
        <div className="dashboard-section-heading">
          <div><h2 id="dashboard-servers-title">Server overview</h2>{(!loading || summary) && <span>{servers.length} server{servers.length === 1 ? '' : 's'}</span>}</div>
          <button className="server-secondary-button dashboard-view-all" type="button" onClick={() => onNavigate('/servers')}>View all servers <ArrowUpRight size={14} /></button>
        </div>

        {servers.length > 0 ? (
          <div className="dashboard-table-wrap" aria-busy={loading || refreshing}>
            <table className="dashboard-table">
              <thead><tr>
                <th scope="col">Server</th>
                <th scope="col">Address</th>
                <th scope="col">Status</th>
                <th scope="col">CPU</th>
                <th scope="col">Memory</th>
                <th scope="col">Disk</th>
                <th scope="col">Last check</th>
                <th scope="col"><span className="server-visually-hidden">Report</span></th>
              </tr></thead>
              <tbody>{servers.map((server) => {
                const state = connectionState(server)
                const metrics = server.latest_metrics
                const environment = server.environment || server.group_name || server.owner || 'Linux server'
                return (
                  <tr key={server.id}>
                    <td><div className="dashboard-server-name"><span><Server size={15} /></span><div><strong>{server.name}</strong><small>{environment}</small></div></div></td>
                    <td><span className="dashboard-address">{server.address}:{server.ssh_port}</span></td>
                    <td><span className={`dashboard-status dashboard-status-${state.tone}`}><i />{state.label}</span></td>
                    <td><MetricCell value={metrics?.cpu_percent} /></td>
                    <td><MetricCell value={metrics?.memory_percent} /></td>
                    <td><MetricCell value={metrics?.disk_percent} /></td>
                    <td><span className="dashboard-last-check"><Clock3 size={13} /><span>{formatDate(server.last_ssh_checked_at)}</span></span></td>
                    <td><button className="dashboard-report-button" type="button" onClick={() => onNavigate(`/report?server_id=${server.id}`)} aria-label={`Open report for ${server.name}`}><ArrowUpRight size={15} /></button></td>
                  </tr>
                )
              })}</tbody>
            </table>
          </div>
        ) : loading ? (
          <LoadingState className="dashboard-empty dashboard-loading" spinnerSize={20}>Loading servers</LoadingState>
        ) : loadError ? (
          <div className="dashboard-empty"><button className="server-secondary-button" type="button" onClick={() => setRefreshToken((value) => value + 1)}>Retry loading server data</button></div>
        ) : (
          <div className="dashboard-empty">
            <span className="dashboard-empty-icon"><Server size={20} /></span>
            <strong>No servers yet</strong>
            <p>Add a server and complete SSH setup to start monitoring its status and resource usage.</p>
            {user?.is_admin && <button className="server-primary-button" type="button" onClick={() => onNavigate('/servers/new')}><Server size={15} /> Add your first server</button>}
          </div>
        )}
      </section>

      <section className={`dashboard-insights-grid${!user?.is_admin ? ' dashboard-insights-grid-limited' : ''}`} aria-label="Infrastructure and activity status" aria-busy={loading || refreshing}>
        <article className="dashboard-insight-card">
          <div className="dashboard-insight-heading">
            <span className="dashboard-insight-icon"><Box size={16} aria-hidden="true" /></span>
            <div><h2>Container status</h2><span>{containerStatus ? `${containerStatus.total} in saved inventory` : 'Saved inventory'}</span></div>
          </div>
          <div className="dashboard-container-stats">
            <div className="dashboard-container-stat dashboard-container-stat-running"><span>Running</span><strong>{containerStatus?.running ?? (summary ? 0 : '—')}</strong></div>
            <div className="dashboard-container-stat dashboard-container-stat-stopped"><span>Stopped</span><strong>{containerStatus?.stopped ?? (summary ? 0 : '—')}</strong></div>
            <div className="dashboard-container-stat"><span>Other</span><strong>{containerStatus?.other ?? (summary ? 0 : '—')}</strong></div>
          </div>
        </article>

        {user?.is_admin && <article className="dashboard-insight-card dashboard-activity-card">
          <div className="dashboard-insight-heading">
            <span className="dashboard-insight-icon"><GitBranch size={16} aria-hidden="true" /></span>
            <div><h2>Recent deployments</h2><span>Latest 5 webhook deliveries</span></div>
            <button className="dashboard-insight-link" type="button" onClick={() => onNavigate('/auto-deploy')}>View all <ArrowUpRight size={13} /></button>
          </div>
          {recentDeployments.length ? <ul className="dashboard-activity-list">
            {recentDeployments.map((deployment) => (
              <li key={deployment.id}>
                <div className="dashboard-activity-copy">
                  <strong>{deployment.project_name}</strong>
                  <span>{deployment.provider} · {deployment.branch || 'Unknown branch'} · {deployment.event_name || 'event'}</span>
                </div>
                <div className="dashboard-activity-meta"><ActivityStatus status={deployment.status} /><time dateTime={deployment.received_at}>{formatDate(deployment.received_at)}</time></div>
              </li>
            ))}
          </ul> : <div className="dashboard-activity-empty">No deployment activity yet.</div>}
        </article>}

        <article className="dashboard-insight-card dashboard-activity-card">
          <div className="dashboard-insight-heading">
            <span className="dashboard-insight-icon"><Terminal size={16} aria-hidden="true" /></span>
            <div><h2>Recent command runs</h2><span>Latest 5 executions</span></div>
            <button className="dashboard-insight-link" type="button" onClick={() => onNavigate('/commands')}>View all <ArrowUpRight size={13} /></button>
          </div>
          {recentCommandRuns.length ? <ul className="dashboard-activity-list">
            {recentCommandRuns.map((run) => (
              <li key={run.id}>
                <div className="dashboard-activity-copy">
                  <strong>{run.project_name}</strong>
                  <span>{run.server_name || `Execution #${run.id}`}</span>
                </div>
                <div className="dashboard-activity-meta"><ActivityStatus status={run.status} /><time dateTime={run.started_at}>{formatDate(run.started_at)}</time></div>
              </li>
            ))}
          </ul> : <div className="dashboard-activity-empty">No command runs yet.</div>}
        </article>
      </section>

    </div>
  )
}
