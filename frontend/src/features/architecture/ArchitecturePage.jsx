import { useCallback, useEffect, useState } from 'react'
import { Activity, ArrowRight, Bell, Boxes, Clock3, Database, GitBranch, LoaderCircle, Network, RefreshCw, Server, ShieldCheck, Terminal, Webhook } from 'lucide-react'
import { toastAppError } from '../../app/errorNotifications.js'
import './ArchitecturePage.css'

const flowStages = [
  {
    label: 'Source event',
    title: 'GitHub or Gitea',
    description: 'A push or merged pull request matches a configured repository and branch.',
    Icon: GitBranch,
    tone: 'source',
  },
  {
    label: 'Public entry',
    title: 'Frontend · Nginx',
    description: 'Serves the React workspace and forwards /api requests to the backend.',
    Icon: Network,
    tone: 'entry',
  },
  {
    label: 'Validate & route',
    title: 'FastAPI webhook',
    description: 'Checks the signature, repository, event, and configured branch.',
    detail: '/api/v1/auto-deploy/webhooks/{id}',
    Icon: ShieldCheck,
    tone: 'api',
  },
  {
    label: 'Persist & queue',
    title: 'PostgreSQL',
    description: 'Stores the delivery and a queued command run. The database is the durable queue.',
    Icon: Database,
    tone: 'data',
  },
  {
    label: 'Execute',
    title: 'Command worker',
    description: 'Claims queued runs, then executes the saved command outside the API process.',
    Icon: Terminal,
    tone: 'worker',
  },
  {
    label: 'Target',
    title: 'Linux servers',
    description: 'The worker connects to the selected server over SSH and records the run result.',
    Icon: Server,
    tone: 'target',
  },
]

const workerServices = [
  {
    title: 'Scheduled worker',
    description: 'Runs SSH, resource, service, uptime, alert, and retention jobs.',
    Icon: Activity,
  },
  {
    title: 'Command worker',
    description: 'Processes saved command runs and queued installer tasks.',
    Icon: Terminal,
  },
  {
    title: 'VPN & Telegram workers',
    description: 'Checks VPN nodes and delivers queued Telegram notices through healthy nodes.',
    Icon: Bell,
  },
]

function connectionState(server) {
  if (!server.is_active) return { label: 'Monitoring paused', tone: 'pending' }
  if (server.last_ssh_status === 'success') return { label: server.is_stale ? 'Check is stale' : 'Connected', tone: server.is_stale ? 'stale' : 'success' }
  if (server.last_ssh_status === 'failed') return { label: 'Connection failed', tone: 'failed' }
  return { label: server.last_ssh_status === 'running' ? 'Checking' : 'Not checked', tone: 'pending' }
}

function formatCheckedAt(value) {
  if (!value) return 'No SSH check yet'
  const checkedAt = new Date(value)
  if (Number.isNaN(checkedAt.getTime())) return 'Check time unavailable'
  return `Checked ${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(checkedAt)}`
}

function errorMessage(payload) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return 'Could not load the current server inventory.'
}

