import { useEffect, useState } from 'react'
import toast from 'react-hot-toast'
import { Activity, AlertTriangle, Bell, Check, Clock3, FileText, Plus, RefreshCw, ShieldCheck, Trash2, Wrench } from 'lucide-react'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'

const emptyProbe = { name: '', kind: 'tcp', port: '80', path: '/', expected_status: '200', interval_minutes: '5', is_active: true }
const emptyAlerts = { failure_threshold: '3', notify_recovery: true, channel_name: 'Operations', webhook_url: '', clear_webhook: false, quiet_start: '', quiet_end: '', timezone: 'UTC', cpu_threshold: '', memory_threshold: '', disk_threshold: '', network_rx_threshold_bytes: '', network_tx_threshold_bytes: '', consecutive_metric_samples: '2' }
const checkKinds = [
  { value: 'tcp', label: 'TCP port', detail: 'Check whether a port accepts a connection' },
  { value: 'http', label: 'HTTP', detail: 'Check an HTTP path and expected status' },
  { value: 'https', label: 'HTTPS', detail: 'Check an HTTPS path and expected status' },
]
const actionOptions = [
  { value: 'service_status', label: 'Check service status' },
  { value: 'service_start', label: 'Start service' },
  { value: 'service_restart', label: 'Restart service' },
  { value: 'service_stop', label: 'Stop service' },
]

