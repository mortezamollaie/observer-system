import { useCallback, useEffect, useRef, useState } from 'react'
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Clock3,
  LoaderCircle,
  RefreshCw,
  Server,
  Zap,
} from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import { LoadingState, LoadingSpinner } from '../../components/ui/LoadingSpinner.jsx'

const SAMPLE_PAGE_SIZE = 20
const EMPTY_CHART_POINTS = []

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

function formatAxisDate(value) {
  if (!value) return ''
  const date = new Date(Number(value) * 1000)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }).format(date)
}

function formatBytes(value) {
  if (value === null || value === undefined || Number.isNaN(Number(value))) return '—'
  const bytes = Number(value)
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB', 'PB']
  let amount = bytes / 1024
  let unit = units[0]
  for (let index = 1; amount >= 1024 && index < units.length; index += 1) {
    amount /= 1024
    unit = units[index]
  }
  return `${amount.toFixed(amount >= 10 ? 0 : 1)} ${unit}`
}

function formatPercent(value) {
  return value === null || value === undefined ? '—' : `${Number(value).toFixed(1)}%`
}

function formatResource(used, total) {
  if (used === null || used === undefined || total === null || total === undefined) return '—'
  return `${formatBytes(used)} / ${formatBytes(total)}`
}

function MetricChart({ title, metricIndex, points, color, loading, dark = false }) {
  const canvasRef = useRef(null)

  useEffect(() => {
    const canvas = canvasRef.current
    const container = canvas?.parentElement
    if (!canvas || !container) return undefined

    function drawChart() {
      const width = container.getBoundingClientRect().width
      if (!width) return
      const height = 168
      const pixelRatio = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round(width * pixelRatio)
      canvas.height = Math.round(height * pixelRatio)
      const context = canvas.getContext('2d')
      if (!context) return
      context.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0)
      context.clearRect(0, 0, width, height)

      const left = 36
      const right = width - 8
      const top = 8
      const bottom = 137
      context.font = '9px DM Sans, sans-serif'
      context.textAlign = 'right'
      context.textBaseline = 'middle'
      for (const value of [0, 25, 50, 75, 100]) {
        const y = bottom - (value / 100) * (bottom - top)
        context.beginPath()
        context.strokeStyle = dark ? '#283342' : '#eeede9'
        context.lineWidth = 1
        context.moveTo(left, y)
        context.lineTo(right, y)
        context.stroke()
        context.fillStyle = dark ? '#8e9bab' : '#95948e'
        context.fillText(String(value), left - 7, y)
      }

      if (!points.length) return
      const firstTime = Number(points[0][0])
      const lastTime = Number(points[points.length - 1][0])
      const duration = Math.max(1, lastTime - firstTime)
      context.beginPath()
      context.strokeStyle = color
      context.lineWidth = 2
      context.lineJoin = 'round'
      context.lineCap = 'round'
      let connected = false
      for (const point of points) {
        const x = left + ((Number(point[0]) - firstTime) / duration) * (right - left)
        const value = point[metricIndex]
        if (point[4] !== 1 || value === null || value === undefined) {
          connected = false
          if (point[4] === 0) {
            context.stroke()
            context.beginPath()
            context.strokeStyle = dark ? '#f43f5e' : '#b64c42'
            context.lineWidth = 1
            context.moveTo(x, bottom + 4)
            context.lineTo(x, bottom + 13)
            context.stroke()
            context.beginPath()
            context.strokeStyle = color
            context.lineWidth = 2
          }
          continue
        }
        const y = bottom - (Math.min(100, Math.max(0, Number(value))) / 100) * (bottom - top)
        if (connected) context.lineTo(x, y)
        else context.moveTo(x, y)
        connected = true
      }
      context.stroke()
    }

    drawChart()
    const observer = new ResizeObserver(drawChart)
    observer.observe(container)
    return () => observer.disconnect()
  }, [color, dark, metricIndex, points])

  return (
    <section className="report-chart-card" aria-label={`${title} chart`} aria-busy={loading}>
      <div className="report-chart-heading"><div><h3>{title}</h3>{!loading && <p>One point per SSH check · {points.length.toLocaleString()} checks</p>}</div><span className="report-chart-unit">%</span></div>
      {loading ? <LoadingState className="report-empty-chart" spinnerSize={19}>Loading check history</LoadingState> : points.length === 0 ? <p className="report-empty-chart">No resource samples in this period.</p> : (
        <div className="report-chart-wrap">
          <canvas ref={canvasRef} className="report-chart-canvas" role="img" aria-label={`${title} for each of ${points.length} SSH checks`} />
          <div className="report-chart-time"><span>{formatAxisDate(points[0]?.[0])}</span><span>{formatAxisDate(points[points.length - 1]?.[0])}</span></div>
        </div>
      )}
    </section>
  )
}

