import { useCallback, useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Check, CircleAlert, LoaderCircle, Play, Server, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { toastAppError } from '../../app/errorNotifications.js'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import useInstallerTask, { useStoredInstallerServerId } from './useInstallerTask.js'
import './DnsChangerPage.css'

const CONFIG_DIRECTORY = '/etc/systemd/resolved.conf.d'
const CONFIG_FILE = `${CONFIG_DIRECTORY}/99-observer-dns.conf`

function splitNameservers(value) {
  return [...new Set(value.split(/[\s,]+/).map((item) => item.trim()).filter(Boolean))]
}

function shellQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`
}

function makeCommandPlan(nameservers) {
  const values = nameservers.length ? nameservers : ['<DNS address>']
  const dnsLine = `DNS=${values.join(' ')}`
  const privileged = (command) => `if [ "$(id -u)" -eq 0 ]; then ${command}; else sudo -n ${command}; fi`
  const printf = `printf '%s\\n' '[Resolve]' ${shellQuote(dnsLine)}`
  const rootWrite = `${printf} | tee ${shellQuote(CONFIG_FILE)} >/dev/null`
  const sudoWrite = `${printf} | sudo -n tee ${shellQuote(CONFIG_FILE)} >/dev/null`
  const verify = [
    'systemctl is-enabled --quiet systemd-resolved',
    'systemctl is-active --quiet systemd-resolved',
    `grep -Fxq '[Resolve]' ${shellQuote(CONFIG_FILE)}`,
    `grep -Fxq ${shellQuote(dnsLine)} ${shellQuote(CONFIG_FILE)}`,
    'resolvectl status >/dev/null',
  ].join(' && ')

  return [
    { id: 'directory', title: 'Create the persistent configuration directory', command: privileged(`install -d -m 0755 ${shellQuote(CONFIG_DIRECTORY)}`) },
    { id: 'configuration', title: 'Save the DNS resolver addresses', command: `if [ "$(id -u)" -eq 0 ]; then ${rootWrite}; else ${sudoWrite}; fi` },
    { id: 'enable', title: 'Enable systemd-resolved at startup', command: privileged('systemctl enable --now systemd-resolved') },
    { id: 'restart', title: 'Restart systemd-resolved to apply the DNS settings', command: privileged('systemctl restart systemd-resolved') },
    { id: 'verify', title: 'Verify the saved configuration and active service', command: verify },
  ]
}

function errorMessage(payload, fallback) {
  if (typeof payload.detail === 'string') return payload.detail
  if (Array.isArray(payload.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return fallback
}

function StepMark({ status }) {
  if (status === 'success') return <Check size={14} aria-hidden="true" />
  if (status === 'running') return <LoaderCircle className="dns-step-spinner" size={14} aria-hidden="true" />
  if (status === 'failed') return <X size={14} aria-hidden="true" />
  return <span aria-hidden="true" />
}

export default function DnsChangerPage({ user, onNavigate, onSessionExpired }) {
  const [servers, setServers] = useState([])
  const [serverId, setServerId] = useStoredInstallerServerId('dns')
  const [serverLoading, setServerLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [nameserverText, setNameserverText] = useState('')
  const [isStarting, setIsStarting] = useState(false)
  const [formError, setFormError] = useState('')
  const { task, startTask, isLoadingTask } = useInstallerTask({ installerType: 'dns', serverId, onSessionExpired })

  const request = useCallback(async (path, options = {}) => {
    const response = await fetch(path, {
      ...options,
      credentials: 'include',
      cache: 'no-store',
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
    })
    const payload = await response.json().catch(() => ({}))
    if (response.status === 401) {
      onSessionExpired?.()
      throw new Error('Your session has ended. Sign in again to continue.')
    }
    if (!response.ok) throw new Error(errorMessage(payload, 'Observer could not complete the request. Try again.'))
    return payload
  }, [onSessionExpired])

  const nameservers = useMemo(() => splitNameservers(nameserverText), [nameserverText])
  const selectedServer = servers.find((server) => String(server.id) === serverId)
  const canConfigureServers = Boolean(user?.is_admin || user?.server_group_roles?.some((membership) => membership.role === 'maintainer'))
  const phase = isStarting ? 'checking' : task?.status === 'queued' ? 'queued' : task?.status === 'running' ? 'running' : task?.status === 'success' ? 'complete' : task?.status === 'already_installed' ? 'already' : task?.status === 'failed' ? 'failed' : 'idle'
  const steps = task?.steps?.length ? task.steps : makeCommandPlan(nameservers).map((step) => ({ ...step, status: 'pending', output: '', error: '' }))
  const currentStep = Math.max(steps.findIndex((step) => step.status === 'running') + 1, steps.filter((step) => step.status === 'success').length)
  const busy = isStarting || phase === 'queued' || phase === 'running'

  useEffect(() => {
    const controller = new AbortController()
    setServerLoading(true)
    request('/api/v1/servers', { signal: controller.signal })
      .then((items) => setServers(items))
      .catch((error) => {
        if (error.name !== 'AbortError') {
          setLoadError('failed')
          toastAppError(error, 'Could not load servers.')
        }
      })
      .finally(() => { if (!controller.signal.aborted) setServerLoading(false) })
    return () => controller.abort()
  }, [request])

  useEffect(() => {
    if (task?.inputs?.nameservers?.length) setNameserverText(task.inputs.nameservers.join('\n'))
  }, [task?.id])

  useEffect(() => {
    if (serverId && servers.length && !servers.some((server) => String(server.id) === serverId)) setServerId('')
  }, [serverId, servers, setServerId])

  function changeNameservers(event) {
    setNameserverText(event.target.value)
    setFormError('')
  }

  function changeServer(nextServerId) {
    setServerId(nextServerId)
    setFormError('')
  }

  async function startDnsChange(event) {
    event.preventDefault()
    setFormError('')
    if (!serverId) {
      setFormError('Choose a server to continue.')
      return
    }
    if (!canConfigureServers) {
      setFormError('Maintainer access is required to change server DNS settings.')
      return
    }
    if (!nameservers.length) {
      setFormError('Enter at least one DNS address.')
      return
    }
    if (nameservers.length > 8) {
      setFormError('Enter no more than 8 DNS addresses.')
      return
    }

    setIsStarting(true)
    try {
      const createdTask = await startTask({ nameservers })
      setNameserverText((createdTask.inputs?.nameservers || nameservers).join('\n'))
      if (createdTask.status === 'already_installed') {
        toast.success('DNS settings are already installed.')
      } else if (createdTask.reused) {
        toast('This DNS task is already running in the background.')
      } else {
        toast.success('DNS change started in the background.')
      }
    } catch (error) {
      setFormError('')
      toastAppError(error, 'DNS configuration could not be completed.')
    } finally {
      setIsStarting(false)
    }
  }

  const buttonLabel = phase === 'checking'
    ? 'Checking server…'
    : phase === 'queued'
      ? 'Queued in background…'
      : phase === 'running' && !task?.steps?.length
        ? 'Checking server…'
        : phase === 'running'
          ? `Running step ${currentStep} of ${steps.length}…`
          : phase === 'complete'
            ? 'Run again'
            : 'Start DNS change'

  return (
    <div className="dns-changer-page">
      <header className="dns-changer-heading">
        <h1>DNS Changer</h1>
        <button className="dns-back-button" type="button" onClick={() => onNavigate('/installer')}>
          <ArrowLeft size={15} aria-hidden="true" /> Installer
        </button>
      </header>

      <div className="dns-changer-layout">
        <form className="dns-config-card" onSubmit={startDnsChange}>
          <div className="dns-card-heading">
            <span className="dns-card-icon"><Server size={17} aria-hidden="true" /></span>
            <div><h2>Target and resolvers</h2><p>Choose the server and enter one or more IP addresses.</p></div>
          </div>

          <label className="dns-field">
            <span>Server</span>
            <CustomSelect
              value={serverId}
              onChange={changeServer}
              options={servers.map((server) => ({ value: String(server.id), label: server.name, detail: `${server.address}:${server.ssh_port}` }))}
              placeholder={serverLoading ? 'Loading servers…' : servers.length ? 'Choose a server' : 'No servers available'}
              ariaLabel="Choose the server whose DNS settings should change"
              disabled={serverLoading || busy || servers.length === 0}
            />
          </label>

          <label className="dns-field" htmlFor="dns-nameservers">
            <span>DNS addresses</span>
            <textarea
              id="dns-nameservers"
              value={nameserverText}
              onChange={changeNameservers}
              placeholder={'1.1.1.1\n8.8.8.8'}
              rows={4}
              maxLength={512}
              spellCheck="false"
              disabled={busy}
              aria-describedby="dns-nameserver-hint"
            />
            <small id="dns-nameserver-hint">IPv4 or IPv6 addresses. Separate them with a new line or comma.</small>
          </label>

          {selectedServer && <div className="dns-selected-server"><Server size={13} aria-hidden="true" /><span>{selectedServer.name}</span><small>{selectedServer.environment || 'Server'} · {selectedServer.address}</small></div>}
          {serverLoading && <LoadingState className="dns-server-loading" spinnerSize={16}>Loading servers</LoadingState>}
          {!serverLoading && !servers.length && !loadError && <p className="dns-inline-empty">Register a server before changing its DNS settings.</p>}
          {formError && <p className="dns-form-error" role="alert"><CircleAlert size={14} />{formError}</p>}
          {!canConfigureServers && !serverLoading && <p className="dns-access-note">Maintainer access is required to run server configuration commands.</p>}

          <button className="dns-start-button" type="submit" disabled={busy || serverLoading || !serverId || !nameservers.length || !canConfigureServers}>
            {busy ? <LoaderCircle className="dns-step-spinner" size={15} aria-hidden="true" /> : <Play size={14} fill="currentColor" aria-hidden="true" />}
            {buttonLabel}
          </button>
        </form>

        <section className="dns-commands-card" aria-labelledby="dns-commands-title" aria-busy={busy}>
          <header className="dns-commands-heading">
            <div><span className="dns-changer-kicker">EXECUTION PLAN</span><h2 id="dns-commands-title">Commands</h2></div>
            <span className={`dns-run-status dns-run-status-${phase}`} role="status">
              {phase === 'checking' || (phase === 'running' && !task?.steps?.length) ? 'Checking' : phase === 'queued' ? 'Queued' : phase === 'running' ? `${currentStep}/${steps.length}` : phase === 'complete' || phase === 'already' ? 'Complete' : phase === 'failed' ? 'Needs attention' : isLoadingTask ? 'Loading task' : 'Ready'}
            </span>
          </header>
          <p className="dns-commands-intro">The server is checked first. If the requested DNS is already active, every step is marked complete without running the setup commands.</p>
          <ol className="dns-step-list" aria-label="DNS configuration commands">
            {steps.map((step, index) => (
              <li className={`dns-step dns-step-${step.status}`} key={step.id}>
                <span className="dns-step-check" aria-label={step.status === 'success' ? 'Completed' : step.status === 'running' ? 'Running' : step.status === 'failed' ? 'Failed' : 'Not run'}>
                  <StepMark status={step.status} />
                </span>
                <div className="dns-step-content">
                  <div className="dns-step-title-row"><span className="dns-step-number">{String(index + 1).padStart(2, '0')}</span><h3>{step.title}</h3></div>
                  <pre className="dns-step-command"><code>{step.command}</code></pre>
                  {step.output && <details className="dns-step-output"><summary>Command output</summary><pre>{step.output}</pre></details>}
                </div>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  )
}
