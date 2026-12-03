import { useCallback, useEffect, useState } from 'react'
import { ArrowLeft, Check, CircleAlert, LoaderCircle, Play, Server, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { toastAppError } from '../../app/errorNotifications.js'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import useInstallerTask, { useStoredInstallerServerId } from './useInstallerTask.js'
import './DockerInstallerPage.css'

const KEY_FILE = '/etc/apt/keyrings/docker.asc'
const SOURCE_FILE = '/etc/apt/sources.list.d/docker.sources'

function shellQuote(value) {
  return `'${String(value).replaceAll("'", "'\\''")}'`
}

function makeCommandPlan(distribution = 'ubuntu', codename = '<release>', architecture = '<architecture>') {
  const repoUri = `https://download.docker.com/linux/${distribution}`
  const keyUri = `${repoUri}/gpg`
  const privileged = (command) => `if [ "$(id -u)" -eq 0 ]; then ${command}; else sudo -n ${command}; fi`
  const privilegedEnv = (command) => `if [ "$(id -u)" -eq 0 ]; then DEBIAN_FRONTEND=noninteractive ${command}; else sudo -n env DEBIAN_FRONTEND=noninteractive ${command}; fi`
  const sourceLines = [
    'Types: deb',
    `URIs: ${repoUri}`,
    `Suites: ${codename}`,
    'Components: stable',
    `Architectures: ${architecture}`,
    `Signed-By: ${KEY_FILE}`,
  ]
  const printfSource = `printf '%s\\n' ${sourceLines.map(shellQuote).join(' ')}`
  const sourceCommand = `if [ "$(id -u)" -eq 0 ]; then ${printfSource} | tee ${shellQuote(SOURCE_FILE)} >/dev/null; else ${printfSource} | sudo -n tee ${shellQuote(SOURCE_FILE)} >/dev/null; fi`
  const keyCommand = [
    'key_tmp="$(mktemp)" || exit 1',
    `if ! curl -fsSL ${shellQuote(keyUri)} -o "$key_tmp"; then rm -f "$key_tmp"; exit 1; fi`,
    `if [ "$(id -u)" -eq 0 ]; then install -m 0644 "$key_tmp" ${shellQuote(KEY_FILE)}; else sudo -n install -m 0644 "$key_tmp" ${shellQuote(KEY_FILE)}; fi`,
    'key_status=$?; rm -f "$key_tmp"; exit "$key_status"',
  ].join('; ')
  const verify = [
    'if [ "$(id -u)" -eq 0 ]; then docker version --format \'{{.Server.Version}}\' && docker compose version; else sudo -n docker version --format \'{{.Server.Version}}\' && sudo -n docker compose version; fi',
    'systemctl is-enabled --quiet docker',
    'systemctl is-active --quiet docker',
  ].join(' && ')

  return [
    { id: 'apt-update', title: 'Update the existing APT package indexes', command: privileged('apt-get update') },
    { id: 'prerequisites', title: 'Install HTTPS and certificate prerequisites', command: privileged('apt-get install -y ca-certificates curl') },
    { id: 'keyrings', title: 'Prepare the APT keyring directory', command: privileged('install -m 0755 -d /etc/apt/keyrings') },
    { id: 'signing-key', title: "Add Docker's official repository signing key", command: keyCommand },
    { id: 'key-permissions', title: 'Allow APT to read the Docker signing key', command: privileged(`chmod a+r ${shellQuote(KEY_FILE)}`) },
    { id: 'repository', title: "Add Docker's stable APT repository", command: sourceCommand },
    { id: 'repository-update', title: 'Update APT indexes with the Docker repository', command: privileged('apt-get update') },
    { id: 'packages', title: 'Install Docker Engine, Buildx, and Compose v2', command: privilegedEnv('apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin') },
    { id: 'service', title: 'Enable and start the Docker service', command: privileged('systemctl enable --now docker') },
    { id: 'verify', title: 'Verify Docker Engine, Compose, and service status', command: verify },
  ]
}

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

function platformLabel(result) {
  if (!result?.distribution) return ''
  return `${result.distribution === 'ubuntu' ? 'Ubuntu' : 'Debian'} ${result.codename} · ${result.architecture}`
}

export default function DockerInstallerPage({ user, onNavigate, onSessionExpired }) {
  const [servers, setServers] = useState([])
  const [serverId, setServerId] = useStoredInstallerServerId('docker')
  const [serverLoading, setServerLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [isStarting, setIsStarting] = useState(false)
  const [formError, setFormError] = useState('')
  const [platform, setPlatform] = useState('')
  const { task, startTask, isLoadingTask } = useInstallerTask({ installerType: 'docker', serverId, onSessionExpired })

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
  }, [task?.platform?.distribution, task?.platform?.codename, task?.platform?.architecture])

  useEffect(() => {
    if (serverId && servers.length && !servers.some((server) => String(server.id) === serverId)) setServerId('')
  }, [serverId, servers, setServerId])

  function changeServer(nextServerId) {
    setServerId(nextServerId)
    setFormError('')
    setPlatform('')
  }

  async function startDockerInstall(event) {
    event.preventDefault()
    setFormError('')
    if (!serverId) {
      setFormError('Choose a server to continue.')
      return
    }
    if (!canConfigureServers) {
      setFormError('Maintainer access is required to install Docker.')
      return
    }

    setIsStarting(true)
    try {
      const createdTask = await startTask()
      setPlatform(platformLabel(createdTask.platform))
      if (createdTask.status === 'already_installed') {
        toast.success('Docker Engine and Compose are already installed.')
      } else if (createdTask.reused) {
        toast('This Docker task is already running in the background.')
      } else {
        toast.success('Docker installation started in the background.')
      }
    } catch (error) {
      setFormError('')
      toastAppError(error, 'Docker installation could not be completed.')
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
            : 'Start Docker install'

  return (
    <div className="docker-installer-page">
      <header className="docker-installer-heading">
        <h1>Docker Installer</h1>
        <button className="docker-back-button" type="button" onClick={() => onNavigate('/installer')}>
          <ArrowLeft size={15} aria-hidden="true" /> Installer
        </button>
      </header>

      <div className="docker-workflow-layout">
        <form className="docker-config-card" onSubmit={startDockerInstall}>
          <div className="docker-card-heading">
            <span className="docker-card-icon"><Server size={17} aria-hidden="true" /></span>
            <div><h2>Installation target</h2><p>Select an Ubuntu or Debian server to prepare.</p></div>
          </div>

          <label className="docker-field">
            <span>Server</span>
            <CustomSelect
              value={serverId}
              onChange={changeServer}
              options={servers.map((server) => ({ value: String(server.id), label: server.name, detail: `${server.address}:${server.ssh_port}` }))}
              placeholder={serverLoading ? 'Loading servers…' : servers.length ? 'Choose a server' : 'No servers available'}
              ariaLabel="Choose the server where Docker should be installed"
              disabled={serverLoading || busy || servers.length === 0}
            />
          </label>

          {selectedServer && <div className="docker-selected-server"><Server size={13} aria-hidden="true" /><span>{selectedServer.name}</span><small>{platform || selectedServer.environment || 'Ubuntu / Debian'} · {selectedServer.address}</small></div>}
          {serverLoading && <LoadingState className="docker-server-loading" spinnerSize={16}>Loading servers</LoadingState>}
          {!serverLoading && !servers.length && !loadError && <p className="docker-inline-empty">Register a server before installing Docker.</p>}
          {formError && <p className="docker-form-error" role="alert"><CircleAlert size={14} />{formError}</p>}
          {!canConfigureServers && !serverLoading && <p className="docker-access-note">Maintainer access is required to run package and service commands.</p>}

          <p className="docker-plan-note">APT package indexes are refreshed before Docker is added, then refreshed again before installation.</p>
          <button className="docker-start-button" type="submit" disabled={busy || serverLoading || !serverId || !canConfigureServers}>
            {busy ? <LoaderCircle className="docker-step-spinner" size={15} aria-hidden="true" /> : <Play size={14} fill="currentColor" aria-hidden="true" />}
            {buttonLabel}
          </button>
        </form>

        <section className="docker-commands-card" aria-labelledby="docker-commands-title" aria-busy={busy}>
          <header className="docker-commands-heading">
            <div><span className="docker-installer-kicker">EXECUTION PLAN</span><h2 id="docker-commands-title">Commands</h2></div>
            <span className={`docker-run-status docker-run-status-${phase}`} role="status">
              {phase === 'checking' || (phase === 'running' && !task?.steps?.length) ? 'Checking' : phase === 'queued' ? 'Queued' : phase === 'running' ? `${currentStep}/${steps.length}` : phase === 'complete' || phase === 'already' ? 'Complete' : phase === 'failed' ? 'Needs attention' : isLoadingTask ? 'Loading task' : 'Ready'}
            </span>
          </header>
          <p className="docker-commands-intro">The server is checked first, and its release details fill in the repository commands. If Docker Engine and Compose are already active, every step is marked complete without running the installer.</p>
          <ol className="docker-step-list" aria-label="Docker installation commands">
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