function SummaryMetric({ title, value, detail, tone }) {
  return <article className="report-summary-card"><span>{title}</span><strong className={tone || ''}>{value}</strong><small>{detail}</small></article>
}

export default function ServerReportsPage({ user, onSessionExpired, theme = 'light' }) {
  const dark = theme === 'dark'
  const [servers, setServers] = useState([])
  const [serverId, setServerId] = useState(() => new URLSearchParams(window.location.search).get('server_id') || '')
  const [serverReloadToken, setServerReloadToken] = useState(0)
  const [hours, setHours] = useState(168)
  const [samplePage, setSamplePage] = useState(1)
  const [history, setHistory] = useState(null)
  const [serverLoading, setServerLoading] = useState(true)
  const [historyLoading, setHistoryLoading] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [fetchingNow, setFetchingNow] = useState(false)
  const [refreshToken, setRefreshToken] = useState(0)

  const request = useCallback(async (path, options = {}) => {
    const response = await fetch(path, {
      ...options,
      credentials: 'include',
      cache: 'no-store',
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
    })
    const payload = await response.json().catch(() => ({}))
    if (response.status === 401) {
      onSessionExpired()
      throw new Error('Your session has ended. Sign in again to continue.')
    }
    if (!response.ok) throw new Error(detailFrom(payload, 'Observer could not complete the request. Try again.'))
    return payload
  }, [onSessionExpired])

  useEffect(() => {
    const controller = new AbortController()
    setServerLoading(true)
    request('/api/v1/servers', { signal: controller.signal })
      .then((items) => {
        setServers(items)
        setServerId((current) => {
          if (current && items.some((server) => String(server.id) === current)) return current
          return items.length ? String(items[0].id) : ''
        })
      })
      .catch((error) => { if (error.name !== 'AbortError') { setLoadError(error.message); toast.error(error.message || 'Could not load servers.') } })
      .finally(() => { if (!controller.signal.aborted) setServerLoading(false) })
    return () => controller.abort()
  }, [request, serverReloadToken])

  useEffect(() => {
    if (!serverId) {
      setHistory(null)
      return undefined
    }
    const controller = new AbortController()
    setHistoryLoading(true)
    setHistory(null)
    setLoadError('')
    const params = new URLSearchParams({ hours: String(hours), sample_page: String(samplePage), sample_page_size: String(SAMPLE_PAGE_SIZE) })
    request(`/api/v1/servers/${serverId}/metrics?${params}`, { signal: controller.signal })
      .then((result) => {
        if (result.sample_page !== samplePage) setSamplePage(result.sample_page)
        setHistory(result)
      })
      .catch((error) => { if (error.name !== 'AbortError') { setLoadError(error.message); toast.error(error.message || 'Could not load server reports.') } })
      .finally(() => { if (!controller.signal.aborted) setHistoryLoading(false) })
    return () => controller.abort()
  }, [hours, refreshToken, request, samplePage, serverId])

  const selectedServer = servers.find((server) => String(server.id) === serverId)

  function selectServer(nextId) {
    setServerId(nextId)
    setSamplePage(1)
    const nextUrl = new URL(window.location.href)
    if (nextId) nextUrl.searchParams.set('server_id', nextId)
    else nextUrl.searchParams.delete('server_id')
    window.history.replaceState(window.history.state, '', `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`)
  }

  async function fetchNow() {
    if (!selectedServer) return
    setFetchingNow(true)
    setLoadError('')
    try {
      const check = await request(`/api/v1/servers/${selectedServer.id}/check`, { method: 'POST' })
      setServers((current) => current.map((server) => server.id === check.id ? {
        ...server,
        last_ssh_checked_at: check.checked_at,
        last_ssh_status: check.status,
        last_ssh_error: check.error_message,
        last_ssh_latency_ms: check.latency_ms,
      } : server))
      if (check.status === 'success') toast.success('Resource metrics fetched successfully.')
      else if (check.host_key_fingerprint && !check.host_key_trusted) toast.error('SSH host verification is required. Open Servers to verify the fingerprint.')
      else toast.error(check.error_message || 'SSH check failed.')
      setSamplePage(1)
      setRefreshToken((current) => current + 1)
    } catch (error) {
      toast.error(error.message || 'Could not fetch server metrics.')
    } finally {
      setFetchingNow(false)
    }
  }

  const latest = history?.latest_successful_sample
  const totalPages = history?.sample_pages || 0
  const rows = history?.samples || []

  return (
    <div className="servers-page report-page">
      <header className="servers-page-heading report-page-heading">
        <div>
          <h1>Server reports</h1>
        </div>
        <div className="report-refresh-actions">
          <button className="server-secondary-button" type="button" onClick={() => { if (serverId) setRefreshToken((current) => current + 1); else setServerReloadToken((current) => current + 1) }} disabled={serverLoading || historyLoading || fetchingNow}>
            {historyLoading ? <LoaderCircle className="server-spin" size={15} /> : <RefreshCw size={15} />} Refresh
          </button>
          {user?.is_admin && <button className="server-primary-button" type="button" onClick={fetchNow} disabled={!serverId || fetchingNow || historyLoading}>
            {fetchingNow ? <LoaderCircle className="server-spin" size={15} /> : <Zap size={15} />}
            {fetchingNow ? 'Fetching…' : 'Fetch now'}
          </button>}
        </div>
      </header>

      <section className="report-controls" aria-label="Report filters">
        <div className="report-server-select"><span><Server size={14} /> Server</span>
          <CustomSelect value={serverId} onChange={selectServer} options={servers.map((server) => ({ value: String(server.id), label: server.name, detail: server.address }))} placeholder={servers.length ? 'Choose a server' : 'No servers available'} ariaLabel="Select report server" disabled={serverLoading || servers.length === 0} />
        </div>
        <div className="report-range-control"><span><Clock3 size={14} /> Period</span><div role="group" aria-label="Report time range">{[[24, '24h'], [168, '7 days']].map(([range, label]) => <button key={range} type="button" aria-label={label} aria-pressed={hours === range} className={hours === range ? 'active' : ''} onClick={() => { setHours(range); setSamplePage(1) }}>{label}</button>)}</div></div>
      </section>

      {serverLoading && <LoadingState className="report-initial-loading">Loading servers…</LoadingState>}
      {!serverLoading && servers.length === 0 && !loadError && <section className="report-empty-state"><Activity size={24} /><h2>No servers to report</h2><p>Connected servers will appear here after SSH setup succeeds.</p></section>}

      {selectedServer && (
        <>
          <div className="report-section-heading"><div><h2>{selectedServer.name}</h2><p>{selectedServer.address}:{selectedServer.ssh_port} · Global interval: {history?.interval_minutes ?? selectedServer.ssh_check_interval_minutes} minute{(history?.interval_minutes ?? selectedServer.ssh_check_interval_minutes) === 1 ? '' : 's'}</p></div><span className={`report-connection-state ${!selectedServer.is_active ? 'paused' : history?.latest_sample?.status === 'success' ? 'success' : history?.latest_sample?.status === 'failed' ? 'failed' : ''}`} role={historyLoading ? 'status' : undefined} aria-label={historyLoading ? 'Loading report status' : undefined}>{!selectedServer.is_active ? 'Monitoring paused' : history?.latest_sample?.status === 'success' ? 'Last check succeeded' : history?.latest_sample?.status === 'failed' ? 'Last check failed' : historyLoading ? <LoadingSpinner size={14} /> : 'No checks yet'}{historyLoading && <span className="server-visually-hidden">Loading report status</span>}</span></div>

          {!selectedServer.is_active && <p className="report-latest-error report-paused-note"><CircleAlert size={15} />Monitoring is paused for this server. Turn it on from the Servers page to resume scheduled SSH checks.</p>}

          <section className="report-summary-grid" aria-label="Latest resource usage">
            <SummaryMetric title="CPU" value={formatPercent(latest?.cpu_percent)} detail={`Successful sample · ${formatDate(latest?.collected_at)}`} />
            <SummaryMetric title="Memory" value={formatPercent(latest?.memory_percent)} detail={`${formatResource(latest?.memory_used_bytes, latest?.memory_total_bytes)} · ${formatDate(latest?.collected_at)}`} />
            <SummaryMetric title="Disk" value={formatPercent(latest?.disk_percent)} detail={`${formatResource(latest?.disk_used_bytes, latest?.disk_total_bytes)} · ${formatDate(latest?.collected_at)}`} />
            <SummaryMetric title="Failed checks" value={history?.failed_samples ?? '—'} detail={`${history?.total_samples ?? 0} total checks in period`} tone={history?.failed_samples ? 'report-warning-value' : ''} />
          </section>

          {history?.latest_sample?.status === 'failed' && <p className="report-latest-error"><CircleAlert size={15} />Latest attempt ({formatDate(history.latest_sample.collected_at)}): {history.latest_sample.error_message || 'SSH check failed.'}</p>}

          <section className="report-chart-grid" aria-label="Resource charts">
            <MetricChart title="CPU usage" metricIndex={1} points={history?.chart_points || EMPTY_CHART_POINTS} color={dark ? '#22d3ee' : '#315dd4'} dark={dark} loading={historyLoading && !history} />
            <MetricChart title="Memory usage" metricIndex={2} points={history?.chart_points || EMPTY_CHART_POINTS} color={dark ? '#facc15' : '#18866e'} dark={dark} loading={historyLoading && !history} />
            <MetricChart title="Disk usage" metricIndex={3} points={history?.chart_points || EMPTY_CHART_POINTS} color={dark ? '#ff808e' : '#b16a24'} dark={dark} loading={historyLoading && !history} />
          </section>

          <section className="report-samples-section">
            <div className="report-table-heading"><div><h2>Connection samples</h2><p>Newest first · 20 records per page · retained for 7 days.</p></div><span>{history?.sample_count ?? 0} records</span></div>
            {historyLoading && !history ? <LoadingState className="report-table-loading" spinnerSize={17}>Loading samples</LoadingState> : rows.length === 0 ? <div className="report-table-empty">No connection samples in this period.</div> : (
              <div className="report-table-scroll"><table className="report-table"><thead><tr><th>Checked at</th><th>Status</th><th>CPU</th><th>Memory</th><th>RAM used / total</th><th>Disk</th><th>Disk used / total</th><th>Details</th></tr></thead><tbody>{rows.map((sample) => <tr key={sample.collected_at}>
                <td>{formatDate(sample.collected_at)}</td>
                <td><span className={`server-status ${sample.status === 'success' ? 'server-status-success' : 'server-status-failed'}`}><i />{sample.status === 'success' ? 'Succeeded' : 'Failed'}</span></td>
                <td>{formatPercent(sample.cpu_percent)}</td>
                <td>{formatPercent(sample.memory_percent)}</td>
                <td>{formatResource(sample.memory_used_bytes, sample.memory_total_bytes)}</td>
                <td>{formatPercent(sample.disk_percent)}</td>
                <td>{formatResource(sample.disk_used_bytes, sample.disk_total_bytes)}</td>
                <td className="report-sample-details">{sample.status === 'failed' ? sample.error_message || 'SSH check failed.' : `Load ${sample.load_1m ?? '—'}`}</td>
              </tr>)}</tbody></table></div>
            )}
            <div className="report-pagination"><span>{history?.sample_count ? `Page ${history?.sample_page ?? samplePage} of ${totalPages}` : 'No records'}</span><div><button type="button" className="server-page-button" aria-label="Previous samples" onClick={() => setSamplePage((current) => Math.max(1, current - 1))} disabled={(history?.sample_page ?? samplePage) <= 1 || historyLoading}><ChevronLeft size={16} /></button><button type="button" className="server-page-button" aria-label="Next samples" onClick={() => setSamplePage((current) => Math.min(totalPages, current + 1))} disabled={(history?.sample_page ?? samplePage) >= totalPages || historyLoading}><ChevronRight size={16} /></button></div></div>
          </section>
        </>
      )}
    </div>
  )
}
