import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, Check, CircleAlert, LoaderCircle, Play, Server, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { toastAppError } from '../../app/errorNotifications.js'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import useInstallerTask, { useStoredInstallerServerId } from './useInstallerTask.js'
import './NginxInstallerPage.css'

function makeCommandPlan() {
  const privileged = (command) => `if [ "$(id -u)" -eq 0 ]; then ${command}; else sudo -n ${command}; fi`
  const privilegedEnv = (command) => `if [ "$(id -u)" -eq 0 ]; then DEBIAN_FRONTEND=noninteractive ${command}; else sudo -n env DEBIAN_FRONTEND=noninteractive ${command}; fi`

  return [
    { id: 'apt-update', title: 'Update the existing APT package indexes', command: privileged('apt-get update') },
    { id: 'packages', title: 'Install Nginx from the distribution repository', command: privilegedEnv('apt-get install -y nginx') },
    { id: 'config-test', title: 'Test the Nginx configuration', command: privileged('nginx -t') },
    { id: 'service', title: 'Enable and start the Nginx service', command: privileged('systemctl enable --now nginx') },
    {
      id: 'verify',
      title: 'Verify the Nginx version and service status',
      command: privileged('nginx -v 2>&1') + ' && systemctl is-enabled --quiet nginx && systemctl is-active --quiet nginx',
    },
  ]
}

