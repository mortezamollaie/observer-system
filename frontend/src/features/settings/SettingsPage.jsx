import { useCallback, useEffect, useState } from 'react'
import { Clock3, LoaderCircle, MessageSquare, Pencil, RefreshCw, Save, Settings as SettingsIcon, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'

function detailFrom(payload, fallback) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return fallback
}

function formatDate(value) {
  if (!value) return 'Never'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Unknown' : new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

const DEFAULT_SMS_SETTINGS = {
  provider: 'smsir',
  api_key_configured: false,
  template_id: '',
  server_parameter_name: 'server',
  item_parameter_name: 'item',
  value_parameter_name: 'value',
}

export default function SettingsPage({ user, onSessionExpired }) {
  const [interval, setInterval] = useState('1')
  const [smsSettings, setSmsSettings] = useState(DEFAULT_SMS_SETTINGS)
  const [smsApiKey, setSmsApiKey] = useState('')
  const [editingSmsApiKey, setEditingSmsApiKey] = useState(false)
  const [clearApiKey, setClearApiKey] = useState(false)
  const [testMobile, setTestMobile] = useState('')
  const [testingSms, setTestingSms] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reloadToken, setReloadToken] = useState(0)
  const [savingInterval, setSavingInterval] = useState(false)
  const [savingSms, setSavingSms] = useState(false)
  const [workerJobs, setWorkerJobs] = useState([])
  const [refreshingJobs, setRefreshingJobs] = useState(false)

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
    if (!response.ok) throw new Error(detailFrom(payload, 'Observer could not save the settings. Try again.'))
    return payload
  }, [onSessionExpired])

  useEffect(() => {
    if (!user?.is_admin) {
      setLoading(false)
      return undefined
    }
    const controller = new AbortController()
    setLoading(true)
    setLoadError('')
    Promise.all([
      request('/api/v1/settings/monitoring', { signal: controller.signal }),
      request('/api/v1/settings/sms', { signal: controller.signal }),
      request('/api/v1/settings/worker-jobs', { signal: controller.signal }),
    ])
      .then(([monitoring, sms, jobs]) => {
        setInterval(String(monitoring.server_check_interval_minutes))
        setSmsSettings({ ...DEFAULT_SMS_SETTINGS, ...sms, template_id: sms.template_id ? String(sms.template_id) : '' })
        setSmsApiKey('')
        setEditingSmsApiKey(false)
        setClearApiKey(false)
        setWorkerJobs(jobs.jobs || [])
      })
      .catch((requestError) => {
        if (requestError.name !== 'AbortError') {
          const message = requestError.message || 'Could not load settings.'
          setLoadError(message)
          toast.error(message)
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [request, reloadToken, user?.is_admin])

  async function refreshWorkerJobs() {
    setRefreshingJobs(true)
    try {
      const result = await request('/api/v1/settings/worker-jobs')
      setWorkerJobs(result.jobs || [])
    } catch (requestError) {
      toast.error(requestError.message || 'Could not refresh scheduled job status.')
    } finally {
      setRefreshingJobs(false)
    }
  }

  async function saveMonitoringSettings(event) {
    event.preventDefault()
    setSavingInterval(true)
    try {
      await request('/api/v1/settings/monitoring', {
        method: 'PUT',
        body: JSON.stringify({ server_check_interval_minutes: Number(interval) }),
      })
      toast.success('Global check interval saved for all servers.')
    } catch (requestError) {
      toast.error(requestError.message || 'Could not save the global check interval.')
    } finally {
      setSavingInterval(false)
    }
  }

  async function saveSmsSettings(event) {
    event.preventDefault()
    setSavingSms(true)
    try {
      const saved = await request('/api/v1/settings/sms', {
        method: 'PUT',
        body: JSON.stringify({
          api_key: smsApiKey || null,
          clear_api_key: clearApiKey,
          template_id: smsSettings.template_id ? Number(smsSettings.template_id) : null,
          server_parameter_name: smsSettings.server_parameter_name,
          item_parameter_name: smsSettings.item_parameter_name,
          value_parameter_name: smsSettings.value_parameter_name,
        }),
      })
      setSmsSettings({ ...DEFAULT_SMS_SETTINGS, ...saved, template_id: saved.template_id ? String(saved.template_id) : '' })
      setSmsApiKey('')
      setEditingSmsApiKey(false)
      setClearApiKey(false)
      toast.success('SMS.ir settings saved.')
    } catch (requestError) {
      toast.error(requestError.message || 'Could not save SMS.ir settings.')
    } finally {
      setSavingSms(false)
    }
  }

  async function sendTestSms() {
    setTestingSms(true)
    try {
      await request('/api/v1/settings/sms/test', {
        method: 'POST',
        body: JSON.stringify({
          mobile: testMobile,
          api_key: smsApiKey || null,
          template_id: Number(smsSettings.template_id),
          server_parameter_name: smsSettings.server_parameter_name,
          item_parameter_name: smsSettings.item_parameter_name,
          value_parameter_name: smsSettings.value_parameter_name,
        }),
      })
      toast.success('Test SMS request accepted by SMS.ir.')
    } catch (requestError) {
      toast.error(requestError.message || 'Could not send the test SMS.')
    } finally {
      setTestingSms(false)
    }
  }

  return (
    <div className="servers-page settings-page">
      <header className="servers-page-heading">
        <div>
          <h1>Settings</h1>
        </div>
      </header>

      {!user?.is_admin ? (
        <section className="settings-access-denied"><SettingsIcon size={20} /><h2>Administrator access required</h2><p>Only administrators can change global monitoring and SMS settings.</p></section>
      ) : (
        <>
          {loading && <LoadingState className="settings-page-loader" spinnerSize={17}>Loading settings</LoadingState>}
          {!loading && loadError && <button className="server-secondary-button" type="button" onClick={() => setReloadToken((current) => current + 1)}>Retry</button>}
          {!loading && !loadError && <>
          <section className="settings-panel" aria-labelledby="settings-monitoring-title">
            <div className="settings-panel-heading"><span><SettingsIcon size={17} /></span><div><h2 id="settings-monitoring-title">Server monitoring</h2><p>Choose how often the worker looks for servers due for an SSH check and resource sample.</p></div></div>
            <form className="settings-form" onSubmit={saveMonitoringSettings}>
              <label htmlFor="server-check-interval">Global check interval</label>
              <div className="settings-field-row">
                <input id="server-check-interval" type="number" min="1" max="1440" inputMode="numeric" value={interval} onChange={(event) => setInterval(event.target.value)} required disabled={loading} />
                <span>minutes</span>
                <button className="server-primary-button" type="submit" disabled={loading || savingInterval || !interval}>
                  {savingInterval ? <LoaderCircle className="server-spin" size={15} /> : <Save size={15} />}
                  {savingInterval ? 'Saving…' : 'Save settings'}
                </button>
              </div>
              <p className="settings-help">Default: 1 minute. The worker polls every minute and checks all active servers at this interval. Changes apply to every server on the next worker scan.</p>
            </form>
          </section>

          <section className="settings-panel settings-jobs-panel" aria-labelledby="settings-jobs-title">
            <div className="settings-jobs-heading">
              <div className="settings-panel-heading"><span><Clock3 size={17} /></span><div><h2 id="settings-jobs-title">Scheduled background jobs</h2><p>Schedules are run by the worker. The table shows each task’s most recent execution.</p></div></div>
              <button className="server-secondary-button" type="button" onClick={refreshWorkerJobs} disabled={refreshingJobs || loading}>
                {refreshingJobs ? <LoaderCircle className="server-spin" size={14} /> : <RefreshCw size={14} />}
                Refresh status
              </button>
            </div>
            <div className="settings-jobs-table-wrap">
              <table className="settings-jobs-table">
                <thead><tr><th>Job</th><th>Schedule</th><th>Last execution</th></tr></thead>
                <tbody>{workerJobs.map((job) => {
                  const status = job.last_status || 'never'
                  const statusLabel = status === 'success' ? 'Succeeded' : status === 'failed' ? 'Failed' : status === 'running' ? 'Running' : 'Not run'
                  const lastRun = status === 'running' ? job.last_started_at : job.last_finished_at
                  return <tr key={job.job_id}>
                    <td><strong>{job.name}</strong><small>{job.description}</small></td>
                    <td>{job.schedule}</td>
                    <td><span className={`settings-job-status is-${status}`}>{statusLabel}</span><time dateTime={lastRun || undefined}>{formatDate(lastRun)}</time>{['server-log-retention', 'server-metrics-retention'].includes(job.job_id) && job.last_result_count !== null && job.last_result_count !== undefined && <small>{job.last_result_count} records removed last run</small>}</td>
                  </tr>
                })}</tbody>
              </table>
              {!loading && workerJobs.length === 0 && <p className="settings-jobs-empty">No scheduled jobs were returned.</p>}
            </div>
          </section>

          <section className="settings-panel settings-sms-panel" aria-labelledby="settings-sms-title">
            <div className="settings-panel-heading"><span><MessageSquare size={17} /></span><div><h2 id="settings-sms-title">SMS notifications · SMS.ir</h2><p>Connect SMS.ir once here, then choose resource thresholds and a recipient for each server in Notifications.</p></div></div>
            <form className="settings-form settings-sms-form" onSubmit={saveSmsSettings}>
              <div className="sms-provider-status"><span className={smsSettings.api_key_configured && smsSettings.template_id ? 'sms-provider-ready' : ''} />{smsSettings.api_key_configured ? 'API key saved' : 'API key not configured'} · {smsSettings.template_id ? `Pattern ID ${smsSettings.template_id}` : 'Pattern ID not configured'}</div>
              <label htmlFor="sms-ir-api-key">SMS.ir API key</label>
              <div className="sms-api-key-control">
                {smsSettings.api_key_configured && !editingSmsApiKey ? (
                  <input id="sms-ir-api-key" type="password" autoComplete="off" value="observer_saved_key_is_hidden" readOnly aria-label="Saved SMS.ir API key, hidden" disabled={loading} />
                ) : (
                  <input id="sms-ir-api-key" type="password" autoComplete="new-password" value={smsApiKey} onChange={(event) => { setSmsApiKey(event.target.value); setClearApiKey(false) }} placeholder={smsSettings.api_key_configured ? 'Enter a new SMS.ir API key' : 'Paste the API key from SMS.ir'} disabled={loading} />
                )}
                {smsSettings.api_key_configured && !editingSmsApiKey && (
                  <button className="server-secondary-button" type="button" onClick={() => { setEditingSmsApiKey(true); setClearApiKey(false); setSmsApiKey('') }} disabled={loading || savingSms}>
                    <Pencil size={14} /> Replace key
                  </button>
                )}
                {smsSettings.api_key_configured && editingSmsApiKey && (
                  <button className="server-secondary-button" type="button" onClick={() => { setEditingSmsApiKey(false); setSmsApiKey(''); setClearApiKey(false) }} disabled={savingSms}>
                    <X size={14} /> Cancel
                  </button>
                )}
              </div>
              {smsSettings.api_key_configured && <label className="sms-clear-key"><input type="checkbox" checked={clearApiKey} onChange={(event) => { setClearApiKey(event.target.checked); setSmsApiKey('') }} /> Remove the saved API key</label>}

              <label htmlFor="sms-ir-template-id">Pattern ID</label>
              <input id="sms-ir-template-id" type="number" min="1" step="1" value={smsSettings.template_id} onChange={(event) => setSmsSettings((current) => ({ ...current, template_id: event.target.value }))} placeholder="The ID of your SMS.ir pattern" disabled={loading} />

              <fieldset className="sms-parameter-fields">
                <legend>SMS.ir pattern field names</legend>
                <p>Define these three fields in the pattern. Observer sends the server name, the item name (CPU), and the current value.</p>
                <label htmlFor="sms-server-key">Server name key<input id="sms-server-key" maxLength="50" value={smsSettings.server_parameter_name} onChange={(event) => setSmsSettings((current) => ({ ...current, server_parameter_name: event.target.value }))} disabled={loading} /></label>
                <label htmlFor="sms-item-key">Item name key<input id="sms-item-key" maxLength="50" value={smsSettings.item_parameter_name} onChange={(event) => setSmsSettings((current) => ({ ...current, item_parameter_name: event.target.value }))} disabled={loading} /></label>
                <label htmlFor="sms-value-key">Current value key<input id="sms-value-key" maxLength="50" value={smsSettings.value_parameter_name} onChange={(event) => setSmsSettings((current) => ({ ...current, value_parameter_name: event.target.value }))} disabled={loading} /></label>
              </fieldset>
              <button className="server-primary-button" type="submit" disabled={loading || savingSms || (!smsApiKey && !smsSettings.api_key_configured && !clearApiKey)}>
                {savingSms ? <LoaderCircle className="server-spin" size={15} /> : <Save size={15} />}
                {savingSms ? 'Saving…' : 'Save SMS settings'}
              </button>
            </form>
            <div className="sms-test-panel" aria-labelledby="sms-test-title">
              <div>
                <h3 id="sms-test-title">Test this pattern</h3>
                <p>Send a sample message to check the current API key, pattern ID, and field names. These values are used for the test without saving them.</p>
              </div>
              <label htmlFor="sms-test-mobile">Test recipient mobile</label>
              <div className="sms-test-row">
                <input
                  id="sms-test-mobile"
                  type="tel"
                  autoComplete="tel"
                  inputMode="tel"
                  value={testMobile}
                  onChange={(event) => setTestMobile(event.target.value)}
                  placeholder="09123456789"
                  disabled={loading || testingSms}
                />
                <button
                  className="server-secondary-button"
                  type="button"
                  onClick={sendTestSms}
                  disabled={loading || testingSms || !testMobile.trim() || !smsSettings.template_id || (!smsApiKey.trim() && (!smsSettings.api_key_configured || clearApiKey))}
                >
                  {testingSms ? <LoaderCircle className="server-spin" size={15} /> : <MessageSquare size={15} />}
                  {testingSms ? 'Sending…' : 'Send test SMS'}
                </button>
              </div>
            </div>
          </section>
          </>}
        </>
      )}
    </div>
  )
}
