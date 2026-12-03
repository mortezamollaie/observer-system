import { useCallback, useEffect, useState } from 'react'
import { Activity, Bell, CircleAlert, Cpu, HardDrive, LoaderCircle, MessageSquare, Save, Settings as SettingsIcon } from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'

const EMPTY_ALERT = {
  enabled: false,
  cpu_threshold: '',
  memory_threshold: '',
  disk_threshold: '',
  mobile_configured: false,
  provider_configured: false,
}

function detailFrom(payload, fallback) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return fallback
}

function thresholdText(value) {
  return value === null || value === undefined || value === '' ? 'Not set' : `${Number(value).toFixed(1)}%`
}

export default function NotificationsPage({ user, onNavigate, onSessionExpired }) {
  const [servers, setServers] = useState([])
  const [serverId, setServerId] = useState(() => new URLSearchParams(window.location.search).get('server_id') || '')
  const [alert, setAlert] = useState(EMPTY_ALERT)
  const [recipient, setRecipient] = useState('')
  const [clearRecipient, setClearRecipient] = useState(false)
  const [loadingServers, setLoadingServers] = useState(true)
  const [loadingAlert, setLoadingAlert] = useState(false)
  const [saving, setSaving] = useState(false)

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
    setLoadingServers(true)
    request('/api/v1/servers', { signal: controller.signal })
      .then((items) => {
        setServers(items)
        setServerId((current) => {
          if (current && items.some((server) => String(server.id) === current)) return current
          return items.length ? String(items[0].id) : ''
        })
      })
      .catch((requestError) => { if (requestError.name !== 'AbortError') toast.error(requestError.message || 'Could not load servers.') })
      .finally(() => { if (!controller.signal.aborted) setLoadingServers(false) })
    return () => controller.abort()
  }, [request])

  useEffect(() => {
    if (!serverId) {
      setAlert(EMPTY_ALERT)
      return undefined
    }
    const controller = new AbortController()
    setLoadingAlert(true)
    setAlert(EMPTY_ALERT)
    setRecipient('')
    setClearRecipient(false)
    request(`/api/v1/servers/${serverId}/sms-alerts`, { signal: controller.signal })
      .then((settings) => {
        setAlert({
          ...settings,
          cpu_threshold: settings.cpu_threshold === null ? '' : String(settings.cpu_threshold),
          memory_threshold: settings.memory_threshold === null ? '' : String(settings.memory_threshold),
          disk_threshold: settings.disk_threshold === null ? '' : String(settings.disk_threshold),
        })
        setRecipient('')
        setClearRecipient(false)
      })
      .catch((requestError) => { if (requestError.name !== 'AbortError') toast.error(requestError.message || 'Could not load notification settings.') })
      .finally(() => { if (!controller.signal.aborted) setLoadingAlert(false) })
    return () => controller.abort()
  }, [request, serverId])

  const selectedServer = servers.find((server) => String(server.id) === serverId)
  const selectedGroupRole = user?.server_group_roles?.find((membership) => membership.group_id === selectedServer?.group_id)?.role
  const canManage = Boolean(user?.is_admin || selectedGroupRole === 'maintainer')

  function selectServer(nextId) {
    setServerId(nextId)
    const nextUrl = new URL(window.location.href)
    if (nextId) nextUrl.searchParams.set('server_id', nextId)
    else nextUrl.searchParams.delete('server_id')
    window.history.replaceState(window.history.state, '', `${nextUrl.pathname}${nextUrl.search}${nextUrl.hash}`)
  }

  async function saveSettings(event) {
    event.preventDefault()
    if (!selectedServer) return
    if (alert.enabled && ![alert.cpu_threshold, alert.memory_threshold, alert.disk_threshold].some((value) => value !== '')) {
      toast.error('Set at least one CPU, RAM, or disk threshold before enabling notifications.')
      return
    }
    setSaving(true)
    try {
      const saved = await request(`/api/v1/servers/${selectedServer.id}/sms-alerts`, {
        method: 'PUT',
        body: JSON.stringify({
          enabled: alert.enabled,
          cpu_threshold: alert.cpu_threshold === '' ? null : Number(alert.cpu_threshold),
          memory_threshold: alert.memory_threshold === '' ? null : Number(alert.memory_threshold),
          disk_threshold: alert.disk_threshold === '' ? null : Number(alert.disk_threshold),
          mobile: recipient || null,
          clear_recipient: clearRecipient,
        }),
      })
      setAlert({
        ...saved,
        cpu_threshold: saved.cpu_threshold === null ? '' : String(saved.cpu_threshold),
        memory_threshold: saved.memory_threshold === null ? '' : String(saved.memory_threshold),
        disk_threshold: saved.disk_threshold === null ? '' : String(saved.disk_threshold),
      })
      setRecipient('')
      setClearRecipient(false)
      toast.success('Notification settings saved for this server.')
    } catch (requestError) {
      toast.error(requestError.message || 'Could not save notification settings.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="servers-page notifications-page">
      <header className="servers-page-heading notifications-page-heading">
        <div>
          <h1>Notifications</h1>
        </div>
        <span className={`notifications-provider-badge${alert.provider_configured ? ' is-ready' : ''}`}><MessageSquare size={14} />{alert.provider_configured ? 'SMS.ir connected' : 'SMS.ir needs setup'}</span>
      </header>


      <section className="notifications-server-panel" aria-label="Choose a server">
        <label className="notifications-server-picker"><span><Activity size={15} /> Server</span>
          <CustomSelect
            value={serverId}
            onChange={selectServer}
            options={servers.map((server) => ({ value: String(server.id), label: server.name, detail: `${server.address}${server.group_name ? ` · ${server.group_name}` : ''}` }))}
            placeholder={loadingServers ? 'Choose a server' : 'No servers available'}
            ariaLabel="Select notification server"
            disabled={loadingServers || servers.length === 0}
          />
        </label>
        {selectedServer && <div className="notifications-server-state"><span className="notifications-state-dot" /><div><strong>{selectedServer.name}</strong><small>{selectedServer.address} · {selectedServer.is_active ? 'Monitoring active' : 'Monitoring paused'}</small></div></div>}
      </section>

      {loadingServers && <LoadingState className="notifications-page-loader" spinnerSize={17}>Loading servers…</LoadingState>}
      {!loadingServers && servers.length === 0 && <section className="report-empty-state"><Bell size={24} /><h2>No servers available</h2><p>Register a server and complete SSH setup before configuring notifications.</p></section>}

      {selectedServer && (
        <section className="notifications-card" aria-labelledby="notifications-threshold-title">
          <div className="notifications-card-heading"><span><Bell size={17} /></span><div><h2 id="notifications-threshold-title">Resource thresholds</h2><p>An alert requires five consecutive scheduled checks at or above its threshold. CPU, RAM, and disk alerts are grouped into one SMS, with a limit of one SMS per server every 60 minutes.</p></div></div>

          {canManage ? (
            <form className="notifications-form" onSubmit={saveSettings}>
              <label className="notifications-enable-toggle"><input type="checkbox" checked={alert.enabled} onChange={(event) => { setAlert((current) => ({ ...current, enabled: event.target.checked })); if (event.target.checked) setClearRecipient(false) }} disabled={loadingAlert} /><span><strong>Enable SMS notifications for this server</strong><small>At most one SMS per server every 60 minutes; simultaneous resource alerts are combined.</small></span></label>
              <div className="notifications-threshold-grid">
                <label className="notification-threshold-field" htmlFor="notification-cpu-threshold"><span><Cpu size={16} /> CPU</span><div><input id="notification-cpu-threshold" type="number" min="0" max="100" step="0.1" value={alert.cpu_threshold} onChange={(event) => setAlert((current) => ({ ...current, cpu_threshold: event.target.value }))} disabled={loadingAlert} placeholder="Off" /><b>%</b></div><small>Leave blank to turn off CPU SMS alerts.</small></label>
                <label className="notification-threshold-field" htmlFor="notification-memory-threshold"><span><Activity size={16} /> RAM</span><div><input id="notification-memory-threshold" type="number" min="0" max="100" step="0.1" value={alert.memory_threshold} onChange={(event) => setAlert((current) => ({ ...current, memory_threshold: event.target.value }))} disabled={loadingAlert} placeholder="Off" /><b>%</b></div><small>Leave blank to turn off RAM SMS alerts.</small></label>
                <label className="notification-threshold-field" htmlFor="notification-disk-threshold"><span><HardDrive size={16} /> Disk</span><div><input id="notification-disk-threshold" type="number" min="0" max="100" step="0.1" value={alert.disk_threshold} onChange={(event) => setAlert((current) => ({ ...current, disk_threshold: event.target.value }))} disabled={loadingAlert} placeholder="Off" /><b>%</b></div><small>Leave blank to turn off disk SMS alerts.</small></label>
              </div>

              <div className="notifications-recipient-row">
                <label htmlFor="notification-recipient">SMS recipient mobile</label>
                <input id="notification-recipient" type="tel" autoComplete="tel" value={recipient} onChange={(event) => { setRecipient(event.target.value); setClearRecipient(false) }} placeholder={alert.mobile_configured ? 'Leave blank to keep the saved number' : '09123456789'} required={alert.enabled && !alert.mobile_configured} disabled={loadingAlert} />
                {alert.mobile_configured && <label className="notifications-clear-recipient"><input type="checkbox" checked={clearRecipient} onChange={(event) => { setClearRecipient(event.target.checked); setRecipient('') }} disabled={loadingAlert || alert.enabled} /> Remove saved number</label>}
              </div>

              {!alert.provider_configured && <div className="notifications-setup-note"><CircleAlert size={15} /><span>Configure the SMS.ir API key, pattern ID, and pattern field names in Settings to send alerts.</span>{user?.is_admin && <button type="button" className="server-secondary-button" onClick={() => onNavigate('/settings')}><SettingsIcon size={14} /> Open Settings</button>}</div>}
              {!canManage && <p className="notifications-readonly-note">You have view access. A server group maintainer or administrator can change these settings.</p>}
              <div className="notifications-form-footer">
                <span>{alert.enabled ? 'Notifications enabled' : 'Notifications paused'}{alert.mobile_configured && !recipient ? ' · recipient saved securely' : ''}</span>
                <button className="server-primary-button" type="submit" disabled={loadingAlert || saving || (alert.enabled && !alert.provider_configured)}>{saving ? <LoaderCircle className="server-spin" size={15} /> : <Save size={15} />}{saving ? 'Saving…' : 'Save notification settings'}</button>
              </div>
              {loadingAlert && <LoadingState className="notifications-loading" spinnerSize={14}>Loading notification settings</LoadingState>}
            </form>
          ) : (
            <div className="notifications-readonly">
              <div><span>CPU</span><strong>{thresholdText(alert.cpu_threshold)}</strong></div>
              <div><span>RAM</span><strong>{thresholdText(alert.memory_threshold)}</strong></div>
              <div><span>Disk</span><strong>{thresholdText(alert.disk_threshold)}</strong></div>
              <p className="notifications-readonly-note">{alert.enabled ? 'SMS notifications are enabled.' : 'SMS notifications are paused.'} A server group maintainer or administrator can change these settings.</p>
            </div>
          )}
        </section>
      )}
    </div>
  )
}