export default function ArchitecturePage({ onNavigate, onSessionExpired }) {
  const [servers, setServers] = useState([])
  const [loadingServers, setLoadingServers] = useState(true)
  const [serverLoadError, setServerLoadError] = useState('')

  const loadServers = useCallback(async (signal) => {
    setLoadingServers(true)
    setServerLoadError('')
    try {
      const response = await fetch('/api/v1/servers', {
        credentials: 'include',
        cache: 'no-store',
        signal,
      })
      const payload = await response.json().catch(() => ({}))
      if (response.status === 401) {
        onSessionExpired()
        throw new Error('Your session has ended. Sign in again to continue.')
      }
      if (!response.ok) throw new Error(errorMessage(payload))
      setServers(Array.isArray(payload) ? payload : [])
    } catch (error) {
      if (error.name !== 'AbortError') {
        setServerLoadError('failed')
        toastAppError(error, 'Could not load the current server inventory.')
      }
    } finally {
      if (!signal?.aborted) setLoadingServers(false)
    }
  }, [onSessionExpired])

  useEffect(() => {
    const controller = new AbortController()
    void loadServers(controller.signal)
    return () => controller.abort()
  }, [loadServers])

  return (
    <div className="servers-page architecture-page">
      <header className="servers-page-heading architecture-page-heading">
        <div>
          <h1>Architecture</h1>
          <p>The webhook flow stays fixed; the connected server fleet reflects the current workspace inventory.</p>
        </div>
        <button className="architecture-refresh-button" type="button" onClick={() => loadServers()} disabled={loadingServers} aria-label={`Refresh server inventory; ${servers.length} tracked server${servers.length === 1 ? '' : 's'}`}>
          {loadingServers ? <LoaderCircle className="server-spin" size={14} aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}
          {servers.length} tracked server{servers.length === 1 ? '' : 's'}
        </button>
      </header>

      <section className="architecture-panel architecture-flow-panel" aria-labelledby="architecture-flow-title">
        <div className="architecture-panel-heading">
          <div>
            <h2 id="architecture-flow-title">From webhook to server run</h2>
            <p>Signed GitHub and Gitea events travel through the same request stack as the Observer workspace.</p>
          </div>
          <span className="architecture-flow-kind"><Webhook size={14} aria-hidden="true" />Auto deployment</span>
        </div>

        <ol className="architecture-flow" aria-label="Git webhook execution flow">
          {flowStages.map(({ label, title, description, detail, Icon, tone }, index) => (
            <li className={`architecture-flow-step is-${tone}`} key={title}>
              <div className="architecture-step-topline">
                <span className="architecture-step-number">{String(index + 1).padStart(2, '0')}</span>
                <span>{label}</span>
              </div>
              <span className="architecture-step-icon"><Icon size={18} aria-hidden="true" /></span>
              <h3>{title}</h3>
              <p>{description}</p>
              {detail && <code className="architecture-endpoint">{detail}</code>}
              {index < flowStages.length - 1 && <ArrowRight className="architecture-flow-arrow" size={16} aria-hidden="true" />}
            </li>
          ))}
        </ol>

        <div className="architecture-result-path" aria-label="Execution result flow">
          <h3>Results and history</h3>
          <div className="architecture-result-track">
            <span><Terminal size={14} aria-hidden="true" />Command worker writes status and output</span>
            <ArrowRight size={14} aria-hidden="true" />
            <strong><Database size={14} aria-hidden="true" />PostgreSQL</strong>
            <ArrowRight size={14} aria-hidden="true" />
            <span><Activity size={14} aria-hidden="true" />Deployment delivery · Commands history</span>
          </div>
          <p>Deployment shows delivery status; Commands shows execution output and history.</p>
        </div>
      </section>

      <div className="architecture-support-grid">
        <section className="architecture-panel architecture-workers-panel" aria-labelledby="architecture-workers-title">
          <div className="architecture-panel-heading">
            <div>
              <h2 id="architecture-workers-title">Background services</h2>
              <p>Compose runs the workers separately from the API.</p>
            </div>
            <Boxes size={17} aria-hidden="true" />
          </div>
          <ul className="architecture-worker-list">
            {workerServices.map(({ title, description, Icon }) => (
              <li key={title}>
                <span className="architecture-worker-icon"><Icon size={15} aria-hidden="true" /></span>
                <div><strong>{title}</strong><p>{description}</p></div>
              </li>
            ))}
          </ul>
          <p className="architecture-queue-note"><Database size={14} aria-hidden="true" /><span>Queued work is stored in PostgreSQL; no Redis or NATS broker is used in this flow.</span></p>
        </section>

        <section className="architecture-panel architecture-servers-panel" aria-labelledby="architecture-servers-title">
          <div className="architecture-panel-heading">
            <div>
              <h2 id="architecture-servers-title">Connected server fleet</h2>
              <p>Configured SSH targets and their latest Observer connection check.</p>
            </div>
            <Server size={17} aria-hidden="true" />
          </div>
          {loadingServers && servers.length === 0 ? <div className="architecture-server-state"><LoaderCircle className="server-spin" size={16} />Loading current server inventory</div>
            : serverLoadError && servers.length === 0 ? <div className="architecture-server-state"><button type="button" onClick={() => loadServers()}>Try again</button></div>
              : servers.length === 0 ? <div className="architecture-server-state"><Server size={17} /><span>No servers are registered in this workspace yet.</span></div>
                : <div className="architecture-server-map">
                  <div className="architecture-server-map-source"><span><Terminal size={15} aria-hidden="true" /></span><strong>Command worker</strong><small>SSH target</small></div>
                  <div className="architecture-server-map-nodes">
                    {servers.map((server) => {
                      const state = connectionState(server)
                      const metadata = [server.group_name, server.environment].filter(Boolean)
                      return <article className="architecture-server-node" key={server.id}>
                        <div className="architecture-server-node-heading">
                          <span className="architecture-server-node-icon"><Server size={14} aria-hidden="true" /></span>
                          <strong title={server.name}>{server.name}</strong>
                          <span className={`architecture-connection-state is-${state.tone}`}><i aria-hidden="true" />{state.label}</span>
                        </div>
                        <code>{server.address}:{server.ssh_port}</code>
                        <div className="architecture-server-node-meta">
                          {metadata.length > 0 ? metadata.map((value, index) => <span key={`${value}-${index}`}>{value}</span>) : <span>Workspace server</span>}
                          {server.tags?.length > 0 && <span>{server.tags.join(' · ')}</span>}
                        </div>
                        <small className="architecture-server-checked-at"><Clock3 size={12} aria-hidden="true" />{formatCheckedAt(server.last_ssh_checked_at)}</small>
                      </article>
                    })}
                  </div>
                </div>}
          <button className="architecture-link-button" type="button" onClick={() => onNavigate('/servers')}>
            Open Servers <ArrowRight size={14} aria-hidden="true" />
          </button>
        </section>
      </div>

      <aside className="architecture-static-note">
        <span><Activity size={15} aria-hidden="true" /></span>
        <p><strong>Server nodes load from the current workspace.</strong> Connection states show the latest SSH check; Dashboard and Report provide live health and runtime status.</p>
        <button type="button" onClick={() => onNavigate('/dashboard')}>Open Dashboard <ArrowRight size={14} aria-hidden="true" /></button>
      </aside>
    </div>
  )
}