function errorMessage(payload, fallback) {
  if (typeof payload.detail === 'string') return payload.detail
  if (Array.isArray(payload.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return fallback
}

function StepMark({ status }) {
  if (status === 'success') return <Check size={14} aria-hidden="true" />
  if (status === 'running') return <LoaderCircle className="nginx-step-spinner" size={14} aria-hidden="true" />
  if (status === 'failed') return <X size={14} aria-hidden="true" />
  return <span aria-hidden="true" />
}

function platformLabel(result) {
  if (!result?.distribution) return ''
  return `${result.distribution === 'ubuntu' ? 'Ubuntu' : 'Debian'} ${result.codename} · ${result.architecture}`
}

export default function NginxInstallerPage({ user, onNavigate, onSessionExpired }) {
  const [servers, setServers] = useState([])
  const [serverId, setServerId] = useStoredInstallerServerId('nginx')
  const [serverLoading, setServerLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [isStarting, setIsStarting] = useState(false)
  const [formError, setFormError] = useState('')
  const [platform, setPlatform] = useState('')
  const { task, startTask, isLoadingTask } = useInstallerTask({ installerType: 'nginx', serverId, onSessionExpired })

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
  const steps = task?.steps?.length ? task.steps : makeCommandPlan().map((step) => ({ ...step, status: 'pending', output: '', error: '' }))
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
    if (task?.platform?.distribution) setPlatform(platformLabel(task.platform))
  }, [task?.platform?.distribution, task?.platform?.release, task?.platform?.architecture])

  useEffect(() => {
    if (serverId && servers.length && !servers.some((server) => String(server.id) === serverId)) setServerId('')
  }, [serverId, servers, setServerId])

  function changeServer(nextServerId) {
    setServerId(nextServerId)
    setFormError('')
    setPlatform('')
  }

  async function startNginxInstall(event) {
    event.preventDefault()
    setFormError('')
    if (!serverId) {
      setFormError('Choose a server to continue.')
      return
    }
    if (!canConfigureServers) {
      setFormError('Maintainer access is required to install Nginx.')
      return
    }

    setIsStarting(true)
    try {
      const createdTask = await startTask()
      setPlatform(platformLabel(createdTask.platform))
      if (createdTask.status === 'already_installed') {
        toast.success('Nginx is already installed and running.')
      } else if (createdTask.reused) {
        toast('This Nginx task is already running in the background.')
      } else {
        toast.success('Nginx installation started in the background.')
      }
    } catch (error) {
      setFormError('')
      toastAppError(error, 'Nginx installation could not be completed.')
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
            : 'Start Nginx install'

  return (
    <div className="nginx-installer-page">
      <header className="nginx-installer-heading">
        <h1>Nginx Installer</h1>
        <button className="nginx-back-button" type="button" onClick={() => onNavigate('/installer')}>
          <ArrowLeft size={15} aria-hidden="true" /> Installer
        </button>
      </header>

      <div className="nginx-workflow-layout">
        <form className="nginx-config-card" onSubmit={startNginxInstall}>
          <div className="nginx-card-heading">
            <span className="nginx-card-icon"><Server size={17} aria-hidden="true" /></span>
            <div><h2>Installation target</h2><p>Select an Ubuntu or Debian server to prepare.</p></div>
          </div>

          <label className="nginx-field">
            <span>Server</span>
            <CustomSelect
              value={serverId}
              onChange={changeServer}
              options={servers.map((server) => ({ value: String(server.id), label: server.name, detail: `${server.address}:${server.ssh_port}` }))}
              placeholder={serverLoading ? 'Loading servers…' : servers.length ? 'Choose a server' : 'No servers available'}
              ariaLabel="Choose the server where Nginx should be installed"
              disabled={serverLoading || busy || servers.length === 0}
            />
          </label>

          {selectedServer && <div className="nginx-selected-server"><Server size={13} aria-hidden="true" /><span>{selectedServer.name}</span><small>{platform || selectedServer.environment || 'Ubuntu / Debian'} · {selectedServer.address}</small></div>}
          {serverLoading && <LoadingState className="nginx-server-loading" spinnerSize={16}>Loading servers</LoadingState>}
          {!serverLoading && !servers.length && !loadError && <p className="nginx-inline-empty">Register a server before installing Nginx.</p>}
          {formError && <p className="nginx-form-error" role="alert"><CircleAlert size={14} />{formError}</p>}
          {!canConfigureServers && !serverLoading && <p className="nginx-access-note">Maintainer access is required to run package and service commands.</p>}

          <p className="nginx-plan-note">APT package indexes are refreshed before Nginx is installed.</p>
          <button className="nginx-start-button" type="submit" disabled={busy || serverLoading || !serverId || !canConfigureServers}>
            {busy ? <LoaderCircle className="nginx-step-spinner" size={15} aria-hidden="true" /> : <Play size={14} fill="currentColor" aria-hidden="true" />}
            {buttonLabel}
          </button>
        </form>

        <section className="nginx-commands-card" aria-labelledby="nginx-commands-title" aria-busy={busy}>
          <header className="nginx-commands-heading">
            <div><span className="nginx-installer-kicker">EXECUTION PLAN</span><h2 id="nginx-commands-title">Commands</h2></div>
            <span className={`nginx-run-status nginx-run-status-${phase}`} role="status">
              {phase === 'checking' || (phase === 'running' && !task?.steps?.length) ? 'Checking' : phase === 'queued' ? 'Queued' : phase === 'running' ? `${currentStep}/${steps.length}` : phase === 'complete' || phase === 'already' ? 'Complete' : phase === 'failed' ? 'Needs attention' : isLoadingTask ? 'Loading task' : 'Ready'}
            </span>
          </header>
          <p className="nginx-commands-intro">The server is checked first. If Nginx is already installed, its configuration is valid, and its service is active, every step is marked complete without running the installer.</p>
          <ol className="nginx-step-list" aria-label="Nginx installation commands">
            {steps.map((step, index) => (
              <li className={`nginx-step nginx-step-${step.status}`} key={step.id}>
                <span className="nginx-step-check" role="img" aria-label={step.status === 'success' ? 'Completed' : step.status === 'running' ? 'Running' : step.status === 'failed' ? 'Failed' : 'Not run'}>
                  <StepMark status={step.status} />
                </span>
                <div className="nginx-step-content">
                  <div className="nginx-step-title-row"><span className="nginx-step-number">{String(index + 1).padStart(2, '0')}</span><h3>{step.title}</h3></div>
                  <pre className="nginx-step-command"><code>{step.command}</code></pre>
                  {step.output && <details className="nginx-step-output"><summary>Command output</summary><pre>{step.output}</pre></details>}
                </div>
              </li>
            ))}
          </ol>
        </section>
      </div>
    </div>
  )
}
