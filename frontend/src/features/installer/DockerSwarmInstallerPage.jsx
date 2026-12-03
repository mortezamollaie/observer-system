import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, Check, CircleAlert, LoaderCircle, Network, Play, Server, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { toastAppError } from '../../app/errorNotifications.js'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import useInstallerTask, { useStoredInstallerServerId } from './useInstallerTask.js'
import './DockerInstallerPage.css'
import './DockerSwarmInstallerPage.css'

function errorMessage(payload, fallback) {
  if (typeof payload.detail === 'string') return payload.detail
  if (Array.isArray(payload.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return fallback
}

function StepMark({ status }) {
  if (status === 'success') return <Check size={14} aria-hidden="true" />
  if (status === 'running') return <LoaderCircle className="docker-step-spinner" size={14} aria-hidden="true" />
  if (status === 'failed') return <X size={14} aria-hidden="true" />
  return <span aria-hidden="true" />
}

export default function DockerSwarmInstallerPage({ user, onNavigate, onSessionExpired }) {
  const [servers, setServers] = useState([])
  const [serverId, setServerId] = useStoredInstallerServerId('docker-swarm')
  const [advertiseAddr, setAdvertiseAddr] = useState('')
  const [serverLoading, setServerLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [isStarting, setIsStarting] = useState(false)
  const [formError, setFormError] = useState('')
  const { task, startTask, isLoadingTask } = useInstallerTask({ installerType: 'docker-swarm', serverId, onSessionExpired })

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

  const selectedServer = servers.find((server) => String(server.id) === serverId)
  const canConfigureServers = Boolean(user?.is_admin || user?.server_group_roles?.some((membership) => membership.role === 'maintainer'))
  const phase = isStarting ? 'checking' : task?.status === 'queued' ? 'queued' : task?.status === 'running' ? 'running' : task?.status === 'success' ? 'complete' : task?.status === 'already_installed' ? 'already' : task?.status === 'failed' ? 'failed' : 'idle'
  const steps = task?.steps?.length ? task.steps : [{
    id: 'initialize',
    title: 'Initialize Docker Swarm',
    command: `docker swarm init${advertiseAddr.trim() ? ` --advertise-addr ${advertiseAddr.trim()}` : ''}`,
    status: 'pending',
    output: '',
    error: '',
  }]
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
    if (serverId && servers.length && !servers.some((server) => String(server.id) === serverId)) setServerId('')
  }, [serverId, servers, setServerId])

  async function startSwarm(event) {
    event.preventDefault()
    setFormError('')
    if (!serverId) {
      setFormError('Choose a server to continue.')
      return
    }
    if (!canConfigureServers) {
      setFormError('Maintainer access is required to initialize Docker Swarm.')
      return
    }

    setIsStarting(true)
    try {
      const createdTask = await startTask({ advertise_addr: advertiseAddr.trim() || null })
      if (createdTask.status === 'already_installed') {
        toast.success('Docker Swarm is already active on this server.')
      } else if (createdTask.reused) {
        toast('This Docker Swarm task is already running in the background.')
      } else {
        toast.success('Docker Swarm initialization started.')
      }
    } catch (error) {
      setFormError('')
      toastAppError(error, 'Docker Swarm could not be initialized.')
    } finally {
      setIsStarting(false)
    }
  }

  const buttonLabel = phase === 'checking'
    ? 'Checking server…'
    : phase === 'queued'
      ? 'Queued in background…'
      : phase === 'running' && !task?.steps?.length
        ? 'Checking Docker…'
        : phase === 'running'
          ? 'Initializing Swarm…'
          : phase === 'complete' || phase === 'already'
            ? 'Check Swarm again'
            : 'Initialize Docker Swarm'

  return (
    <div className="docker-installer-page docker-swarm-installer-page">
      <header className="docker-installer-heading">
        <h1>Docker Swarm Installer</h1>
        <button className="docker-back-button" type="button" onClick={() => onNavigate('/installer')}>
          <ArrowLeft size={15} aria-hidden="true" /> Installer
        </button>
      </header>

      <div className="docker-workflow-layout">
        <form className="docker-config-card" onSubmit={startSwarm}>
          <div className="docker-card-heading">
            <span className="docker-card-icon docker-swarm-card-icon"><Network size={17} aria-hidden="true" /></span>
            <div><h2>Installation target</h2><p>Prepare a Docker Engine as a Swarm manager.</p></div>
          </div>

          <label className="docker-field">
            <span>Server</span>
            <CustomSelect
              value={serverId}
              onChange={(value) => { setServerId(value); setFormError('') }}
              options={servers.map((server) => ({ value: String(server.id), label: server.name, detail: `${server.address}:${server.ssh_port}` }))}
              placeholder={serverLoading ? 'Loading servers…' : servers.length ? 'Choose a server' : 'No servers available'}
              ariaLabel="Choose the server where Docker Swarm should be initialized"
              disabled={serverLoading || busy || servers.length === 0}
            />
          </label>

          <label className="docker-field">
            <span>Advertise address <small>(optional)</small></span>
            <input
              className="docker-swarm-address-input"
              type="text"
              inputMode="url"
              autoComplete="off"
              spellCheck="false"
              value={advertiseAddr}
              onChange={(event) => setAdvertiseAddr(event.target.value)}
              placeholder="For example, 203.0.113.10"
              aria-label="Docker Swarm advertise address"
              disabled={busy}
            />
            <small className="docker-swarm-field-help">Set the IP address other Swarm nodes can reach. Needed when the server has multiple network addresses.</small>
          </label>

          {selectedServer && <div className="docker-selected-server"><Server size={13} aria-hidden="true" /><span>{selectedServer.name}</span><small>{selectedServer.environment || 'Server'} · {selectedServer.address}</small></div>}
          {serverLoading && <LoadingState className="docker-server-loading" spinnerSize={16}>Loading servers</LoadingState>}
          {!serverLoading && !servers.length && !loadError && <p className="docker-inline-empty">Register a server before initializing Docker Swarm.</p>}
          {formError && <p className="docker-form-error" role="alert"><CircleAlert size={14} />{formError}</p>}
          {!canConfigureServers && !serverLoading && <p className="docker-access-note">Maintainer access is required to run Docker commands on this server.</p>}

          <p className="docker-plan-note">Docker Engine must already be installed and running. If Docker is missing, Observer will ask you to install Docker first. Successful initialization makes this server a Swarm manager.</p>
          <button className="docker-start-button" type="submit" disabled={busy || serverLoading || !serverId || !canConfigureServers}>
            {busy ? <LoaderCircle className="docker-step-spinner" size={15} aria-hidden="true" /> : <Play size={14} fill="currentColor" aria-hidden="true" />}
            {buttonLabel}
          </button>
        </form>

        <section className="docker-commands-card" aria-labelledby="swarm-commands-title" aria-busy={busy}>
          <header className="docker-commands-heading">
            <div><span className="docker-installer-kicker">EXECUTION PLAN</span><h2 id="swarm-commands-title">Commands</h2></div>
            <span className={`docker-run-status docker-run-status-${phase}`} role="status">
              {phase === 'checking' || (phase === 'running' && !task?.steps?.length) ? 'Checking' : phase === 'queued' ? 'Queued' : phase === 'running' ? `${currentStep}/${steps.length}` : phase === 'complete' || phase === 'already' ? 'Complete' : phase === 'failed' ? 'Needs attention' : isLoadingTask ? 'Loading task' : 'Ready'}
            </span>
          </header>
          <p className="docker-commands-intro">Observer checks that Docker Engine is installed and reachable before running <code>docker swarm init</code>. The Swarm join tokens printed by Docker are kept out of task history.</p>
          <ol className="docker-step-list" aria-label="Docker Swarm initialization command">
            {steps.map((step, index) => (
              <li className={`docker-step docker-step-${step.status}`} key={step.id}>
                <span className="docker-step-check" role="img" aria-label={step.status === 'success' ? 'Completed' : step.status === 'running' ? 'Running' : step.status === 'failed' ? 'Failed' : 'Not run'}>
                  <StepMark status={step.status} />
                </span>
                <div className="docker-step-content">
                  <div className="docker-step-title-row"><span className="docker-step-number">{String(index + 1).padStart(2, '0')}</span><h3>{step.title}</h3></div>
                  <pre className="docker-step-command"><code>{step.command}</code></pre>
                  {step.output && <details className="docker-step-output"><summary>Command output</summary><pre>{step.output}</pre></details>}
                </div>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  )
}