function localDate(value) {
  return value ? new Intl.DateTimeFormat(document.documentElement.lang === 'fa' ? 'fa-IR' : 'en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—'
}

export default function ServerToolsPage({ onSessionExpired }) {
  const [servers, setServers] = useState([])
  const [serverId, setServerId] = useState('')
  const [probes, setProbes] = useState([])
  const [alerts, setAlerts] = useState(emptyAlerts)
  const [windows, setWindows] = useState([])
  const [audit, setAudit] = useState([])
  const [probeForm, setProbeForm] = useState(emptyProbe)
  const [maintenance, setMaintenance] = useState({ starts_at: '', ends_at: '', description: '' })
  const [unit, setUnit] = useState('')
  const [lines, setLines] = useState('100')
  const [operation, setOperation] = useState({ action: 'service_status', unit: '' })
  const [logs, setLogs] = useState(null)
  const [operationResult, setOperationResult] = useState(null)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  async function request(path, options = {}) {
    const response = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...options.headers } })
    const payload = response.status === 204 ? {} : await response.json().catch(() => ({}))
    if (response.status === 401) { onSessionExpired(); throw new Error('Your session expired. Sign in again.') }
    if (!response.ok) throw new Error(payload.detail || 'The request could not be completed.')
    return payload
  }

  useEffect(() => {
    request('/api/v1/servers').then((items) => {
      setServers(items)
      if (items.length) setServerId(String(items[0].id))
    }).catch((loadError) => toast.error(loadError.message)).finally(() => setLoading(false))
  }, [])

  async function loadTools(id = serverId) {
    if (!id) return
    setLoading(true)
    try {
      const base = '/api/v1/servers/' + id
      const [probeData, alertData, windowData, auditData] = await Promise.all([
        request(base + '/probes'), request(base + '/alerts'), request(base + '/maintenance'), request(base + '/audit'),
      ])
      setProbes(probeData)
      setAlerts({
        ...emptyAlerts,
        ...alertData,
        failure_threshold: String(alertData.failure_threshold),
        consecutive_metric_samples: String(alertData.consecutive_metric_samples),
        cpu_threshold: alertData.cpu_threshold == null ? '' : String(alertData.cpu_threshold),
        memory_threshold: alertData.memory_threshold == null ? '' : String(alertData.memory_threshold),
        disk_threshold: alertData.disk_threshold == null ? '' : String(alertData.disk_threshold),
        network_rx_threshold_bytes: alertData.network_rx_threshold_bytes == null ? '' : String(alertData.network_rx_threshold_bytes),
        network_tx_threshold_bytes: alertData.network_tx_threshold_bytes == null ? '' : String(alertData.network_tx_threshold_bytes),
      })
      setWindows(windowData)
      setAudit(auditData)
    } catch (loadError) { toast.error(loadError.message) }
    finally { setLoading(false) }
  }
  useEffect(() => { if (serverId) loadTools(serverId) }, [serverId])

  async function saveAlerts(event) {
    event.preventDefault()
    setSaving(true)
    try {
      const payload = { ...alerts, failure_threshold: Number(alerts.failure_threshold), consecutive_metric_samples: Number(alerts.consecutive_metric_samples) }
      for (const key of ['cpu_threshold', 'memory_threshold', 'disk_threshold', 'network_rx_threshold_bytes', 'network_tx_threshold_bytes']) payload[key] = alerts[key] === '' ? null : Number(alerts[key])
      const saved = await request('/api/v1/servers/' + serverId + '/alerts', { method: 'PUT', body: JSON.stringify(payload) })
      setAlerts((current) => ({ ...current, webhook_url: '', clear_webhook: false, webhook_configured: saved.webhook_configured }))
      toast.success('Alert policy saved.')
    } catch (saveError) { toast.error(saveError.message) }
    finally { setSaving(false) }
  }

  async function addProbe(event) {
    event.preventDefault()
    try {
      await request('/api/v1/servers/' + serverId + '/probes', { method: 'POST', body: JSON.stringify({ ...probeForm, port: Number(probeForm.port), expected_status: Number(probeForm.expected_status), interval_minutes: Number(probeForm.interval_minutes) }) })
      setProbeForm(emptyProbe)
      toast.success('Service check added.')
      await loadTools()
    } catch (saveError) { toast.error(saveError.message) }
  }

  async function checkProbe(probe) {
    try {
      const result = await request('/api/v1/servers/' + serverId + '/probes/' + probe.id + '/check', { method: 'POST' })
      const message = probe.name + ' is ' + result.status + (result.latency_ms == null ? '' : ' · ' + result.latency_ms + ' ms')
      if (result.status === 'success') toast.success(message)
      else toast.error(message)
      await loadTools()
    } catch (checkError) { toast.error(checkError.message) }
  }

  async function removeProbe(probe) {
    try { await request('/api/v1/servers/' + serverId + '/probes/' + probe.id, { method: 'DELETE' }); toast.success('Service check deleted.'); await loadTools() }
    catch (removeError) { toast.error(removeError.message) }
  }

  async function addMaintenance(event) {
    event.preventDefault()
    try {
      await request('/api/v1/servers/' + serverId + '/maintenance', { method: 'POST', body: JSON.stringify({ ...maintenance, starts_at: new Date(maintenance.starts_at).toISOString(), ends_at: new Date(maintenance.ends_at).toISOString() }) })
      setMaintenance({ starts_at: '', ends_at: '', description: '' })
      toast.success('Maintenance window added.')
      await loadTools()
    } catch (maintenanceError) { toast.error(maintenanceError.message) }
  }

  async function deleteMaintenance(windowId) {
    try { await request('/api/v1/servers/' + serverId + '/maintenance/' + windowId, { method: 'DELETE' }); toast.success('Maintenance window deleted.'); await loadTools() }
    catch (deleteError) { toast.error(deleteError.message) }
  }

  async function loadLogs(event) {
    event.preventDefault()
    try {
      setLogs(await request('/api/v1/servers/' + serverId + '/logs?unit=' + encodeURIComponent(unit) + '&lines=' + lines))
    } catch (logError) { toast.error(logError.message) }
  }

  async function runOperation(event) {
    event.preventDefault()
    const needsConfirm = operation.action !== 'service_status'
    if (needsConfirm && !window.confirm('Run ' + operation.action.replace('service_', '') + ' for ' + operation.unit + ' on ' + (servers.find((item) => String(item.id) === serverId)?.name || 'server') + '?')) return
    try {
      const result = await request('/api/v1/servers/' + serverId + '/operations', { method: 'POST', body: JSON.stringify({ ...operation, confirm: needsConfirm }) })
      setOperationResult(result)
      if (result.status === 'success') toast.success('Operation completed.')
      else toast.error('Operation ' + result.status + '.')
      await loadTools()
    } catch (operationError) { toast.error(operationError.message); await loadTools() }
  }

  const selectedServer = servers.find((server) => String(server.id) === serverId)
  const isHttpProbe = probeForm.kind !== 'tcp'
  return <div className="server-page-frame">
    <section className="page-heading"><div><h1>Server tools</h1><p className="muted">Configure alerts and service checks, inspect logs, and run audited operations.</p></div><button className="secondary-button" onClick={() => loadTools()} disabled={loading}><RefreshCw size={16} /> Refresh</button></section>
    <section className="server-tools-selector"><label>Server<CustomSelect value={serverId} onChange={setServerId} options={servers.map((server) => ({ value: String(server.id), label: server.name, detail: server.address }))} placeholder="Choose a server" ariaLabel="Choose server to manage" /></label>{selectedServer && <span className="server-tools-selected">{selectedServer.environment || 'No environment'} · {selectedServer.owner || 'No team owner'}</span>}</section>
    {loading ? <LoadingState className="server-tools-loading" spinnerSize={19}>Loading servers</LoadingState> : !servers.length ? <p className="empty-state">Register a server before configuring server tools.</p> : serverId && <>
      <section className="server-tools-section" aria-labelledby="service-checks-title">
        <div className="section-heading"><div><h2 id="service-checks-title">Service and port checks</h2><p className="muted">Scheduled TCP, HTTP, and HTTPS checks target this server.</p></div></div>
        <div className="server-tools-columns"><form className="command-editor" onSubmit={addProbe}>
          <h3>Add a service check</h3><label>Name<input required maxLength="160" value={probeForm.name} onChange={(event) => setProbeForm({ ...probeForm, name: event.target.value })} placeholder="Public API" /></label>
          <label>Check type<CustomSelect value={probeForm.kind} onChange={(kind) => setProbeForm({ ...probeForm, kind, port: kind === 'https' ? '443' : kind === 'http' ? '80' : probeForm.port })} options={checkKinds} ariaLabel="Select service check type" /></label>
          <div className="form-columns"><label>Port<input type="number" min="1" max="65535" required value={probeForm.port} onChange={(event) => setProbeForm({ ...probeForm, port: event.target.value })} /></label>{isHttpProbe && <label>Expected HTTP status<input type="number" min="100" max="599" required value={probeForm.expected_status} onChange={(event) => setProbeForm({ ...probeForm, expected_status: event.target.value })} /></label>}</div>
          {isHttpProbe && <label>Path<input required maxLength="500" value={probeForm.path} onChange={(event) => setProbeForm({ ...probeForm, path: event.target.value })} placeholder="/" /></label>}
          <label>Check interval · minutes<input type="number" min="1" max="10080" value={probeForm.interval_minutes} onChange={(event) => setProbeForm({ ...probeForm, interval_minutes: event.target.value })} /></label>
          <button className="primary-button compact" type="submit"><Plus size={15} /> Add check</button>
        </form>
        <div className="probe-list">{probes.length ? probes.map((probe) => <article className="probe-row" key={probe.id}>
          <div className="probe-row-heading"><span className={'probe-state ' + probe.last_status}><i />{probe.last_status}</span><div><strong>{probe.name}</strong><small>{probe.kind.toUpperCase()} · port {probe.port}{probe.kind !== 'tcp' ? ' · ' + probe.path : ''} · every {probe.interval_minutes} min</small></div></div>
          <div className="probe-history-strip">{probe.history.slice(0, 12).map((item, index) => <span key={item.checked_at + index} className={'history-tick ' + item.status} title={localDate(item.checked_at) + ' · ' + item.status + ' · ' + (item.latency_ms || '—') + ' ms'} />)}</div>
          <div className="bucket-actions"><button className="text-button" onClick={() => checkProbe(probe)}>Check now</button><button className="icon-button" aria-label={'Delete ' + probe.name} onClick={() => removeProbe(probe)}><Trash2 size={14} /></button></div>
        </article>) : <p className="empty-state">No service checks configured yet.</p>}</div></div>
      </section>

      <section className="server-tools-section" aria-labelledby="alerts-title">
        <div className="section-heading"><div><h2 id="alerts-title">Alert policy</h2><p className="muted">Notify after repeated SSH failures, recovery, or sustained resource pressure.</p></div></div>
        <form className="server-alert-form" onSubmit={saveAlerts}>
          <div className="form-columns"><label>Failures before alert<input type="number" min="1" max="20" value={alerts.failure_threshold} onChange={(event) => setAlerts({ ...alerts, failure_threshold: event.target.value })} /></label><label>Metric samples before alert<input type="number" min="1" max="10" value={alerts.consecutive_metric_samples} onChange={(event) => setAlerts({ ...alerts, consecutive_metric_samples: event.target.value })} /></label><label>Channel name<input required maxLength="120" value={alerts.channel_name} onChange={(event) => setAlerts({ ...alerts, channel_name: event.target.value })} /></label><label>Webhook endpoint<input type="url" value={alerts.webhook_url} onChange={(event) => setAlerts({ ...alerts, webhook_url: event.target.value })} placeholder={alerts.webhook_configured ? 'Already configured · enter to replace' : 'https://hooks.example/...'} /><small>{alerts.webhook_configured ? 'Stored encrypted. Leave blank to keep current endpoint.' : 'Slack, Discord, Mattermost compatible webhook.'}</small></label></div>
          {alerts.webhook_configured && <label className="active-control"><span><strong>Remove configured webhook</strong></span><input type="checkbox" checked={alerts.clear_webhook} onChange={(event) => setAlerts({ ...alerts, clear_webhook: event.target.checked })} /></label>}
          <div className="form-columns"><label>Quiet hours start<input type="time" value={alerts.quiet_start} onChange={(event) => setAlerts({ ...alerts, quiet_start: event.target.value })} /></label><label>Quiet hours end<input type="time" value={alerts.quiet_end} onChange={(event) => setAlerts({ ...alerts, quiet_end: event.target.value })} /></label><label>Quiet-hours timezone<input required maxLength="80" value={alerts.timezone} onChange={(event) => setAlerts({ ...alerts, timezone: event.target.value })} placeholder="Asia/Tehran" /></label></div>
          <div className="server-threshold-grid"><label>CPU threshold · %<input type="number" min="0" max="100" value={alerts.cpu_threshold} onChange={(event) => setAlerts({ ...alerts, cpu_threshold: event.target.value })} placeholder="Off" /></label><label>Memory threshold · %<input type="number" min="0" max="100" value={alerts.memory_threshold} onChange={(event) => setAlerts({ ...alerts, memory_threshold: event.target.value })} placeholder="Off" /></label><label>Disk threshold · %<input type="number" min="0" max="100" value={alerts.disk_threshold} onChange={(event) => setAlerts({ ...alerts, disk_threshold: event.target.value })} placeholder="Off" /></label><label>Network RX · B/s<input type="number" min="0" value={alerts.network_rx_threshold_bytes} onChange={(event) => setAlerts({ ...alerts, network_rx_threshold_bytes: event.target.value })} placeholder="Off" /></label><label>Network TX · B/s<input type="number" min="0" value={alerts.network_tx_threshold_bytes} onChange={(event) => setAlerts({ ...alerts, network_tx_threshold_bytes: event.target.value })} placeholder="Off" /></label></div>
          <label className="active-control"><span><strong>Notify when service recovers</strong><small>Send one resolved notification when an active alert clears.</small></span><input type="checkbox" checked={alerts.notify_recovery} onChange={(event) => setAlerts({ ...alerts, notify_recovery: event.target.checked })} /></label>
          <button className="primary-button compact" disabled={saving}><Bell size={15} />{saving ? 'Saving…' : 'Save alert policy'}</button>
        </form>
        <div className="maintenance-block"><div><h3>Maintenance windows</h3><p>Mute server alerts for a planned, one-off window.</p></div>
          <form className="maintenance-form" onSubmit={addMaintenance}><label>Starts<input required type="datetime-local" value={maintenance.starts_at} onChange={(event) => setMaintenance({ ...maintenance, starts_at: event.target.value })} /></label><label>Ends<input required type="datetime-local" value={maintenance.ends_at} onChange={(event) => setMaintenance({ ...maintenance, ends_at: event.target.value })} /></label><label>Description<input maxLength="500" value={maintenance.description} onChange={(event) => setMaintenance({ ...maintenance, description: event.target.value })} placeholder="Planned deployment" /></label><button className="secondary-button compact" type="submit">Add window</button></form>
          {windows.map((windowItem) => <div className="maintenance-window" key={windowItem.id}><span><Clock3 size={15} />{localDate(windowItem.starts_at)} – {localDate(windowItem.ends_at)}</span><small>{windowItem.description || 'Planned maintenance'}</small><button className="icon-button" aria-label="Remove maintenance window" onClick={() => deleteMaintenance(windowItem.id)}><Trash2 size={14} /></button></div>)}
        </div>
      </section>

      <section className="server-tools-section" aria-labelledby="service-logs-title">
        <div className="section-heading"><div><h2 id="service-logs-title">Service logs and operations</h2><p className="muted">Read systemd logs or run the allowlisted service actions. Every action is audited.</p></div></div>
        <div className="server-tools-columns">
          <form className="command-editor" onSubmit={loadLogs}><h3><FileText size={16} /> Read service logs</h3><label>systemd unit<input required maxLength="160" value={unit} onChange={(event) => setUnit(event.target.value)} placeholder="nginx.service" /></label><label>Last lines<input type="number" min="1" max="500" value={lines} onChange={(event) => setLines(event.target.value)} /></label><button className="secondary-button compact" type="submit">Load logs</button></form>
          <form className="command-editor" onSubmit={runOperation}><h3><Wrench size={16} /> Approved service operation</h3><label>Action<CustomSelect value={operation.action} onChange={(action) => setOperation({ ...operation, action })} options={actionOptions} ariaLabel="Choose service action" /></label><label>systemd unit<input required maxLength="160" value={operation.unit} onChange={(event) => setOperation({ ...operation, unit: event.target.value })} placeholder="nginx.service" /></label><button className={operation.action === 'service_status' ? 'secondary-button compact' : 'primary-button compact'} type="submit"><Activity size={15} /> Run action</button></form>
        </div>
        {logs && <article className="remote-log-result"><h3>journalctl · {logs.unit} · {logs.status}</h3><pre>{logs.output || 'No log lines were returned.'}</pre></article>}
        {operationResult && <article className="remote-log-result"><h3><Check size={16} /> {operationResult.action} · {operationResult.status}</h3><pre>{operationResult.output || 'Command finished without output.'}</pre></article>}
      </section>
      <section className="server-tools-section" aria-labelledby="audit-title">
        <div className="section-heading"><div><h2 id="audit-title">Operations and terminal history</h2><p className="muted">A bounded, metadata-only record of privileged server sessions.</p></div><span><AlertTriangle size={15} />{audit.length} recent events</span></div>
        <div className="server-audit-list">{audit.map((entry) => <div className="server-audit-row" key={entry.id}><span className={'probe-state ' + entry.status}><i />{entry.status}</span><strong>{entry.event_type} · {entry.target}</strong><span>{entry.user}</span><time>{localDate(entry.started_at)}</time><small>{entry.detail} · {entry.remote_address || 'source unavailable'}</small></div>)}</div>
      </section>
    </>}
  </div>
}
