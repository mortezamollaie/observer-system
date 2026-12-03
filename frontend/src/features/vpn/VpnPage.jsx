import { useCallback, useEffect, useRef, useState } from 'react'
import { Activity, Cable, Clock3, Import, Plus, RefreshCw, ShieldCheck, Trash2, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { LoadingSpinner } from '../../components/ui/LoadingSpinner.jsx'
import './VpnPage.css'

async function readResponse(response) {
  const payload = await response.json().catch(() => ({}))
  if (response.status === 401) throw Object.assign(new Error('Your session has expired. Sign in again.'), { status: 401 })
  if (!response.ok) throw new Error(payload.detail || 'The VPN request could not be completed.')
  return payload
}

function formatCheckTime(value) {
  if (!value) return 'Waiting for first check'
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? 'Waiting for first check' : `Checked ${date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit', second: '2-digit' })}`
}

function NodeStatus({ node }) {
  const status = node.status === 'online' ? 'healthy' : node.status === 'error' ? 'unreachable' : 'pending'
  const label = status === 'healthy' ? 'Healthy' : status === 'unreachable' ? 'Unreachable' : 'Checking'
  return <span className={`vpn-status vpn-status-${status}`}><i aria-hidden="true" />{label}</span>
}

export default function VpnPage({ onSessionExpired }) {
  const [subscriptions, setSubscriptions] = useState([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [importOpen, setImportOpen] = useState(false)
  const [importMode, setImportMode] = useState('subscription')
  const [importName, setImportName] = useState('')
  const [subscriptionUrl, setSubscriptionUrl] = useState('')
  const [configText, setConfigText] = useState('')
  const [saving, setSaving] = useState(false)
  const [deletingId, setDeletingId] = useState(null)
  const [refreshingId, setRefreshingId] = useState(null)
  const pollError = useRef('')

  const reportStatusError = useCallback((requestError) => {
    if (requestError.status === 401) onSessionExpired()
    const message = requestError.message || 'Could not refresh VPN status.'
    if (pollError.current !== message) toast.error(message, { id: 'vpn-status-poll-error' })
    pollError.current = message
  }, [onSessionExpired])

  useEffect(() => {
    let active = true
    let timer
    async function poll() {
      try {
        const response = await fetch('/api/v1/vpn/subscriptions', { credentials: 'include', cache: 'no-store' })
        const result = await readResponse(response)
        if (active) {
          setSubscriptions(result)
          pollError.current = ''
        }
      } catch (requestError) {
        if (active) reportStatusError(requestError)
      } finally {
        if (active) {
          setLoading(false)
          setRefreshing(false)
          timer = window.setTimeout(poll, 3000)
        }
      }
    }
    poll()
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [reportStatusError])

  const refreshNow = () => {
    setRefreshing(true)
    fetch('/api/v1/vpn/subscriptions', { credentials: 'include', cache: 'no-store' })
      .then(readResponse)
      .then((result) => { pollError.current = ''; setSubscriptions(result) })
      .catch(reportStatusError)
      .finally(() => setRefreshing(false))
  }

  async function importConfigs(event) {
    event.preventDefault()
    if (importMode === 'single') {
      const links = configText.split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
      if (links.length !== 1) {
        toast.error('Paste exactly one configuration link in this mode.')
        return
      }
    }
    setSaving(true)
    try {
      const response = await fetch('/api/v1/vpn/subscriptions', {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: importName.trim(),
          ...(importMode === 'subscription' ? { subscription_url: subscriptionUrl.trim() } : { config_text: configText.trim() }),
        }),
      })
      const imported = await readResponse(response)
      setSubscriptions((current) => [imported, ...current])
      setImportOpen(false)
      setImportName('')
      setSubscriptionUrl('')
      setConfigText('')
      toast.success(`${imported.nodes.length} configuration${imported.nodes.length === 1 ? '' : 's'} imported.`)
    } catch (requestError) {
      if (requestError.status === 401) onSessionExpired()
      toast.error(requestError.message)
    } finally {
      setSaving(false)
    }
  }

  async function removeSubscription(subscription) {
    if (!window.confirm(`Delete “${subscription.name}” and all ${subscription.nodes.length} imported configurations?`)) return
    setDeletingId(subscription.id)
    try {
      const response = await fetch(`/api/v1/vpn/subscriptions/${subscription.id}`, { method: 'DELETE', credentials: 'include' })
      if (response.status === 401) throw Object.assign(new Error('Your session has expired. Sign in again.'), { status: 401 })
      if (!response.ok) await readResponse(response)
      setSubscriptions((current) => current.filter((item) => item.id !== subscription.id))
      toast.success('VPN import deleted.')
    } catch (requestError) {
      if (requestError.status === 401) onSessionExpired()
      toast.error(requestError.message)
    } finally {
      setDeletingId(null)
    }
  }

  async function refreshSubscription(subscription) {
    setRefreshingId(subscription.id)
    try {
      const response = await fetch(`/api/v1/vpn/subscriptions/${subscription.id}/refresh`, { method: 'POST', credentials: 'include' })
      const refreshed = await readResponse(response)
      setSubscriptions((current) => current.map((item) => item.id === refreshed.id ? refreshed : item))
      toast.success('Subscription configurations refreshed.')
    } catch (requestError) {
      if (requestError.status === 401) onSessionExpired()
      toast.error(requestError.message)
    } finally {
      setRefreshingId(null)
    }
  }

  async function removeNode(subscription, node) {
    if (!window.confirm(`Delete “${node.name}” from ${subscription.name}?`)) return
    try {
      const response = await fetch(`/api/v1/vpn/nodes/${node.id}`, { method: 'DELETE', credentials: 'include' })
      if (response.status === 401) throw Object.assign(new Error('Your session has expired. Sign in again.'), { status: 401 })
      if (!response.ok) await readResponse(response)
      setSubscriptions((current) => current.map((item) => item.id !== subscription.id
        ? item
        : { ...item, nodes: item.nodes.filter((candidate) => candidate.id !== node.id) }))
      toast.success('Configuration deleted.')
    } catch (requestError) {
      if (requestError.status === 401) onSessionExpired()
      toast.error(requestError.message)
    }
  }

  const nodeCount = subscriptions.reduce((count, item) => count + item.nodes.length, 0)
  const healthyCount = subscriptions.reduce((count, item) => count + item.nodes.filter((node) => node.status === 'online').length, 0)

  return (
    <div className="vpn-page" data-no-translate lang="en" dir="ltr">
      <section className="vpn-page-heading">
        <div>
          <div className="vpn-eyebrow"><Cable size={14} aria-hidden="true" /> CONNECTION MANAGER</div>
          <h1>VPN configurations</h1>
        </div>
        <button className="server-primary-button" type="button" onClick={() => setImportOpen(true)}>
          <Plus size={17} aria-hidden="true" /> Import configuration
        </button>
      </section>

      <section className="vpn-overview" aria-label="VPN overview">
        <div className="vpn-overview-card"><span className="vpn-overview-icon"><Cable size={17} /></span><div><span>Imported configurations</span><strong>{nodeCount}</strong></div></div>
        <div className="vpn-overview-card"><span className="vpn-overview-icon vpn-overview-icon-green"><ShieldCheck size={17} /></span><div><span>Healthy connections</span><strong>{healthyCount}<small> / {nodeCount}</small></strong></div></div>
        <div className="vpn-overview-card vpn-live-card"><span className="vpn-live-indicator"><i /> Live checks</span><span>Every 3 seconds</span></div>
      </section>

      <section className="vpn-imports-section" aria-labelledby="vpn-imports-title">
        <div className="vpn-section-heading">
          <div><h2 id="vpn-imports-title">Subscriptions and imports</h2></div>
          <div className="vpn-live-caption"><Activity size={15} aria-hidden="true" /><span>Auto-refreshes every 3 seconds</span><button type="button" onClick={refreshNow} disabled={refreshing} aria-label="Refresh VPN status" title="Refresh VPN status"><RefreshCw size={15} className={refreshing ? 'vpn-refreshing' : ''} /></button></div>
        </div>

        {loading
          ? <div className="vpn-loading" role="status" aria-live="polite"><LoadingSpinner size={19} /><span>Loading VPN configurations…</span></div>
          : subscriptions.length === 0
          ? <div className="vpn-empty-state"><span><Import size={22} /></span><h3>No configurations imported</h3><button className="server-primary-button" type="button" onClick={() => setImportOpen(true)}><Plus size={16} />Import your first configuration</button></div>
          : <div className="vpn-import-list">
            {subscriptions.map((subscription) => (
              <article className="vpn-import-card" key={subscription.id}>
                <header className="vpn-import-card-heading">
                  <div className="vpn-import-title-wrap">
                    <span className="vpn-subscription-icon"><Cable size={17} /></span>
                    <div><h3>{subscription.name}</h3></div>
                  </div>
                  <div className="vpn-import-actions">
                    <span className="vpn-import-date"><Clock3 size={13} />Imported {new Date(subscription.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}</span>
                    {subscription.source_type === 'subscription' && <button className="vpn-icon-button vpn-refresh-button" type="button" onClick={() => refreshSubscription(subscription)} disabled={refreshingId === subscription.id || deletingId === subscription.id} title="Refresh subscription" aria-label={`Refresh ${subscription.name}`}>
                      <RefreshCw size={15} className={refreshingId === subscription.id ? 'vpn-refreshing' : ''} />
                    </button>}
                    <button className="vpn-icon-button vpn-delete-button" type="button" onClick={() => removeSubscription(subscription)} disabled={deletingId === subscription.id || refreshingId === subscription.id} title="Delete this import" aria-label={`Delete ${subscription.name}`}>
                      {deletingId === subscription.id ? <LoadingSpinner size={15} /> : <Trash2 size={16} />}
                    </button>
                  </div>
                </header>
                <div className="vpn-table-scroll">
                  <table className="vpn-node-table">
                    <thead><tr><th>Server</th><th>Protocol</th><th>Status</th><th>Latency</th><th>Last checked</th><th><span className="server-visually-hidden">Actions</span></th></tr></thead>
                    <tbody>
                      {subscription.nodes.map((node) => (
                        <tr key={node.id}>
                          <td><strong className="vpn-node-name">{node.name}</strong><span className="vpn-node-address" title={`${node.server_host}:${node.server_port}`}>{node.server_host}:{node.server_port}</span></td>
                          <td><span className="vpn-protocol-pill">{node.protocol}</span></td>
                          <td><NodeStatus node={node} />{node.last_error && <small className="vpn-node-error">{node.last_error}</small>}</td>
                          <td><span className={`vpn-latency${node.latency_ms == null ? ' vpn-latency-empty' : ''}`}>{node.latency_ms == null ? '—' : <>{node.latency_ms}<small> ms</small></>}</span></td>
                          <td><span className="vpn-checked-time">{formatCheckTime(node.last_checked_at)}</span></td>
                          <td><button className="vpn-row-delete" type="button" onClick={() => removeNode(subscription, node)} title="Delete configuration" aria-label={`Delete ${node.name}`}><Trash2 size={15} /></button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </article>
            ))}
          </div>}
      </section>

      {importOpen && <div className="vpn-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) setImportOpen(false) }}>
        <section className="vpn-import-modal" role="dialog" aria-modal="true" aria-labelledby="vpn-modal-title">
          <header className="vpn-modal-heading"><div><span className="vpn-modal-icon"><Import size={18} /></span><div><h2 id="vpn-modal-title">Import VPN configurations</h2></div></div><button className="vpn-icon-button" type="button" onClick={() => setImportOpen(false)} disabled={saving} aria-label="Close import dialog"><X size={18} /></button></header>
          <div className="vpn-import-tabs" role="tablist" aria-label="Import type">
            <button className={importMode === 'subscription' ? 'vpn-import-tab vpn-import-tab-active' : 'vpn-import-tab'} type="button" role="tab" aria-selected={importMode === 'subscription'} onClick={() => setImportMode('subscription')}>Subscription URL</button>
            <button className={importMode === 'single' ? 'vpn-import-tab vpn-import-tab-active' : 'vpn-import-tab'} type="button" role="tab" aria-selected={importMode === 'single'} onClick={() => setImportMode('single')}>Single configuration</button>
            <button className={importMode === 'multiple' ? 'vpn-import-tab vpn-import-tab-active' : 'vpn-import-tab'} type="button" role="tab" aria-selected={importMode === 'multiple'} onClick={() => setImportMode('multiple')}>Multiple configurations</button>
          </div>
          <form className="vpn-import-form" onSubmit={importConfigs}>
            <label className="vpn-field-label" htmlFor="vpn-import-name">Import name <span>Optional</span></label>
            <input id="vpn-import-name" className="vpn-field-input" value={importName} onChange={(event) => setImportName(event.target.value)} maxLength={160} placeholder={importMode === 'subscription' ? 'For example, Monthly subscription' : importMode === 'single' ? 'For example, US server' : 'For example, Office servers'} />
            {importMode === 'subscription'
              ? <><label className="vpn-field-label" htmlFor="vpn-subscription-url">Subscription URL</label><input id="vpn-subscription-url" className="vpn-field-input vpn-url-input" type="url" inputMode="url" autoComplete="off" spellCheck="false" required maxLength={4096} placeholder="https://provider.example/your-subscription" value={subscriptionUrl} onChange={(event) => setSubscriptionUrl(event.target.value)} /></>
              : <><label className="vpn-field-label" htmlFor="vpn-config-links">{importMode === 'single' ? 'Configuration link' : 'Configuration links'}</label><textarea id="vpn-config-links" className="vpn-field-input vpn-config-input" required maxLength={2097152} placeholder={importMode === 'single' ? 'Paste one link, for example:\nvless://…' : 'Paste one link per line, for example:\nvless://…\nvmess://…'} value={configText} onChange={(event) => setConfigText(event.target.value)} /></>}
            <footer className="vpn-modal-actions"><button className="server-secondary-button" type="button" onClick={() => setImportOpen(false)} disabled={saving}>Cancel</button><button className="server-primary-button" type="submit" disabled={saving}>{saving ? <><LoadingSpinner size={15} />Importing…</> : <><Plus size={16} />{importMode === 'single' ? 'Import configuration' : 'Import configurations'}</>}</button></footer>
          </form>
        </section>
      </div>}
    </div>
  )
}
