import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp, CheckCircle2, ChevronLeft, ChevronRight, CircleAlert, ExternalLink, File, Folder, GitBranch, Globe, History, Info, LoaderCircle, Network, Plus, RefreshCw, Search, Server, Settings2, Trash2, UserRound, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { toastAppError } from '../../app/errorNotifications.js'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import { ProjectSetupSteps, SetupLoading, SetupPending, SetupProgress, SetupStageHeading } from './ProjectSetupUI.jsx'
import './ProjectsPage.css'
import './ProjectSetup.css'

const PROJECTS_PAGE_SIZE = 50
const BUILD_FOLDERS_PAGE_SIZE = 10
const COMMAND_RUNS_PAGE_SIZE = 10
const NAME_WORDS = {
  first: ['amber', 'brisk', 'bright', 'calm', 'clever', 'coral', 'crisp', 'gentle', 'golden', 'hidden', 'lucid', 'mellow', 'mossy', 'noble', 'quiet', 'silver', 'sunny', 'velvet', 'vivid', 'wild'],
  second: ['birch', 'brook', 'cedar', 'cliff', 'cloud', 'comet', 'delta', 'field', 'forest', 'harbor', 'island', 'meadow', 'orbit', 'river', 'summit', 'valley', 'willow', 'canyon', 'copper', 'dawn'],
  third: ['badger', 'crane', 'dolphin', 'falcon', 'finch', 'fox', 'gecko', 'heron', 'lynx', 'otter', 'panda', 'raven', 'robin', 'seal', 'tiger', 'whale', 'wolf', 'wren', 'yak', 'zebra'],
}

function uniqueProjectName(existingNames) {
  const existing = new Set(existingNames.map((name) => name.trim().toLowerCase()))
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const word = (list) => list[Math.floor(Math.random() * list.length)]
    const candidate = `${word(NAME_WORDS.first)}-${word(NAME_WORDS.second)}-${word(NAME_WORDS.third)}`
    if (!existing.has(candidate)) return candidate
  }
  return `bright-orbit-fox-${crypto.randomUUID().slice(0, 8)}`
}

async function request(path, signal, onSessionExpired, options = {}) {
  const response = await fetch(path, { credentials: 'include', cache: 'no-store', signal, ...options })
  const payload = await response.json().catch(() => ({}))
  if (response.status === 401) {
    onSessionExpired?.()
    throw new Error('Your Observer session expired. Sign in again to continue.')
  }
  if (!response.ok) {
    const detail = typeof payload.detail === 'string' ? payload.detail : 'The request could not be completed.'
    throw new Error(detail)
  }
  return payload
}

async function loadProjectNames(signal, onSessionExpired) {
  const firstPage = await request(`/api/v1/project-pools/projects/build-folders/page?page=1&page_size=${PROJECTS_PAGE_SIZE}`, signal, onSessionExpired)
  const pageCount = Math.ceil((firstPage.total || 0) / PROJECTS_PAGE_SIZE)
  const remainingPages = await Promise.all(Array.from({ length: Math.max(0, pageCount - 1) }, (_, index) => (
    request(`/api/v1/project-pools/projects/build-folders/page?page=${index + 2}&page_size=${PROJECTS_PAGE_SIZE}`, signal, onSessionExpired)
  )))
  return [firstPage, ...remainingPages].flatMap((page) => page.items || []).map((project) => project.project_name)
}

function queryValue(name) {
  return new URLSearchParams(window.location.search).get(name) || ''
}

function formatFileSize(bytes) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

function formatFileDate(timestamp) {
  if (!timestamp) return '—'
  const value = typeof timestamp === 'number' ? timestamp * 1000 : timestamp
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value))
}

function formatProjectDate(timestamp) {
  if (!timestamp) return '—'
  const value = typeof timestamp === 'number' ? timestamp * 1000 : timestamp
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value))
}

function formatProjectUpstream(port) {
  const host = port?.upstream_host || '127.0.0.1'
  return `${host.includes(':') ? `[${host}]` : host}:${port?.port || 'port'}`
}

function projectPortService(port) {
  return `${port.service || 'Project service'}${port.container_port ? ` · ${port.container_port}/TCP` : ''}`
}

function projectOperationTitle(operation) {
  return operation === 'update' ? 'Update & deploy' : operation === 'redeploy' ? 'Redeploy' : operation === 'steps' ? 'Run commands' : 'Project commands'
}

function createProjectCommandStep(step = {}, index = 0) {
  return {
    id: step.id || crypto.randomUUID(),
    name: step.name || `Step ${index + 1}`,
    command_text: step.command_text || '',
    timeout_seconds: Number(step.timeout_seconds) || 1200,
  }
}

function normalizeProjectCommandSteps(steps, legacyCommands = '') {
  if (Array.isArray(steps) && steps.length) return steps.map((step, index) => createProjectCommandStep(step, index))
  if (legacyCommands.trim()) return [createProjectCommandStep({ id: 'legacy-saved-commands', name: 'Saved commands', command_text: legacyCommands, timeout_seconds: 1200 })]
  return [createProjectCommandStep()]
}

function serializeProjectCommandSteps(steps) {
  return JSON.stringify(steps.map(({ id, name, command_text, timeout_seconds }) => ({
    id,
    name: name.trim(),
    command_text: command_text.trim(),
    timeout_seconds: Number(timeout_seconds),
  })))
}

function projectCommandStepsAreValid(steps) {
  return steps.length > 0 && steps.length <= 50 && steps.every((step) => (
    step.name.trim() && step.command_text.trim() && Number.isInteger(Number(step.timeout_seconds)) && Number(step.timeout_seconds) >= 1 && Number(step.timeout_seconds) <= 1800
  )) && steps.reduce((size, step) => size + new TextEncoder().encode(step.command_text).length, 0) <= 20000
}

function formatProjectRunCommands(commands) {
  try {
    const steps = JSON.parse(commands)
    if (Array.isArray(steps)) return steps.map((step, index) => (
      `${String(index + 1).padStart(2, '0')}. ${step.name}\n${step.command_text}`
    )).join('\n\n')
  } catch { /* Earlier runs stored a plain shell script. */ }
  return commands
}

function formatProjectDeletedAt(timestamp) {
  if (!timestamp) return ''
  const value = typeof timestamp === 'number' ? timestamp * 1000 : timestamp
  return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(value))
}

function pageItems(current, total) {
  const pages = Math.max(1, Math.ceil(total / BUILD_FOLDERS_PAGE_SIZE))
  if (pages <= 5) return Array.from({ length: pages }, (_, index) => index + 1)
  const visible = new Set([1, pages, current, current - 1, current + 1].filter((page) => page >= 1 && page <= pages))
  return [...visible].sort((left, right) => left - right).flatMap((page, index, all) => (
    index && page - all[index - 1] > 1 ? [`gap-${page}`, page] : [page]
  ))
}

function projectStatus(project) {
  if (project.folder_deleted) return { label: 'Folder deleted', className: 'is-deleted' }
  if (project.status === 'create_failed' || project.status === 'cleanup_failed' || project.status === 'blocked') {
    return { label: project.status === 'create_failed' ? 'Creation failed' : 'Cleanup needs attention', className: 'is-failed' }
  }
  if (project.status === 'cleaning') return { label: 'Deleting folder', className: 'is-cleaning' }
  if (project.status === 'retained') return { label: 'Project still running', className: 'is-active' }
  if (project.status === 'abandoned') return { label: 'Cleanup scheduled', className: 'is-cleaning' }
  return { label: project.progress_label, className: 'is-active' }
}

export function ProjectPoolProjectDomainStep({ onNavigate, onSessionExpired }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reload, setReload] = useState(0)
  const [selectedDomainId, setSelectedDomainId] = useState('')
  const [selectedPort, setSelectedPort] = useState('')
  const [operation, setOperation] = useState('')
  const folderId = queryValue('folder')

  useEffect(() => {
    const controller = new AbortController()
    let refreshTimer
    setLoading(true)
    setLoadError('')
    if (!folderId) {
      setData(null)
      setLoadError('This project setup has no build folder. Return to Projects and continue the setup again.')
      setLoading(false)
      return () => controller.abort()
    }
    request(`/api/v1/project-pools/projects/build-folders/${encodeURIComponent(folderId)}/domain-binding`, controller.signal, onSessionExpired)
      .then((payload) => {
        if (controller.signal.aborted) return
        setData(payload)
        setSelectedDomainId(payload.binding?.domain_id ? String(payload.binding.domain_id) : String(payload.domains?.[0]?.id || ''))
        const preferredPort = payload.ports?.find((port) => port.eligible && port.port === payload.binding?.port)?.port
          || payload.ports?.find((port) => port.eligible)?.port
          || ''
        setSelectedPort(preferredPort ? String(preferredPort) : '')
        if (['configuring', 'removing'].includes(payload.binding?.status)) {
          refreshTimer = window.setTimeout(() => setReload((value) => value + 1), 3000)
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setLoadError(error.message || 'Could not load project domain setup.')
          toastAppError(error, 'Could not load project domain setup.')
        }
      })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => {
      controller.abort()
      if (refreshTimer) window.clearTimeout(refreshTimer)
    }
  }, [folderId, reload, onSessionExpired])

  function scanProjectPorts() {
    if (!folderId || operation) return
    setOperation('scan')
    request(`/api/v1/project-pools/projects/build-folders/${encodeURIComponent(folderId)}/ports/scan`, undefined, onSessionExpired, { method: 'POST' })
      .then(() => {
        toast.success('Project ports refreshed.')
        setReload((value) => value + 1)
      })
      .catch((error) => toastAppError(error, 'Could not refresh project ports.'))
      .finally(() => setOperation(''))
  }

  function connectDomain(event) {
    event.preventDefault()
    if (!folderId || !selectedDomainId || !selectedPort || operation) return
    setOperation('bind')
    request(`/api/v1/project-pools/projects/build-folders/${encodeURIComponent(folderId)}/domain-binding`, undefined, onSessionExpired, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ domain_id: Number(selectedDomainId), port: Number(selectedPort) }),
    }).then((payload) => {
      setData((current) => current ? { ...current, binding: payload } : current)
      toast.success(`${payload.domain} is connected over HTTPS.`)
    }).catch((error) => {
      toastAppError(error, 'Could not configure this domain.')
      setReload((value) => value + 1)
    }).finally(() => setOperation(''))
  }

  const ports = data?.ports || []
  const eligiblePorts = ports.filter((port) => port.eligible)
  const uniquePorts = eligiblePorts.filter((port, index, all) => all.findIndex((item) => item.port === port.port) === index)
  const selectedPortRecord = uniquePorts.find((port) => String(port.port) === selectedPort)
  const binding = data?.binding
  const bindingInProgress = ['configuring', 'removing'].includes(binding?.status)
  const bindingSucceeded = binding?.status === 'success'
  const domainOptions = (data?.domains || []).map((domain) => ({
    value: String(domain.id),
    label: domain.title,
    detail: `${domain.domain} · ${domain.server_address}`,
  }))
  const portOptions = uniquePorts.map((port) => ({
    value: String(port.port),
    label: `${port.port}${port.container_port ? ` → ${port.container_port}` : ''}`,
    detail: `${projectPortService(port)} · ${formatProjectUpstream(port)}`,
  }))

  return (
    <div className="server-page-frame command-center project-pool-project-create-page project-pool-domain-step-page">
      <header className="page-heading project-pool-project-step2-header">
        <div><h1>Connect domain</h1><p>Route a domain to your project over HTTPS.</p></div>
        <button className="secondary-button compact project-pool-project-create-back-button" type="button" onClick={() => onNavigate('/project-pools/projects')}>
          <ArrowLeft size={14} aria-hidden="true" />Back
        </button>
      </header>
      <div className="project-pool-project-steps-shell">
        <ProjectSetupSteps currentStep={3} />
      </div>
      <main className="project-pool-domain-step-content" aria-label="Connect a project domain">
        {loading ? <SetupLoading label="Loading project ports and domains…" skeletonCount={2} />
          : loadError ? <section className="project-pool-domain-step-card is-error" role="alert">
            <CircleAlert size={18} aria-hidden="true" />
            <div><h2>Domain setup unavailable</h2><p>{loadError}</p></div>
          </section>
            : <>
              <header className="project-pool-domain-step-summary">
                <div><span>Project</span><strong>{data?.project_name}</strong></div>
                <div><span>Server</span><strong>{data?.server_name} · {data?.server_address}</strong></div>
                <small title={data?.folder_path}>{data?.folder_path}</small>
              </header>

              {bindingSucceeded ? <section className="project-pool-domain-step-card is-success" role="status">
                <CheckCircle2 size={20} aria-hidden="true" />
                <div className="project-pool-domain-step-result">
                  <h2>Domain connected</h2>
                  <p><a href={binding.url} target="_blank" rel="noreferrer">{binding.url}</a> is connected to project port <code>{binding.port}</code>.</p>
                  <details className="project-pool-domain-step-log">
                    <summary><Info size={14} aria-hidden="true" />View setup log</summary>
                    <pre>{binding.log || 'Nginx and HTTPS setup completed.'}</pre>
                  </details>
                </div>
              </section> : bindingInProgress ? <section className="project-pool-domain-step-card is-running" aria-label="Domain setup">
                <div className="project-pool-domain-step-result">
                  <SetupProgress label={binding.status === 'removing' ? 'Removing domain route' : 'Configuring Nginx and HTTPS'} detail={binding.status === 'removing' ? 'Removing the managed Nginx site and releasing the domain…' : 'Creating the site, testing and reloading Nginx, then requesting the certificate with Certbot…'} />
                </div>
              </section> : <>
                <section className="project-pool-domain-ports" aria-labelledby="project-pool-domain-ports-title">
                  <div className="project-pool-domain-ports-heading">
                    <div><h2 id="project-pool-domain-ports-title"><Network size={16} aria-hidden="true" />Project ports</h2>
                      <p>{data?.ports_checked_at ? `Last scan ${formatProjectDate(data.ports_checked_at)}` : 'No port scan has been saved yet.'}</p></div>
                    <button className="secondary-button compact" type="button" onClick={scanProjectPorts} disabled={Boolean(operation)}>
                      {operation === 'scan' ? <LoaderCircle className="project-pool-domain-step-spinner" size={14} aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}
                      {operation === 'scan' ? 'Scanning…' : 'Refresh ports'}
                    </button>
                  </div>
                  {data?.port_scan_warning && <p className="project-pool-domain-step-warning">{data.port_scan_warning}</p>}
                  {uniquePorts.length > 0 ? <>
                    <p className="project-pool-domain-step-port-count">{uniquePorts.length} project TCP {uniquePorts.length === 1 ? 'port is' : 'ports are'} available for Nginx. Choose the web service's published host port.</p>
                    <ul className="project-setup-domain-list" aria-label="Available project ports">{uniquePorts.map((port) => <li key={port.port}><strong>{port.port}<small>/TCP</small></strong><span>{projectPortService(port)}</span><code>{formatProjectUpstream(port)}</code></li>)}</ul>
                  </>
                    : <p className="project-pool-domain-step-empty-note">No supported project TCP port was detected. Start your Compose services with a published web port, such as <code>8020:8000</code>, and refresh the scan. A process started directly on the server can use a loopback address.</p>}
                </section>

                {binding?.status === 'failed' && <section className="project-pool-domain-step-card is-error" role="alert">
                  <CircleAlert size={18} aria-hidden="true" />
                  <div className="project-pool-domain-step-result">
                    <h2>Domain setup failed</h2><p>{binding.error || 'The route could not be completed.'}</p>
                    {binding.log && <details className="project-pool-domain-step-log"><summary><Info size={14} aria-hidden="true" />View setup log</summary><pre>{binding.log}</pre></details>}
                  </div>
                </section>}

                {operation === 'bind' && <section className="project-pool-domain-step-card is-running" aria-label="Domain setup">
                  <div className="project-pool-domain-step-result"><SetupProgress label="Configuring Nginx and HTTPS" detail="Creating the site, testing and reloading Nginx, then requesting the certificate with Certbot…" /></div>
                </section>}
                <form className="project-pool-domain-step-form" onSubmit={connectDomain}>
                  <label><span>Domain</span><CustomSelect className="project-pool-domain-step-select" value={selectedDomainId} onChange={setSelectedDomainId} options={domainOptions} placeholder="Choose a bound domain" ariaLabel="Choose a project domain" disabled={Boolean(operation) || domainOptions.length === 0} /></label>
                  <label><span>Project port</span><CustomSelect className="project-pool-domain-step-select" value={selectedPort} onChange={setSelectedPort} options={portOptions} placeholder="Choose a published project port" ariaLabel="Choose an open project port" disabled={Boolean(operation) || uniquePorts.length === 0} /></label>
                  <div className="project-pool-domain-step-preview">
                    <span>Route preview</span>
                    <code>{domainOptions.find((option) => option.value === selectedDomainId)?.detail?.split(' · ')[0] || 'domain'} → {formatProjectUpstream(selectedPortRecord)}</code>
                    <small>Observer will create the Nginx site, run <code>nginx -t</code>, reload Nginx, and request HTTPS with Certbot.</small>
                  </div>
                  <div className="project-pool-domain-step-actions">
                    {domainOptions.length === 0 && <small>No active, DNS-bound, unused domain is available on this server.</small>}
                    <button className="primary-button compact" type="submit" disabled={Boolean(operation) || !selectedDomainId || !selectedPortRecord || domainOptions.length === 0}>
                      {operation === 'bind' ? 'Configuring…' : 'Connect domain'}<ArrowRight size={14} aria-hidden="true" />
                    </button>
                  </div>
                </form>
              </>}
            </>}
      </main>
    </div>
  )
}

export default function ProjectPoolProjectsPage({ user, isCreatePage = false, isStep2 = false, operationFolderId = '', operationSection = '', onNavigate, onSessionExpired }) {
  const isProjectOperationsPage = Boolean(operationFolderId && operationSection)
  const isProjectWorkspace = isStep2 || isProjectOperationsPage
  const projectFolderId = operationFolderId || queryValue('folder')
  const [projectItems, setProjectItems] = useState([])
  const [projectPage, setProjectPage] = useState(1)
  const [projectTotal, setProjectTotal] = useState(0)
  const [projectSearch, setProjectSearch] = useState('')
  const [projectQuery, setProjectQuery] = useState('')
  const [projectListLoading, setProjectListLoading] = useState(true)
  const [projectListFailed, setProjectListFailed] = useState(false)
  const [projectListReload, setProjectListReload] = useState(0)
  const [projectToRemove, setProjectToRemove] = useState(null)
  const [removingProject, setRemovingProject] = useState(false)
  const [projectToDelete, setProjectToDelete] = useState(null)
  const [deletingProject, setDeletingProject] = useState(false)
  const [deletingProjectId, setDeletingProjectId] = useState('')
  const [servers, setServers] = useState([])
  const [repositories, setRepositories] = useState([])
  const [existingNames, setExistingNames] = useState([])
  const [serverId, setServerId] = useState('')
  const [repositoryId, setRepositoryId] = useState('')
  const [projectName, setProjectName] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [confirmBuildFolder, setConfirmBuildFolder] = useState(false)
  const [creatingBuildFolder, setCreatingBuildFolder] = useState(false)
  const [resumableBuildFolder, setResumableBuildFolder] = useState(null)
  const [repositoryAccessStatus, setRepositoryAccessStatus] = useState('idle')
  const [repositoryAccessError, setRepositoryAccessError] = useState('')
  const [repositoryAccessRetry, setRepositoryAccessRetry] = useState(0)
  const [buildStateLoaded, setBuildStateLoaded] = useState(false)
  const [buildStateLoading, setBuildStateLoading] = useState(false)
  const [buildStateError, setBuildStateError] = useState('')
  const [branchName, setBranchName] = useState('')
  const [branchPulled, setBranchPulled] = useState(false)
  const [branchPulling, setBranchPulling] = useState(false)
  const [branchPullError, setBranchPullError] = useState('')
  const [pulledCommit, setPulledCommit] = useState('')
  const [projectFolderPath, setProjectFolderPath] = useState('')
  const [pullOperationStatus, setPullOperationStatus] = useState('')
  const [pullLog, setPullLog] = useState('')
  const [pullLogOpen, setPullLogOpen] = useState(false)
  const [envTemplates, setEnvTemplates] = useState([])
  const [envSourceFile, setEnvSourceFile] = useState('')
  const [envContent, setEnvContent] = useState('')
  const [envSavedContent, setEnvSavedContent] = useState('')
  const [envRevision, setEnvRevision] = useState(null)
  const [envStateError, setEnvStateError] = useState('')
  const [envOperationError, setEnvOperationError] = useState('')
  const [envLoading, setEnvLoading] = useState(false)
  const [envSaving, setEnvSaving] = useState(false)
  const [envConfirmed, setEnvConfirmed] = useState(false)
  const [projectCommandSteps, setProjectCommandSteps] = useState([])
  const [commandsRunning, setCommandsRunning] = useState(false)
  const [commandsStatus, setCommandsStatus] = useState('')
  const [commandsOperation, setCommandsOperation] = useState('commands')
  const [deploymentMethod, setDeploymentMethod] = useState('compose')
  const [pendingDeployment, setPendingDeployment] = useState('')
  const [deploymentSubmitting, setDeploymentSubmitting] = useState(false)
  const [commandsOutput, setCommandsOutput] = useState('')
  const [commandsError, setCommandsError] = useState('')
  const [commandsLastRunAt, setCommandsLastRunAt] = useState(null)
  const [commandsDraftStatus, setCommandsDraftStatus] = useState('idle')
  const [commandsHistoryOpen, setCommandsHistoryOpen] = useState(false)
  const [commandsHistoryItems, setCommandsHistoryItems] = useState([])
  const [commandsHistoryTotal, setCommandsHistoryTotal] = useState(0)
  const [commandsHistoryPage, setCommandsHistoryPage] = useState(1)
  const [commandsHistoryLoading, setCommandsHistoryLoading] = useState(false)
  const [commandsHistoryError, setCommandsHistoryError] = useState('')
  const [commandsHistoryReload, setCommandsHistoryReload] = useState(0)
  const [commandPollRefresh, setCommandPollRefresh] = useState(0)
  const commandDraftDesiredRef = useRef('')
  const commandDraftSavedRef = useRef('')
  const commandDraftSaveQueueRef = useRef(Promise.resolve())
  const commandDraftPendingRef = useRef(0)
  const commandDraftSaveSequenceRef = useRef(0)
  const saveProjectCommandDraftRef = useRef(null)
  const commandRunInCurrentViewRef = useRef(false)
  const [detectedPorts, setDetectedPorts] = useState([])
  const [portsCheckedAt, setPortsCheckedAt] = useState(null)
  const [portScanWarning, setPortScanWarning] = useState('')
  const [portScanStatus, setPortScanStatus] = useState('idle')
  const portScanInFlightRef = useRef(false)
  const portScanHasResultsRef = useRef(false)
  const portScanPollingStoppedRef = useRef(false)
  const scanProjectPortsRef = useRef(null)
  const [fileBrowserPath, setFileBrowserPath] = useState('')
  const [fileBrowserEntries, setFileBrowserEntries] = useState([])
  const [fileBrowserLoading, setFileBrowserLoading] = useState(false)
  const [fileBrowserError, setFileBrowserError] = useState('')
  const [fileBrowserTruncated, setFileBrowserTruncated] = useState(false)
  const [fileBrowserRevision, setFileBrowserRevision] = useState(0)
  const [projectFilesOpen, setProjectFilesOpen] = useState(false)
  const fileBrowserSegments = fileBrowserPath.split('/').filter(Boolean)
  const [reload, setReload] = useState(0)
  const selectedServer = servers.find((server) => String(server.id) === String(serverId))
  const envDirty = envContent !== envSavedContent
  const projectBusy = commandsRunning || deploymentSubmitting
  const projectCommandStepsSerialized = serializeProjectCommandSteps(projectCommandSteps)
  const projectCommandStepsValid = projectCommandStepsAreValid(projectCommandSteps)
  const isEmptyInitialCommandPlaceholder = commandDraftSavedRef.current === '[]'
    && projectCommandSteps.length === 1
    && projectCommandSteps[0].name === 'Step 1'
    && !projectCommandSteps[0].command_text.trim()
    && Number(projectCommandSteps[0].timeout_seconds) === 1200
  const projectCommandDraftChanged = !isEmptyInitialCommandPlaceholder && projectCommandStepsSerialized !== commandDraftSavedRef.current

  async function removeDeletedProject() {
    if (!projectToRemove || removingProject) return
    setRemovingProject(true)
    try {
      await request(
        `/api/v1/project-pools/projects/build-folders/${encodeURIComponent(projectToRemove.public_id)}`,
        undefined,
        onSessionExpired,
        { method: 'DELETE' },
      )
      toast.success('Project removed from the list.')
      setProjectToRemove(null)
      setProjectTotal((total) => Math.max(0, total - 1))
      if (projectItems.length === 1 && projectPage > 1) {
        setProjectPage((page) => Math.max(1, page - 1))
      } else {
        setProjectListReload((value) => value + 1)
      }
    } catch (error) {
      toastAppError(error, 'Could not remove the project from the list.')
    } finally {
      setRemovingProject(false)
    }
  }

  async function deleteProjectFolder() {
    if (!projectToDelete || deletingProject) return
    const project = projectToDelete
    setDeletingProject(true)
    setDeletingProjectId(project.public_id)
    setProjectToDelete(null)
    try {
      const payload = await request(
        `/api/v1/project-pools/projects/build-folders/${encodeURIComponent(project.public_id)}/delete`,
        undefined,
        onSessionExpired,
        { method: 'POST' },
      )
      toast.success('Project files, Nginx routes, containers, and Compose-managed volumes were deleted.')
      setProjectItems((items) => items.map((item) => item.public_id === project.public_id
        ? { ...item, folder_deleted: true, status: payload.status || 'cleaned', cleaned_at: payload.cleaned_at || new Date().toISOString() }
        : item))
      setProjectListReload((value) => value + 1)
    } catch (error) {
      setProjectListReload((value) => value + 1)
      toastAppError(error, 'Could not delete all project resources.')
    } finally {
      setDeletingProject(false)
      setDeletingProjectId('')
    }
  }

  useEffect(() => {
    if (isCreatePage || isProjectWorkspace) return undefined
    const timer = window.setTimeout(() => {
      setProjectQuery(projectSearch.trim())
      setProjectPage(1)
    }, 250)
    return () => window.clearTimeout(timer)
  }, [isCreatePage, isProjectWorkspace, projectSearch])

  useEffect(() => {
    if (isCreatePage || isProjectWorkspace) return undefined
    const refreshWhenVisible = () => {
      if (document.visibilityState === 'visible') setProjectListReload((value) => value + 1)
    }
    const interval = window.setInterval(refreshWhenVisible, 60000)
    document.addEventListener('visibilitychange', refreshWhenVisible)
    return () => {
      window.clearInterval(interval)
      document.removeEventListener('visibilitychange', refreshWhenVisible)
    }
  }, [isCreatePage, isProjectWorkspace])

  useEffect(() => {
    if (isCreatePage || isProjectWorkspace) return undefined
    const controller = new AbortController()
    setProjectListLoading(true)
    setProjectListFailed(false)
    const params = new URLSearchParams({ page: String(projectPage), page_size: String(BUILD_FOLDERS_PAGE_SIZE) })
    if (projectQuery) params.set('search', projectQuery)
    request(`/api/v1/project-pools/projects/build-folders/page?${params.toString()}`, controller.signal, onSessionExpired)
      .then((payload) => {
        if (controller.signal.aborted) return
        setProjectItems(Array.isArray(payload.items) ? payload.items : [])
        setProjectTotal(Number(payload.total) || 0)
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setProjectListFailed(true)
          toastAppError(error, 'Could not load your projects.')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setProjectListLoading(false)
      })
    return () => controller.abort()
  }, [isCreatePage, isProjectWorkspace, onSessionExpired, projectListReload, projectPage, projectQuery])

  useEffect(() => {
    if (!isCreatePage || isStep2) return undefined
    const controller = new AbortController()
    setLoading(true)
    setLoadFailed(false)

    const hasFolderInUrl = Boolean(queryValue('folder'))
    Promise.all([
      request('/api/v1/project-pools/domains/servers', controller.signal, onSessionExpired),
      request('/api/v1/project-pools/repositories/options', controller.signal, onSessionExpired),
      loadProjectNames(controller.signal, onSessionExpired),
      hasFolderInUrl
        ? Promise.resolve(null)
        : request('/api/v1/project-pools/projects/build-folders/resumable', controller.signal, onSessionExpired)
          .catch((error) => { toastAppError(error, 'Could not check for an unfinished project setup.'); return null }),
    ]).then(([serverItems, repositoryItems, names, resumableFolder]) => {
      if (controller.signal.aborted) return
      const safeServers = Array.isArray(serverItems)
        ? serverItems.filter((server) => typeof server.build_path === 'string' && server.build_path.trim())
        : []
      const safeRepositories = Array.isArray(repositoryItems) ? repositoryItems : []
      const restoredServerId = queryValue('server')
      const restoredRepositoryId = queryValue('repository')
      const restoredName = queryValue('name')
      const safeNames = Array.isArray(names) ? names : []
      setServers(safeServers)
      setRepositories(safeRepositories)
      setExistingNames(safeNames)
      setResumableBuildFolder(resumableFolder && typeof resumableFolder === 'object' ? resumableFolder : null)
      setServerId(safeServers.some((item) => String(item.id) === restoredServerId) ? restoredServerId : '')
      setRepositoryId(safeRepositories.some((item) => String(item.id) === restoredRepositoryId) ? restoredRepositoryId : '')
      setProjectName(restoredName && !safeNames.some((name) => name.toLowerCase() === restoredName.toLowerCase())
        ? restoredName
        : uniqueProjectName(safeNames))
    }).catch((error) => {
      if (!controller.signal.aborted) {
        setLoadFailed(true)
        toastAppError(error, 'Could not load project setup options.')
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false)
    })

    return () => controller.abort()
  }, [isCreatePage, isStep2, onSessionExpired, reload])

  useEffect(() => {
    if (!isProjectWorkspace) return undefined
    const controller = new AbortController()
    const folderId = projectFolderId
    setProjectName(queryValue('name'))
    if (!folderId) {
      setRepositoryAccessStatus('failed')
      setRepositoryAccessError('The project folder is missing. Return to Projects and start again.')
      return () => controller.abort()
    }

    setBuildStateLoaded(false)
    setBuildStateLoading(true)
    setBuildStateError('')
    setDetectedPorts([])
    setPortsCheckedAt(null)
    setPortScanWarning('')
    setPortScanStatus('idle')
    portScanInFlightRef.current = false
    portScanHasResultsRef.current = false
    portScanPollingStoppedRef.current = false
    setRepositoryAccessStatus('checking')
    setRepositoryAccessError('')
    setBranchPullError('')
    async function restoreBuildStateThenCheckAccess() {
      let restoringState = true
      try {
        const stateResponse = await fetch(`/api/v1/project-pools/projects/build-folders/${encodeURIComponent(folderId)}/build-state`, {
          credentials: 'include',
          cache: 'no-store',
          signal: controller.signal,
        })
        const statePayload = await stateResponse.json().catch(() => ({}))
        if (stateResponse.status === 401) {
          onSessionExpired?.()
          throw new Error('Your Observer session expired. Sign in again to continue.')
        }
        if (!stateResponse.ok) {
          throw new Error(typeof statePayload.detail === 'string' ? statePayload.detail : 'Could not restore the project build state.')
        }
        if (controller.signal.aborted) return
        setBranchName(statePayload.branch_name || '')
        setProjectFolderPath(statePayload.folder_path || '')
        setBranchPulled(Boolean(statePayload.pulled_at))
        setPulledCommit(statePayload.commit_sha || '')
        setEnvTemplates(Array.isArray(statePayload.env_templates) ? statePayload.env_templates : [])
        setEnvSourceFile(statePayload.env_source_file || '.env')
        setEnvContent(statePayload.env_content || '')
        setEnvSavedContent(statePayload.env_content || '')
        setEnvRevision(statePayload.env_revision || null)
        setEnvConfirmed(Boolean(statePayload.env_confirmed_at))
        setEnvStateError(statePayload.env_state_error || '')
        setEnvOperationError('')
        setPullOperationStatus(statePayload.pull_status || (statePayload.pulled_at ? 'success' : ''))
        setPullLog(statePayload.pull_log || '')
        const restoredCommands = typeof statePayload.commands_text === 'string' ? statePayload.commands_text : ''
        const restoredSteps = Array.isArray(statePayload.command_steps) ? statePayload.command_steps : []
        const restoredCommandStatus = statePayload.commands_last_status || ''
        setProjectCommandSteps(normalizeProjectCommandSteps(restoredSteps, restoredCommands))
        commandDraftDesiredRef.current = serializeProjectCommandSteps(restoredSteps)
        commandDraftSavedRef.current = serializeProjectCommandSteps(restoredSteps)
        commandDraftPendingRef.current = 0
        setCommandsDraftStatus(restoredSteps.length || restoredCommands ? 'saved' : 'idle')
        setCommandsStatus(restoredCommandStatus)
        setCommandsOperation(statePayload.commands_last_operation || 'commands')
        setCommandsOutput(statePayload.commands_last_output || '')
        setCommandsError(restoredCommandStatus === 'failed'
          ? `A command exited with status ${statePayload.commands_last_exit_code ?? 'unknown'}.`
          : '')
        setCommandsLastRunAt(statePayload.commands_last_run_at || null)
        commandRunInCurrentViewRef.current = false
        setCommandsRunning(['queued', 'running'].includes(restoredCommandStatus))
        const restoredPorts = Array.isArray(statePayload.detected_ports) ? statePayload.detected_ports : []
        setDetectedPorts(restoredPorts)
        portScanHasResultsRef.current = restoredPorts.length > 0
        setPortsCheckedAt(statePayload.ports_checked_at || null)
        setPortScanWarning(statePayload.port_scan_warning || '')
        setPortScanStatus(statePayload.ports_checked_at ? 'complete' : 'idle')
        setBuildStateLoaded(true)
        restoringState = false

        if (statePayload.env_state_error) {
          toastAppError(new Error(statePayload.env_state_error), 'The pulled branch is saved, but environment files could not be restored.')
        }

        if (statePayload.pulled_at) {
          setRepositoryAccessStatus('success')
          return
        }

        const accessResponse = await fetch(`/api/v1/project-pools/projects/build-folders/${encodeURIComponent(folderId)}/check-repository-access`, {
          method: 'POST',
          credentials: 'include',
          cache: 'no-store',
          signal: controller.signal,
        })
        const accessPayload = await accessResponse.json().catch(() => ({}))
        if (accessResponse.status === 401) {
          onSessionExpired?.()
          throw new Error('Your Observer session expired. Sign in again to continue.')
        }
        if (!accessResponse.ok) {
          throw new Error(typeof accessPayload.detail === 'string' ? accessPayload.detail : 'The selected server could not access this repository.')
        }
        setRepositoryAccessStatus('success')
      } catch (error) {
        if (!controller.signal.aborted) {
          if (restoringState) {
            setBuildStateError(error.message || 'Could not restore the project build state.')
            setRepositoryAccessStatus('failed')
            toastAppError(error, 'Could not restore the project build state.')
          } else {
            setRepositoryAccessStatus('failed')
            setRepositoryAccessError(error.message || 'The selected server could not access this repository.')
            toastAppError(error, 'Could not verify repository access from the selected server.')
          }
        }
      } finally {
        if (!controller.signal.aborted) setBuildStateLoading(false)
      }
    }
    restoreBuildStateThenCheckAccess()

    return () => controller.abort()
  }, [isProjectWorkspace, onSessionExpired, projectFolderId, repositoryAccessRetry])

  useEffect(() => {
    if (!pullLogOpen) return undefined
    function handleLogDialogKeydown(event) {
      if (event.key === 'Escape') setPullLogOpen(false)
    }
    window.addEventListener('keydown', handleLogDialogKeydown)
    return () => window.removeEventListener('keydown', handleLogDialogKeydown)
  }, [pullLogOpen])

  useEffect(() => {
    if (!commandsHistoryOpen) return undefined
    function handleCommandHistoryKeydown(event) {
      if (event.key === 'Escape') setCommandsHistoryOpen(false)
    }
    window.addEventListener('keydown', handleCommandHistoryKeydown)
    return () => window.removeEventListener('keydown', handleCommandHistoryKeydown)
  }, [commandsHistoryOpen])

  useEffect(() => {
    if (!commandsHistoryOpen || !isProjectWorkspace) return undefined
    const folderId = projectFolderId
    if (!folderId) return undefined
    const controller = new AbortController()
    setCommandsHistoryLoading(true)
    setCommandsHistoryError('')
    request(
      `/api/v1/project-pools/projects/build-folders/${encodeURIComponent(folderId)}/commands/history?page=${commandsHistoryPage}&page_size=${COMMAND_RUNS_PAGE_SIZE}`,
      controller.signal,
      onSessionExpired,
    ).then((payload) => {
      setCommandsHistoryItems(Array.isArray(payload.items) ? payload.items : [])
      setCommandsHistoryTotal(Number(payload.total) || 0)
    }).catch((error) => {
      if (!controller.signal.aborted) {
        setCommandsHistoryItems([])
        setCommandsHistoryError(error.message || 'Could not load command history.')
        toastAppError(error, 'Could not load command history.')
      }
    }).finally(() => {
      if (!controller.signal.aborted) setCommandsHistoryLoading(false)
    })
    return () => controller.abort()
  }, [commandsHistoryOpen, commandsHistoryPage, commandsHistoryReload, isProjectWorkspace, onSessionExpired, projectFolderId])

  useEffect(() => {
    if (!isStep2 || !branchPulled || !projectFilesOpen) return undefined
    const controller = new AbortController()
    const folderId = projectFolderId
    if (!folderId) return () => controller.abort()
    setFileBrowserLoading(true)
    setFileBrowserError('')
    const query = new URLSearchParams()
    if (fileBrowserPath) query.set('path', fileBrowserPath)
    fetch(`/api/v1/project-pools/projects/build-folders/${encodeURIComponent(folderId)}/files?${query.toString()}`, {
      credentials: 'include',
      cache: 'no-store',
      signal: controller.signal,
    }).then(async (response) => {
      const payload = await response.json().catch(() => ({}))
      if (response.status === 401) {
        onSessionExpired?.()
        throw new Error('Your Observer session expired. Sign in again to continue.')
      }
      if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : 'Could not read this project directory.')
      if (controller.signal.aborted) return
      setFileBrowserPath(payload.path || '')
      setFileBrowserEntries(Array.isArray(payload.entries) ? payload.entries : [])
      setFileBrowserTruncated(Boolean(payload.truncated))
    }).catch((error) => {
      if (!controller.signal.aborted) {
        setFileBrowserEntries([])
        setFileBrowserTruncated(false)
        setFileBrowserError(error.message || 'Could not read this project directory.')
        toastAppError(error, 'Could not read project files from the selected server.')
      }
    }).finally(() => {
      if (!controller.signal.aborted) setFileBrowserLoading(false)
    })
    return () => controller.abort()
  }, [isStep2, branchPulled, projectFilesOpen, fileBrowserPath, fileBrowserRevision, onSessionExpired, projectFolderId])

  function continueToNextStep(event) {
    event.preventDefault()
    if (!serverId || !repositoryId || !projectName) return
    setConfirmBuildFolder(true)
  }

  async function confirmAndContinue() {
    if (!selectedServer || creatingBuildFolder) return
    setCreatingBuildFolder(true)
    try {
      const response = await fetch('/api/v1/project-pools/projects/build-folders', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ server_id: Number(serverId), repository_id: Number(repositoryId), project_name: projectName }),
      })
      const payload = await response.json().catch(() => ({}))
      if (response.status === 401) {
        onSessionExpired?.()
        throw new Error('Your Observer session expired. Sign in again to continue.')
      }
      if (!response.ok) {
        throw new Error(typeof payload.detail === 'string' ? payload.detail : 'Could not create the project build folder.')
      }
      toast.success(`Build folder created on ${selectedServer.name}.`)
      const params = new URLSearchParams({ server: serverId, repository: repositoryId, name: projectName, folder: payload.public_id })
      setConfirmBuildFolder(false)
      onNavigate(`/project-pools/projects/new/step-2?${params}`)
    } catch (error) {
      toastAppError(error, 'Could not create the project build folder.')
    } finally {
      setCreatingBuildFolder(false)
    }
  }

  function continuePreviousSetup() {
    if (!resumableBuildFolder) return
    const params = new URLSearchParams({
      server: String(resumableBuildFolder.server_id),
      repository: String(resumableBuildFolder.repository_id),
      name: resumableBuildFolder.project_name,
      folder: resumableBuildFolder.public_id,
    })
    setResumableBuildFolder(null)
    onNavigate(`/project-pools/projects/new/step-2?${params}`)
  }

  async function dismissPreviousSetup() {
    const folder = resumableBuildFolder
    setResumableBuildFolder(null)
    if (!folder) return
    try {
      const response = await fetch(`/api/v1/project-pools/projects/build-folders/${encodeURIComponent(folder.public_id)}/dismiss`, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
      })
      if (response.status === 401) {
        onSessionExpired?.()
        throw new Error('Your Observer session expired. Sign in again to continue.')
      }
      if (!response.ok && response.status !== 404 && response.status !== 409) {
        const payload = await response.json().catch(() => ({}))
        throw new Error(typeof payload.detail === 'string' ? payload.detail : 'Could not dismiss the previous project setup.')
      }
    } catch (error) {
      toastAppError(error, 'Could not dismiss the previous project setup.')
    }
  }

  async function pullSelectedBranch(event) {
    event.preventDefault()
    const folderId = projectFolderId
    const branch = branchName.trim()
    if (!folderId || !branch || branchPulling || !buildStateLoaded) return
    setBranchPulling(true)
    setBranchPullError('')
    setPullOperationStatus('running')
    setPullLog(`Pull started for branch ${branch}.\nWaiting for Git on the selected server.`)
    try {
      const response = await fetch(`/api/v1/project-pools/projects/build-folders/${encodeURIComponent(folderId)}/pull`, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ branch }),
      })
      const payload = await response.json().catch(() => ({}))
      if (response.status === 401) {
        onSessionExpired?.()
        throw new Error('Your Observer session expired. Sign in again to continue.')
      }
      if (!response.ok) {
        setPullOperationStatus(payload.pull_status || 'failed')
        setPullLog(payload.pull_log || payload.detail || 'The pull operation failed without returning a Git log.')
        throw new Error(typeof payload.detail === 'string' ? payload.detail : 'Could not pull this branch.')
      }
      setBranchName(payload.branch || branch)
      setBranchPulled(true)
      setPulledCommit(payload.commit_sha || '')
      setFileBrowserPath('')
      setFileBrowserRevision((current) => current + 1)
      setPullOperationStatus(payload.pull_status || 'success')
      setPullLog(payload.pull_log || `Pull completed for branch ${payload.branch || branch}.`)
      setEnvTemplates(Array.isArray(payload.env_templates) ? payload.env_templates : [])
      if (!branchPulled) {
        setEnvSourceFile('.env')
        setEnvContent('')
        setEnvSavedContent('')
        setEnvRevision(payload.env_revision || null)
      }
      setEnvStateError(payload.env_state_error || '')
      setEnvOperationError('')
      if (!branchPulled) setEnvConfirmed(false)
      await reloadEnvironmentFile()
      toast.success(`Branch ${payload.branch || branch} pulled into the project folder.`)
    } catch (error) {
      setPullOperationStatus((current) => current === 'running' ? 'failed' : current)
      setBranchPullError(error.message || 'Could not pull this branch.')
      toastAppError(error, 'Could not pull this branch.')
    } finally {
      setBranchPulling(false)
    }
  }

  async function selectEnvTemplate(filename) {
    const folderId = projectFolderId
    if (!folderId || !filename || envLoading || envSaving || branchPulling) return
    setEnvLoading(true)
    setEnvOperationError('')
    try {
      const response = await fetch(`/api/v1/project-pools/projects/build-folders/${encodeURIComponent(folderId)}/env-template`, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ filename }),
      })
      const payload = await response.json().catch(() => ({}))
      if (response.status === 401) {
        onSessionExpired?.()
        throw new Error('Your Observer session expired. Sign in again to continue.')
      }
      if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : 'Could not copy the environment template.')
      setEnvSourceFile(payload.filename || filename)
      setEnvContent(typeof payload.content === 'string' ? payload.content : '')
      setEnvSavedContent(typeof payload.content === 'string' ? payload.content : '')
      setEnvRevision(payload.env_revision || null)
      setEnvStateError('')
      setEnvConfirmed(false)
      toast.success('Environment template copied to .env.')
      setFileBrowserRevision((current) => current + 1)
    } catch (error) {
      setEnvOperationError(error.message || 'Could not copy the environment template.')
      toastAppError(error, 'Could not copy the environment template.')
    } finally {
      setEnvLoading(false)
    }
  }

  async function confirmEnvironmentFile() {
    const folderId = projectFolderId
    if (!folderId || !envSourceFile || envSaving || envLoading || branchPulling) return
    setEnvSaving(true)
    setEnvOperationError('')
    try {
      const response = await fetch(`/api/v1/project-pools/projects/build-folders/${encodeURIComponent(folderId)}/env`, {
        method: 'PUT',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ source_file: envSourceFile, content: envContent, expected_revision: envRevision }),
      })
      const payload = await response.json().catch(() => ({}))
      if (response.status === 401) {
        onSessionExpired?.()
        throw new Error('Your Observer session expired. Sign in again to continue.')
      }
      if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : 'Could not save the .env file.')
      setEnvConfirmed(Boolean(payload.env_confirmed_at))
      setEnvSavedContent(envContent)
      setEnvRevision(payload.env_revision || null)
      setFileBrowserRevision((current) => current + 1)
      toast.success('.env saved and confirmed on the selected server.')
    } catch (error) {
      setEnvOperationError(error.message || 'Could not save the .env file.')
      toastAppError(error, 'Could not save the .env file.')
    } finally {
      setEnvSaving(false)
    }
  }

  async function reloadEnvironmentFile() {
    if (envDirty || projectBusy || envSaving) return
    setEnvLoading(true)
    setEnvOperationError('')
    try {
      const state = await request(`/api/v1/project-pools/projects/build-folders/${encodeURIComponent(projectFolderId)}/build-state`, undefined, onSessionExpired)
      if (state.env_state_error) throw new Error(state.env_state_error)
      setEnvContent(state.env_content || '')
      setEnvSavedContent(state.env_content || '')
      setEnvRevision(state.env_revision || null)
      setEnvConfirmed(Boolean(state.env_confirmed_at))
      setEnvSourceFile(state.env_source_file || '.env')
      setEnvStateError('')
    } catch (error) {
      setEnvOperationError(error.message || 'Could not reload .env.')
      toastAppError(error, 'Could not reload .env.')
    } finally {
      setEnvLoading(false)
    }
  }

  async function saveProjectCommandDraft(steps = projectCommandSteps) {
    const folderId = projectFolderId
    if (!folderId || !buildStateLoaded || !branchPulled) return false
    if (steps.length && !projectCommandStepsAreValid(steps)) return false
    const serializedSteps = serializeProjectCommandSteps(steps)
    commandDraftDesiredRef.current = serializedSteps
    if (commandDraftSavedRef.current === serializedSteps && commandDraftPendingRef.current === 0) {
      setCommandsDraftStatus(steps.length ? 'saved' : 'idle')
      return true
    }

    const sequence = ++commandDraftSaveSequenceRef.current
    commandDraftPendingRef.current += 1
    setCommandsDraftStatus('saving')
    const queuedSave = commandDraftSaveQueueRef.current.catch(() => undefined).then(async () => {
      const latestSteps = JSON.parse(commandDraftDesiredRef.current)
      if (commandDraftSavedRef.current === commandDraftDesiredRef.current) return
      const payload = await request(
        `/api/v1/project-pools/projects/build-folders/${encodeURIComponent(folderId)}/commands/steps`,
        undefined,
        onSessionExpired,
        { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ steps: latestSteps }) },
      )
      const savedSteps = Array.isArray(payload.command_steps) ? payload.command_steps : latestSteps
      commandDraftSavedRef.current = serializeProjectCommandSteps(savedSteps)
      if (commandDraftDesiredRef.current === serializeProjectCommandSteps(latestSteps)) {
        setProjectCommandSteps(savedSteps.map((step, index) => createProjectCommandStep(step, index)))
      }
    }).finally(() => {
      commandDraftPendingRef.current = Math.max(0, commandDraftPendingRef.current - 1)
    })
    commandDraftSaveQueueRef.current = queuedSave

    try {
      await queuedSave
      if (sequence === commandDraftSaveSequenceRef.current) {
        setCommandsDraftStatus(steps.length ? 'saved' : 'idle')
      }
      return true
    } catch (error) {
      if (sequence === commandDraftSaveSequenceRef.current) {
        setCommandsDraftStatus('idle')
        toastAppError(error, 'Could not save project commands.')
      }
      return false
    }
  }

  async function scanProjectPorts(folderId = projectFolderId) {
    if (!folderId || portScanInFlightRef.current) return
    portScanInFlightRef.current = true
    portScanPollingStoppedRef.current = false
    setPortScanStatus('scanning')
    try {
      const payload = await request(
        `/api/v1/project-pools/projects/build-folders/${encodeURIComponent(folderId)}/ports/scan`,
        undefined,
        onSessionExpired,
        { method: 'POST' },
      )
      const ports = Array.isArray(payload.detected_ports) ? payload.detected_ports : []
      setDetectedPorts(ports)
      portScanHasResultsRef.current = ports.length > 0
      setPortsCheckedAt(payload.ports_checked_at || null)
      setPortScanWarning(payload.port_scan_warning || '')
      setPortScanStatus('complete')
    } catch (error) {
      portScanPollingStoppedRef.current = true
      setPortScanStatus('failed')
      toastAppError(error, 'Could not inspect project ports.')
    } finally {
      portScanInFlightRef.current = false
    }
  }

  async function runProjectCommands(event) {
    event.preventDefault()
    const folderId = projectFolderId
    const steps = projectCommandSteps.map((step) => ({ ...step, timeout_seconds: Number(step.timeout_seconds) }))
    if (!folderId || !projectCommandStepsAreValid(steps) || commandsRunning || branchPulling || !branchPulled) return
    commandRunInCurrentViewRef.current = true
    setCommandsRunning(true)
    setCommandsStatus('queued')
    setCommandsOperation('steps')
    setCommandsError('')
    setCommandsOutput('Queuing the command sequence…')
    setCommandsLastRunAt(new Date().toISOString())
    setDetectedPorts([])
    setPortsCheckedAt(null)
    setPortScanWarning('')
    setPortScanStatus('idle')
    portScanHasResultsRef.current = false
    portScanPollingStoppedRef.current = false
    try {
      if (!await saveProjectCommandDraft(steps)) throw new Error('Save all command steps before running the sequence.')
      const response = await fetch(`/api/v1/project-pools/projects/build-folders/${encodeURIComponent(folderId)}/commands/steps/run`, {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ steps }),
      })
      const payload = await response.json().catch(() => ({}))
      if (response.status === 401) {
        onSessionExpired?.()
        throw new Error('Your Observer session expired. Sign in again to continue.')
      }
      if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : 'Could not queue these project commands.')
      setCommandsStatus(payload.last_status || 'queued')
      setCommandsOperation(payload.last_operation || 'steps')
      setCommandsOutput(payload.last_output || 'Command sequence is queued.')
      setCommandsLastRunAt(payload.last_run_at || new Date().toISOString())
      commandRunInCurrentViewRef.current = false
      setCommandPollRefresh((current) => current + 1)
      setCommandsHistoryPage(1)
      setCommandsHistoryReload((current) => current + 1)
    } catch (error) {
      commandRunInCurrentViewRef.current = false
      setCommandsRunning(false)
      setCommandsStatus('failed')
      setCommandsOutput(error.message || 'Could not queue these project commands.')
      setCommandsError(error.message || 'Could not run these project commands.')
      toastAppError(error, 'Could not queue project commands.')
    }
  }

  saveProjectCommandDraftRef.current = saveProjectCommandDraft
  scanProjectPortsRef.current = scanProjectPorts
  useEffect(() => {
    if (!isProjectOperationsPage || operationSection !== 'commands' || !buildStateLoaded || !branchPulled || commandsRunning || deploymentSubmitting) return undefined
    if (!projectCommandStepsAreValid(projectCommandSteps)) return undefined
    if (projectCommandStepsSerialized === commandDraftSavedRef.current && commandDraftPendingRef.current === 0) return undefined
    const timer = window.setTimeout(() => {
      void saveProjectCommandDraftRef.current?.(projectCommandSteps)
    }, 500)
    return () => window.clearTimeout(timer)
  }, [branchPulled, buildStateLoaded, commandsRunning, deploymentSubmitting, isProjectOperationsPage, operationSection, projectCommandSteps, projectCommandStepsSerialized])

  useEffect(() => {
    if (!isProjectWorkspace || !commandsRunning || commandRunInCurrentViewRef.current) return undefined
    const folderId = projectFolderId
    if (!folderId) return undefined
    const controller = new AbortController()
    let active = true
    let refreshing = false
    let pollErrorShown = false
    async function refreshPersistedCommandRun() {
      if (refreshing) return
      refreshing = true
      try {
        const state = await request(
          `/api/v1/project-pools/projects/build-folders/${encodeURIComponent(folderId)}/commands`,
          controller.signal,
          onSessionExpired,
        )
        if (!active) return
        pollErrorShown = false
        const savedCommands = typeof state.commands_text === 'string' ? state.commands_text : ''
        const savedSteps = Array.isArray(state.command_steps) ? state.command_steps : []
        commandDraftDesiredRef.current = serializeProjectCommandSteps(savedSteps)
        commandDraftSavedRef.current = serializeProjectCommandSteps(savedSteps)
        setProjectCommandSteps(normalizeProjectCommandSteps(savedSteps, savedCommands))
        setCommandsDraftStatus(savedSteps.length || savedCommands ? 'saved' : 'idle')
        setCommandsStatus(state.last_status || '')
        setCommandsOperation(state.last_operation || 'commands')
        setCommandsOutput(state.last_output || '')
        setCommandsError(state.last_status === 'failed'
          ? `A command exited with status ${state.last_exit_code ?? 'unknown'}.`
          : '')
        setCommandsLastRunAt(state.last_run_at || null)
        if (!['queued', 'running'].includes(state.last_status)) {
          commandRunInCurrentViewRef.current = false
          setCommandsRunning(false)
          setCommandsHistoryPage(1)
          setCommandsHistoryReload((current) => current + 1)
          setFileBrowserRevision((current) => current + 1)
          if (['update', 'redeploy'].includes(state.last_operation)) setRepositoryAccessRetry((current) => current + 1)
          else if (state.last_status) void scanProjectPortsRef.current?.(folderId)
        }
      } catch (error) {
        if (active && !controller.signal.aborted && !pollErrorShown) {
          pollErrorShown = true
          toastAppError(error, 'Could not refresh the latest command result.')
        }
      } finally {
        refreshing = false
      }
    }
    void refreshPersistedCommandRun()
    const timer = window.setInterval(() => void refreshPersistedCommandRun(), 3000)
    return () => {
      active = false
      controller.abort()
      window.clearInterval(timer)
    }
  }, [commandPollRefresh, commandsRunning, isProjectWorkspace, onSessionExpired, projectFolderId])

  useEffect(() => {
    if (!isProjectWorkspace || !commandsRunning || commandsOperation !== 'steps' && commandsOperation !== 'commands' || portScanHasResultsRef.current) return undefined
    const folderId = projectFolderId
    if (!folderId) return undefined
    void scanProjectPortsRef.current?.(folderId)
    const timer = window.setInterval(() => {
      if (!portScanHasResultsRef.current && !portScanPollingStoppedRef.current) {
        void scanProjectPortsRef.current?.(folderId)
      }
    }, 10000)
    return () => window.clearInterval(timer)
  }, [commandsRunning, commandsOperation, isProjectWorkspace, projectFolderId])

  async function deployProject(action) {
    setPendingDeployment('')
    if (projectBusy || envDirty || envSaving || envLoading || branchPulling) return
    if (deploymentMethod === 'commands' && !projectCommandStepsValid) return
    setDeploymentSubmitting(true)
    try {
      if (deploymentMethod === 'commands' && !await saveProjectCommandDraft(projectCommandSteps)) return
      const state = await request(`/api/v1/project-pools/projects/build-folders/${encodeURIComponent(projectFolderId)}/deploy`, undefined, onSessionExpired, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, method: deploymentMethod, env_revision: envRevision }),
      })
      commandRunInCurrentViewRef.current = false
      setCommandsOperation(state.last_operation)
      setCommandsStatus(state.last_status)
      setCommandsOutput(state.last_output || '')
      setCommandsLastRunAt(state.last_run_at)
      setCommandsError('')
      setCommandsRunning(true)
      toast.success(`${projectOperationTitle(action)} queued.`)
    } catch (error) {
      toastAppError(error, 'Could not queue the deployment.')
    } finally {
      setDeploymentSubmitting(false)
    }
  }

  async function navigateToProjectOperation(section) {
    if (envDirty || envSaving) {
      toast.error('Save or discard environment changes before leaving this page.')
      return
    }
    if (operationSection === 'commands' && projectCommandDraftChanged) {
      if (!projectCommandStepsValid) {
        toast.error('Complete every command step before leaving this page.')
        return
      }
      if (!await saveProjectCommandDraft()) return
    }
    const params = new URLSearchParams({ folder: projectFolderId })
    if (projectName) params.set('name', projectName)
    onNavigate(`/project-pools/projects/${encodeURIComponent(projectFolderId)}/manage/${section}?${params.toString()}`)
  }

  if (isProjectWorkspace) {
    return (
      <div className={`server-page-frame command-center project-pool-project-create-page project-pool-build-page${isProjectOperationsPage ? ' is-project-operations-page' : ''}`}>
        <header className="page-heading project-pool-project-step2-header">
          <div><h1>{isProjectOperationsPage ? 'Manage project' : 'Project setup'}</h1><p>{projectName || 'Configure the source and environment for your project.'}</p></div>
          <button className="secondary-button compact project-pool-project-create-back-button" type="button" onClick={() => onNavigate('/project-pools/projects')}>
            <ArrowLeft size={14} aria-hidden="true" />Back
          </button>
        </header>
        {isProjectOperationsPage ? <nav className="project-pool-operations-nav" aria-label="Project management pages">
          {[
            { id: 'environment', label: 'Environment' },
            { id: 'commands', label: 'Commands' },
            { id: 'deployment', label: 'Redeploy' },
          ].map((item) => <button className={operationSection === item.id ? 'is-active' : ''} type="button" key={item.id} aria-current={operationSection === item.id ? 'page' : undefined} onClick={() => void navigateToProjectOperation(item.id)}>{item.label}</button>)}
        </nav> : <div className="project-pool-project-steps-shell">
          <ProjectSetupSteps currentStep={2} />
        </div>}
        <main className={`project-pool-build-workspace${isProjectOperationsPage ? ' is-project-operations-workspace' : ''}`}>
        <section className="project-pool-build-setup" aria-label="Build workflow">
          {buildStateLoading && <SetupLoading label={isProjectOperationsPage ? 'Loading project settings…' : 'Loading build setup and saved .env…'} skeletonCount={isProjectOperationsPage ? 1 : 2} />}
          {isProjectOperationsPage && buildStateError && !buildStateLoading && <div className="project-setup-load-error" role="alert"><CircleAlert size={18} aria-hidden="true" /><div><strong>Project settings could not be loaded.</strong><p>{buildStateError}</p></div><button className="secondary-button compact" type="button" onClick={() => setRepositoryAccessRetry((current) => current + 1)}>Try again</button></div>}
          {buildStateLoaded && !buildStateLoading && <>
            <div className="project-setup-build-grid">
            {!isProjectOperationsPage && <section className="project-setup-stage project-setup-source">
            <SetupStageHeading number={1} title="Source" state={branchPulling ? 'running' : pullOperationStatus === 'failed' ? 'failed' : branchPulled ? 'success' : repositoryAccessStatus === 'success' ? 'ready' : 'waiting'} />
            {(repositoryAccessStatus === 'checking' || repositoryAccessStatus === 'failed') && <div className={`project-pool-repository-access-inline is-${repositoryAccessStatus}`} aria-live="polite">
              <SetupProgress state={repositoryAccessStatus} label="Repository access" detail={repositoryAccessStatus === 'checking' ? 'Verifying access from this server…' : buildStateError || repositoryAccessError} />
              {repositoryAccessStatus === 'failed' && <button className="secondary-button compact" type="button" onClick={() => setRepositoryAccessRetry((current) => current + 1)}><RefreshCw size={14} aria-hidden="true" />Try again</button>}
            </div>}
            <form className="project-pool-branch-form" onSubmit={pullSelectedBranch}>
              <label htmlFor="project-pool-branch-name">Branch to pull</label>
              <div className="project-pool-branch-input-row">
                <input
                  id="project-pool-branch-name"
                  value={branchName}
                  onChange={(event) => setBranchName(event.target.value)}
                  placeholder="For example, main"
                  maxLength={255}
                  disabled={branchPulling || projectBusy || envDirty || repositoryAccessStatus !== 'success'}
                />
                {!pullOperationStatus && <button className="primary-button compact" type="submit" disabled={!branchName.trim() || branchPulling || envLoading || envSaving || repositoryAccessStatus !== 'success'}>
                  Pull
                </button>}
              </div>
              {pullOperationStatus && <div className={`project-pool-pull-status is-${pullOperationStatus}`} aria-live="polite">
                {pullOperationStatus !== 'running' && <div className="project-pool-pull-status-heading">
                  <small>
                    {pullOperationStatus === 'failed'
                        ? 'Last Git pull failed.'
                        : pulledCommit
                          ? `Pulled ${branchName} · ${pulledCommit.slice(0, 12)}`
                          : `Pulled branch ${branchName}.`}
                  </small>
                  <div className="project-pool-pull-status-actions">
                    {pullOperationStatus === 'success' && <button className="primary-button compact project-pool-pull-again" type="submit" disabled={!branchName.trim() || branchPulling || envLoading || envSaving || projectBusy || envDirty}>
                      <RefreshCw size={13} aria-hidden="true" />Pull again
                    </button>}
                    {pullOperationStatus === 'failed' && <button className="secondary-button compact project-pool-pull-again" type="submit" disabled={!branchName.trim() || branchPulling || envLoading || envSaving || projectBusy || envDirty}>
                      <RefreshCw size={13} aria-hidden="true" />Try again
                    </button>}
                    {pullLog && <button className="project-pool-pull-log-trigger" type="button" onClick={() => setPullLogOpen(true)} aria-label="View Git pull log" title="View Git pull log">
                      <Info size={15} aria-hidden="true" />
                    </button>}
                  </div>
                </div>}
                <SetupProgress state={pullOperationStatus} label={pullOperationStatus === 'running' ? `Pulling ${branchName}` : pullOperationStatus === 'success' ? 'Source ready' : 'Git pull failed'} />
              </div>}
              {branchPullError && <p className="project-pool-build-state-error">{branchPullError}</p>}
            </form>
            {branchPulled && <section className="project-pool-files-setup" aria-live="polite">
              <header className="project-pool-files-heading">
                <div>
                  <h3>Project files</h3>
                  <small>{`${projectFolderPath || `/${projectName || 'project'}`}${fileBrowserPath ? `/${fileBrowserPath}` : ''}`}</small>
                </div>
                <div className="project-pool-files-actions">
                  {projectFilesOpen && <button className="secondary-button compact" type="button" onClick={() => setFileBrowserRevision((current) => current + 1)} disabled={fileBrowserLoading || branchPulling} aria-label="Refresh project files" title="Refresh project files"><RefreshCw size={13} aria-hidden="true" />Refresh</button>}
                  <button className="secondary-button compact project-pool-files-toggle" type="button" aria-expanded={projectFilesOpen} aria-controls="project-pool-files-browser" onClick={() => setProjectFilesOpen((open) => !open)}>{projectFilesOpen ? 'Hide files' : 'Browse files'}</button>
                </div>
              </header>
              {projectFilesOpen && <div className="project-pool-files-browser" id="project-pool-files-browser">
              <div className="project-pool-files-navigation">
                <button className="project-pool-files-up" type="button" onClick={() => setFileBrowserPath(fileBrowserSegments.slice(0, -1).join('/'))} disabled={!fileBrowserPath || fileBrowserLoading || branchPulling} aria-label="Go to parent directory" title="Go to parent directory">
                  <ArrowUp size={14} aria-hidden="true" />
                </button>
                <nav aria-label="Project directory path">
                  <button type="button" onClick={() => setFileBrowserPath('')} disabled={fileBrowserLoading || branchPulling}>Project root</button>
                  {fileBrowserSegments.map((segment, index) => {
                    const targetPath = fileBrowserSegments.slice(0, index + 1).join('/')
                    return <span className="project-pool-files-crumb" key={`${index}-${segment}`}>
                      <ChevronRight size={12} aria-hidden="true" />
                      <button type="button" onClick={() => setFileBrowserPath(targetPath)} disabled={fileBrowserLoading || branchPulling}>{segment}</button>
                    </span>
                  })}
                </nav>
              </div>
              {fileBrowserError && <p className="project-pool-files-error">{fileBrowserError}</p>}
              <div className="project-pool-files-table-wrap">
                <table className="project-pool-files-table">
                  <thead><tr><th>Name</th><th>Type</th><th>Size</th><th>Modified</th></tr></thead>
                  <tbody>
                    {fileBrowserLoading ? <tr><td className="project-pool-files-empty" colSpan={4}><LoadingState>Loading project files</LoadingState></td></tr>
                      : fileBrowserEntries.length === 0 ? <tr><td className="project-pool-files-empty" colSpan={4}>{fileBrowserError ? 'Directory could not be loaded.' : 'This directory is empty.'}</td></tr>
                        : fileBrowserEntries.map((entry) => <tr key={`${entry.type}-${entry.name}`}>
                          <td className="project-pool-files-name">
                            {entry.type === 'directory' ? <Folder size={14} aria-hidden="true" /> : <File size={14} aria-hidden="true" />}
                            {entry.type === 'directory'
                              ? <button type="button" onClick={() => setFileBrowserPath(fileBrowserPath ? `${fileBrowserPath}/${entry.name}` : entry.name)} disabled={fileBrowserLoading || branchPulling || entry.name.includes('\\')}>{entry.name}</button>
                              : <span title={entry.type === 'link' ? 'Symbolic link (not followed)' : entry.name}>{entry.name}{entry.type === 'link' ? ' ↗' : ''}</span>}
                          </td>
                          <td>{entry.type}</td>
                          <td>{entry.type === 'file' ? formatFileSize(entry.size) : '—'}</td>
                          <td>{formatFileDate(entry.modified_at)}</td>
                        </tr>)}
                  </tbody>
                </table>
              </div>
              {fileBrowserTruncated && <p className="project-pool-files-note">Showing the first 500 entries in this directory.</p>}
              </div>}
            </section>}
            {!branchPulled && <SetupPending>Pull a branch to browse the project files.</SetupPending>}
            </section>}
            {(!isProjectOperationsPage || operationSection === 'environment') && <section className={`project-setup-stage project-pool-env-setup${isProjectOperationsPage ? ' project-pool-operation-panel' : ''}`} aria-live="polite">
              {!isProjectOperationsPage && <SetupStageHeading number={2} title="Environment" state={envSaving || envLoading ? 'running' : envStateError || envOperationError ? 'failed' : envConfirmed && !envDirty ? 'success' : branchPulled ? 'ready' : 'waiting'} />}
              {!branchPulled ? <SetupPending>Pull the source to load environment templates.</SetupPending> : <>
              {envTemplates.length > 0 ? (
                <label className="project-pool-env-template-select">
                  <span>Template from repository root</span>
                  <CustomSelect
                    value={envSourceFile}
                    onChange={selectEnvTemplate}
                    options={envTemplates.map((filename) => ({ value: filename, label: filename }))}
                    placeholder={envLoading ? 'Copying template…' : envConfirmed ? 'Saved .env in use' : 'Choose an environment template'}
                    ariaLabel="Choose environment template"
                    disabled={envLoading || envSaving || branchPulling || projectBusy || envDirty || envConfirmed}
                  />
                </label>
              ) : <p className={`project-pool-build-state-message${envStateError ? ' project-pool-build-state-error' : ''}`}>
                {envStateError || 'Edit or create the project’s .env file below.'}
              </p>}
              {(envLoading || envSaving) && <SetupProgress label={envSaving ? 'Saving environment file' : 'Loading environment template'} />}
              {envOperationError && <p className="project-pool-build-state-error" role="alert">{envOperationError}</p>}
              {envStateError && <button className="secondary-button compact" type="button" onClick={reloadEnvironmentFile} disabled={envLoading || projectBusy}>Reload .env</button>}
              {!envStateError && <div className="project-pool-env-editor">
                <label htmlFor="project-pool-env-content">
                  <span>{envLoading ? 'Loading .env…' : 'Values in .env'}</span>
                  <textarea
                    id="project-pool-env-content"
                    value={envContent}
                    onChange={(event) => setEnvContent(event.target.value)}
                    rows={12}
                    spellCheck="false"
                    autoCapitalize="off"
                    autoCorrect="off"
                    disabled={envLoading || envSaving || projectBusy || branchPulling}
                  />
                </label>
                <div>
                  {envDirty ? <small className="project-setup-unsaved" role="status">Unsaved changes. Save .env before deploying.</small> : envConfirmed
                    ? <small className="project-pool-env-confirmed" role="status"><CheckCircle2 size={15} aria-hidden="true" />Saved on server. Redeploy to apply changes.</small>
                    : <small>Save the environment file before deploying.</small>}
                  {envDirty && <button className="secondary-button compact" type="button" onClick={() => { setEnvContent(envSavedContent); setEnvOperationError('') }} disabled={envSaving || projectBusy}>Discard changes</button>}
                  <button className="secondary-button compact" type="button" onClick={reloadEnvironmentFile} disabled={envDirty || envSaving || envLoading || projectBusy || branchPulling}>Reload</button>
                  <button className="primary-button compact" type="button" onClick={confirmEnvironmentFile} disabled={envLoading || envSaving || (envConfirmed && !envDirty) || branchPulling || projectBusy}>
                    {envSaving ? 'Saving…' : envConfirmed && !envDirty ? 'Saved' : 'Save .env'}
                  </button>
                </div>
              </div>}
              </>}
            </section>}
            {isProjectOperationsPage && operationSection === 'commands' && <section className="project-setup-stage project-pool-command-setup project-pool-operation-panel">
              <div className="project-pool-operation-panel-heading"><h2>Project commands</h2><p>Configure and run this project’s ordered command sequence.</p></div>
              {!branchPulled ? <SetupPending>Pull the source to configure and run project commands.</SetupPending> : <>
              <form onSubmit={runProjectCommands}>
                <section className="command-setup-commands project-pool-command-steps" aria-labelledby="project-pool-command-steps-title">
                  <div className="command-setup-heading">
                    <div><h2 id="project-pool-command-steps-title">Commands <span>{projectCommandSteps.length}/50</span></h2><p>Steps run in order and stop if one fails.</p></div>
                    <button className="secondary-button compact" type="button" onClick={() => { setProjectCommandSteps((steps) => [...steps, createProjectCommandStep({}, steps.length)]); setCommandsDraftStatus('idle') }} disabled={projectCommandSteps.length >= 50 || projectBusy || branchPulling}><Plus size={15} aria-hidden="true" />Add command</button>
                  </div>
                  <ol className="command-setup-list">
                    {projectCommandSteps.map((step, index) => <li className="command-setup-step" key={step.id}>
                      <header><span className="command-order-index">{String(index + 1).padStart(2, '0')}</span><strong>Step {index + 1}</strong><div className="command-setup-step-actions">
                        <button className="icon-button" type="button" aria-label={`Move step ${index + 1} up`} title="Move up" disabled={index === 0 || projectBusy || branchPulling} onClick={() => { setProjectCommandSteps((steps) => { const next = [...steps]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; return next }); setCommandsDraftStatus('idle') }}><ArrowUp size={15} aria-hidden="true" /></button>
                        <button className="icon-button" type="button" aria-label={`Move step ${index + 1} down`} title="Move down" disabled={index === projectCommandSteps.length - 1 || projectBusy || branchPulling} onClick={() => { setProjectCommandSteps((steps) => { const next = [...steps]; [next[index], next[index + 1]] = [next[index + 1], next[index]]; return next }); setCommandsDraftStatus('idle') }}><ArrowDown size={15} aria-hidden="true" /></button>
                        <button className="icon-button" type="button" aria-label={`Remove step ${index + 1}`} title="Remove command" disabled={projectCommandSteps.length === 1 || projectBusy || branchPulling} onClick={() => { setProjectCommandSteps((steps) => steps.filter((item) => item.id !== step.id)); setCommandsDraftStatus('idle') }}><X size={15} aria-hidden="true" /></button>
                      </div></header>
                      <div className="command-setup-fields">
                        <label>Command name<input type="text" required maxLength="160" value={step.name} onChange={(event) => { const value = event.target.value; setProjectCommandSteps((steps) => steps.map((item) => item.id === step.id ? { ...item, name: value } : item)); setCommandsDraftStatus('idle') }} disabled={projectBusy || branchPulling} placeholder="e.g. Install dependencies" /></label>
                        <label>Timeout in seconds<input type="number" min="1" max="1800" step="1" required value={step.timeout_seconds} onChange={(event) => { const value = event.target.value; setProjectCommandSteps((steps) => steps.map((item) => item.id === step.id ? { ...item, timeout_seconds: value } : item)); setCommandsDraftStatus('idle') }} disabled={projectBusy || branchPulling} /></label>
                        <label className="command-setup-shell">Shell command<textarea required maxLength="10000" spellCheck="false" autoCapitalize="off" autoCorrect="off" value={step.command_text} onChange={(event) => { const value = event.target.value; setProjectCommandSteps((steps) => steps.map((item) => item.id === step.id ? { ...item, command_text: value } : item)); setCommandsDraftStatus('idle') }} disabled={projectBusy || branchPulling} placeholder="npm install" rows={2} /></label>
                      </div>
                    </li>)}
                  </ol>
                </section>
                <div className="project-pool-command-actions">
                  <small>Commands are saved for this project and run sequentially from its folder.</small>
                  <small className={`project-pool-command-save-state is-${commandsDraftStatus}`} aria-live="polite">
                    {commandsDraftStatus === 'saving' ? 'Saving…' : commandsDraftStatus === 'saved' ? 'Saved' : projectCommandStepsValid && projectCommandStepsSerialized !== commandDraftSavedRef.current ? 'Unsaved changes' : ''}
                  </small>
                  <div className="project-pool-command-action-buttons">
                    <button className="secondary-button compact" type="button" onClick={() => { setCommandsHistoryPage(1); setCommandsHistoryOpen(true) }}>
                      <History size={14} aria-hidden="true" />History
                    </button>
                    <button className="primary-button compact" type="submit" disabled={!projectCommandStepsValid || projectBusy || envDirty || envSaving || envLoading || portScanStatus === 'scanning' || branchPulling}>
                      {commandsRunning ? 'Running…' : 'Run commands'}
                    </button>
                  </div>
                </div>
              </form>
              </>}
            </section>}
            </div>
            {isProjectOperationsPage && operationSection === 'deployment' && branchPulled && <>
              <section className="project-setup-deployment project-pool-operation-panel" aria-labelledby="project-deployment-title">
                <div className="project-setup-deployment-heading"><h2 id="project-deployment-title">Redeploy project</h2><p>Redeploy uses the current code. Update pulls the latest code from <strong>{branchName || 'the saved branch'}</strong>. Both keep your saved .env and domain routes.</p></div>
                <label><span>Deployment method</span><CustomSelect ariaLabel="Deployment method" value={deploymentMethod} onChange={setDeploymentMethod} options={[{value:'compose', label:'Docker Compose', detail:'Rebuild and recreate services; keep volumes'}, {value:'commands', label:'Saved commands', detail:'Run the commands saved in this project'}]} disabled={projectBusy || branchPulling} /></label>
                <div className="project-setup-deployment-actions"><button className="secondary-button compact" type="button" onClick={() => setPendingDeployment('redeploy')} disabled={projectBusy || envDirty || envSaving || envLoading || Boolean(envStateError) || branchPulling || (deploymentMethod === 'commands' && !projectCommandStepsValid)}><RefreshCw size={14} aria-hidden="true" />Redeploy</button><button className="primary-button compact" type="button" onClick={() => setPendingDeployment('update')} disabled={projectBusy || envDirty || envSaving || envLoading || Boolean(envStateError) || branchPulling || !branchName.trim() || (deploymentMethod === 'commands' && !projectCommandStepsValid)}><GitBranch size={14} aria-hidden="true" />Update &amp; deploy</button></div>
                <small className={envDirty ? 'project-setup-unsaved' : ''}>{envDirty ? 'Save or discard your environment changes to enable deployment.' : deploymentMethod === 'compose' ? 'Compose applies variables referenced by env_file or ${VARIABLE} in your Compose file.' : 'Saved command steps run in order. Include a restart step to apply environment changes.'}</small>
              </section>
            </>}
            {!isProjectOperationsPage && branchPulled && <>
              <section className={`project-pool-port-detection is-${portScanStatus}`} aria-labelledby="project-pool-port-detection-title" aria-live="polite">
                <header>
                  <div>
                    <h3 id="project-pool-port-detection-title"><Network size={16} aria-hidden="true" />Listening ports{portScanStatus === 'complete' && <CheckCircle2 className="project-pool-port-complete-icon" size={15} aria-label="Port scan complete" />}</h3>
                    {portsCheckedAt && <small>Last scan · {formatFileDate(portsCheckedAt)}</small>}
                  </div>
                  <button className="secondary-button compact" type="button" onClick={() => scanProjectPorts()} disabled={portScanStatus === 'scanning' || commandsRunning || branchPulling}>
                    {portScanStatus === 'scanning' ? <LoaderCircle className="project-pool-port-scan-spinner" size={14} aria-hidden="true" /> : <RefreshCw size={14} aria-hidden="true" />}
                    {portScanStatus === 'scanning' ? 'Scanning…' : portScanStatus === 'failed' ? 'Try again' : portsCheckedAt ? 'Scan again' : 'Scan ports'}
                  </button>
                </header>
                {portScanStatus === 'scanning' && <SetupProgress label="Scanning project ports" detail="Inspecting listening ports on the selected server…" />}
                {portScanWarning && <p className="project-pool-port-scan-warning" role="status">{portScanWarning}</p>}
                {detectedPorts.length > 0 ? <div className="project-pool-port-table-wrap">
                  <table className="project-pool-port-table">
                    <thead><tr><th scope="col">Port</th><th scope="col">Bind address</th><th scope="col">Service</th><th scope="col">Detected from</th></tr></thead>
                    <tbody>{detectedPorts.map((port, index) => {
                      const isAllInterfaces = ['0.0.0.0', '::', '*'].includes(port.bind_address)
                      return <tr key={`${port.protocol}-${port.port}-${port.bind_address}`} style={{ '--port-index': Math.min(index, 5) }}>
                        <td data-label="Port"><strong>{port.port}</strong><small>/{port.protocol || 'TCP'}</small></td>
                        <td data-label="Bind address"><code>{port.bind_address}</code>{isAllInterfaces && <span className="project-pool-port-wide-bind">All interfaces</span>}</td>
                        <td data-label="Service">{projectPortService(port)}</td>
                        <td data-label="Detected from">{port.source === 'container' ? 'Container' : 'Server process'}</td>
                      </tr>
                    })}</tbody>
                  </table>
                </div> : portScanStatus === 'complete' && <p className="project-pool-port-empty">{commandsRunning ? 'No listening TCP ports detected yet.' : 'No listening TCP ports were detected for this project.'}</p>}
                <p className="project-pool-port-note">Docker Compose mappings such as 8020:8000 are supported. In the next step, choose the web service's published host port. Observer keeps your existing Docker port bindings.</p>
              </section>
              {branchPulled && <div className="project-pool-build-next-step">
                <button className="primary-button compact" type="button" onClick={() => {
                  const params = new URLSearchParams({ folder: projectFolderId, name: projectName })
                  onNavigate(`/project-pools/projects/new/step-3?${params.toString()}`)
                }} disabled={buildStateLoading || branchPulling || commandsRunning || envLoading || envSaving || portScanStatus === 'scanning'}>
                  Continue<ArrowRight size={14} aria-hidden="true" />
                </button>
              </div>}
            </>}
          </>}
        </section>
        {isProjectOperationsPage && commandsStatus && <section className={`project-pool-command-status project-pool-operation-run-status is-${commandsStatus}`} aria-live="polite">
          <SetupProgress state={commandsRunning ? 'running' : commandsStatus} label={commandsRunning ? `${commandsStatus === 'queued' ? 'Queued' : 'Running'}: ${projectOperationTitle(commandsOperation)}` : `${projectOperationTitle(commandsOperation)} ${commandsStatus === 'success' ? 'completed' : 'failed'}`} detail={commandsStatus === 'queued' ? `Waiting for the ${commandsOperation === 'steps' ? 'command' : 'deployment'} worker. You can switch project pages and return to follow its progress.` : commandsStatus === 'running' ? 'The server is running this operation. Results appear here when it finishes.' : commandsStatus === 'failed' ? commandsError : undefined} />
          {commandsLastRunAt && <small className="project-pool-command-last-run">Last run · {formatFileDate(commandsLastRunAt)}</small>}
          <pre aria-label="Project operation output">{commandsOutput || (commandsRunning ? 'Waiting for server output…' : 'No output was recorded.')}</pre>
        </section>}
        </main>
        {pullLogOpen && <div className="project-pool-pull-log-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setPullLogOpen(false) }}>
          <section className="project-pool-pull-log-dialog" role="dialog" aria-modal="true" aria-labelledby="project-pool-pull-log-title">
            <header>
              <h2 id="project-pool-pull-log-title">Git pull log</h2>
              <button className="icon-button" type="button" onClick={() => setPullLogOpen(false)} aria-label="Close Git pull log">
                <X size={16} aria-hidden="true" />
              </button>
            </header>
            <pre>{pullLog || 'No Git output was recorded for this pull.'}</pre>
          </section>
        </div>}
        {commandsHistoryOpen && <div className="project-pool-pull-log-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) setCommandsHistoryOpen(false) }}>
          <section className="project-pool-command-history-dialog" role="dialog" aria-modal="true" aria-labelledby="project-pool-command-history-title">
            <header>
              <h2 id="project-pool-command-history-title">Command run history</h2>
              <button className="icon-button" type="button" onClick={() => setCommandsHistoryOpen(false)} aria-label="Close command history">
                <X size={16} aria-hidden="true" />
              </button>
            </header>
            {commandsHistoryLoading ? <div className="project-pool-command-history-loading" role="status">
              <LoaderCircle size={16} aria-hidden="true" />Loading saved runs…
            </div> : commandsHistoryError ? <p className="project-pool-command-history-message is-error">{commandsHistoryError}</p>
              : commandsHistoryItems.length === 0 ? <p className="project-pool-command-history-message">No command runs have been saved for this project yet.</p>
                : <div className="project-pool-command-history-list">
                  {commandsHistoryItems.map((run, index) => (
                    <article className={`project-pool-command-history-item is-${run.status}`} key={run.id}>
                      <div className="project-pool-command-history-heading">
                      <strong>{projectOperationTitle(run.operation)} · {run.status === 'success' ? 'Completed' : run.status === 'failed' ? 'Failed' : run.status === 'queued' ? 'Queued' : 'Running'}</strong>
                        <small>{formatFileDate(run.created_at)}{run.exit_code !== null && run.exit_code !== undefined ? ` · exit ${run.exit_code}` : ''}</small>
                      </div>
                      <details open={index === 0}>
                        <summary>Commands and output</summary>
                        <h3>Commands</h3>
                        <pre>{formatProjectRunCommands(run.commands)}</pre>
                        <h3>Result</h3>
                        <pre>{run.output || 'No output was recorded.'}</pre>
                      </details>
                    </article>
                  ))}
                </div>}
            {commandsHistoryTotal > COMMAND_RUNS_PAGE_SIZE && <footer className="project-pool-command-history-pagination">
              <small>Showing {((commandsHistoryPage - 1) * COMMAND_RUNS_PAGE_SIZE) + 1}–{Math.min(commandsHistoryPage * COMMAND_RUNS_PAGE_SIZE, commandsHistoryTotal)} of {commandsHistoryTotal}</small>
              <div>
                <button className="secondary-button compact" type="button" disabled={commandsHistoryPage <= 1 || commandsHistoryLoading} onClick={() => setCommandsHistoryPage((page) => Math.max(1, page - 1))}>Previous</button>
                <button className="secondary-button compact" type="button" disabled={commandsHistoryPage * COMMAND_RUNS_PAGE_SIZE >= commandsHistoryTotal || commandsHistoryLoading} onClick={() => setCommandsHistoryPage((page) => page + 1)}>Next</button>
              </div>
            </footer>}
          </section>
        </div>}
        {pendingDeployment && <ConfirmDialog title={`${projectOperationTitle(pendingDeployment)}?`} description={<>{pendingDeployment === 'update' ? `Pull the latest code from ${branchName}, preserve .env, and deploy this project.` : 'Deploy the current project code with the saved .env.'} {deploymentMethod === 'compose' ? 'Compose services will be rebuilt and recreated. Data volumes and domain routes are kept.' : 'The saved project commands will run on the server.'}</>} confirmLabel={projectOperationTitle(pendingDeployment)} onCancel={() => setPendingDeployment('')} onConfirm={() => void deployProject(pendingDeployment)} />}
      </div>
    )
  }

  if (isCreatePage) {
    const serverOptions = servers.map((server) => ({ value: String(server.id), label: server.name, detail: `${server.address} · ${server.build_path}` }))
    const repositoryOptions = repositories.map((repository) => ({ value: String(repository.id), label: repository.title, detail: repository.url }))
    const selectedRepository = repositories.find((repository) => String(repository.id) === repositoryId)

    return (
      <div className="server-page-frame command-center project-pool-project-create-page">
        <header className="page-heading project-pool-project-create-header">
          <div><h1>Create project</h1><p>Choose where to build and which repository to use.</p></div>
          <button className="secondary-button compact project-pool-project-create-back-button" type="button" onClick={() => onNavigate('/project-pools/projects')}>
            <ArrowLeft size={14} aria-hidden="true" />Back
          </button>
        </header>

        <div className="project-pool-project-steps-shell">
          <ProjectSetupSteps currentStep={1} />
        </div>

        <div className="project-pool-project-create-content">
          {loading ? <SetupLoading label="Loading servers, repositories, and available project names…" skeletonCount={3} /> : loadFailed ? (
            <div className="project-setup-load-error" role="alert"><CircleAlert size={18} aria-hidden="true" /><div><strong>Project setup could not be loaded.</strong><p>Try again to load servers and repositories.</p></div><button className="secondary-button compact" type="button" onClick={() => setReload((current) => current + 1)}>Try again</button></div>
          ) : (
            <form className="project-pool-project-create-form" onSubmit={continueToNextStep}>
            <div className="project-setup-form-heading"><h2>Project details</h2><p>Start with the server and source. Build settings come next.</p></div>
            <label>
              <span>Server</span>
              <CustomSelect
                value={serverId}
                onChange={(value) => { setServerId(value); setRepositoryId('') }}
                options={serverOptions}
                placeholder={loading ? 'Loading servers…' : serverOptions.length ? 'Choose a server' : 'No servers available'}
                ariaLabel="Choose project server"
                disabled={loading || serverOptions.length === 0}
              />
              <small>{selectedServer ? `Build directory: ${selectedServer.build_path}` : 'The project folder will be created on this server.'}</small>
            </label>
            <label>
              <span>Repository</span>
              <CustomSelect
                value={repositoryId}
                onChange={setRepositoryId}
                options={repositoryOptions}
                placeholder={loading ? 'Loading repositories…' : !serverId ? 'Choose a server first' : repositoryOptions.length ? 'Choose a repository' : 'No repositories available'}
                ariaLabel="Choose project pool repository"
                disabled={loading || !serverId || repositoryOptions.length === 0}
              />
              <small>{selectedRepository ? selectedRepository.url : 'Use a repository registered in Project Pools.'}</small>
            </label>
            <label>
              <span>Project name</span>
              <div className="project-pool-project-name-control">
                <input aria-label="Generated project name" value={projectName} readOnly placeholder={loading ? 'Generating a unique name…' : ''} />
                <button className="secondary-button compact" type="button" onClick={() => setProjectName(uniqueProjectName([...existingNames, projectName]))} disabled={loading || loadFailed} aria-label="Generate another project name" title="Generate another project name">
                  <RefreshCw size={14} aria-hidden="true" />
                </button>
              </div>
              <small>A unique, Docker-safe name is generated automatically.</small>
            </label>
            <div className="project-pool-project-create-actions">
              <span>{selectedServer && projectName ? <><Folder size={14} aria-hidden="true" /><code>{`${selectedServer.build_path.replace(/\/+$/, '')}/${projectName}`}</code></> : 'Select a server and repository to continue.'}</span>
              <button className="primary-button compact" type="submit" disabled={loading || !serverId || !repositoryId || !projectName || existingNames.some((name) => name.toLowerCase() === projectName.toLowerCase())}>
                Continue<ArrowRight size={14} aria-hidden="true" />
              </button>
            </div>
            </form>
          )}
          {!loading && !loadFailed && (serverOptions.length === 0 || repositoryOptions.length === 0) && <div className="project-setup-prerequisites"><Info size={15} aria-hidden="true" /><p>{serverOptions.length === 0 ? 'Configure a server with a build directory before creating a project.' : 'Add a repository before creating a project.'}</p><button className="secondary-button compact" type="button" onClick={() => onNavigate(serverOptions.length === 0 ? '/project-pools/configuration' : '/project-pools/repositories')}>{serverOptions.length === 0 ? 'Configure servers' : 'Add repository'}<ArrowRight size={13} aria-hidden="true" /></button></div>}
        </div>
        {confirmBuildFolder && selectedServer && <ConfirmDialog
          title="Create the project build folder?"
          description={<>Are you sure you want a folder created on <strong>{selectedServer.name}</strong> for this project's build? The folder path will be <code className="project-pool-build-confirm-path">{`${selectedServer.build_path.replace(/\/+$/, '')}/${projectName}`}</code></>}
          confirmLabel="Confirm and continue"
          busy={creatingBuildFolder}
          onCancel={() => setConfirmBuildFolder(false)}
          onConfirm={confirmAndContinue}
        />}
        {resumableBuildFolder && <ConfirmDialog
          title="Continue your previous project?"
          description={<>You already created <strong>{resumableBuildFolder.project_name}</strong> at <code className="project-pool-build-confirm-path">{resumableBuildFolder.folder_path}</code> and its build has not started. Continue that setup?</>}
          confirmLabel="Continue previous"
          cancelLabel="Start a new project"
          onCancel={dismissPreviousSetup}
          onConfirm={continuePreviousSetup}
        />}
      </div>
    )
  }

  return (
    <div className="server-page-frame command-center project-pool-projects-page">
      <header className="page-heading project-pool-projects-list-heading">
        <div className="project-pool-projects-list-title">
          <h1>Projects</h1>
        </div>
        <div className="project-pool-projects-heading-actions">
          <label className="project-pool-projects-search">
            <Search size={15} aria-hidden="true" />
            <input
              type="search"
              value={projectSearch}
              onChange={(event) => setProjectSearch(event.target.value)}
              placeholder="Search projects"
              aria-label="Search projects"
            />
            {projectSearch && <button type="button" aria-label="Clear project search" onClick={() => setProjectSearch('')}><X size={13} aria-hidden="true" /></button>}
          </label>
          <button className="primary-button compact" type="button" onClick={() => onNavigate('/project-pools/projects/new')}>
            <Plus size={15} aria-hidden="true" />Add project
          </button>
        </div>
      </header>

      <section className="project-pool-projects-panel project-pool-build-folder-list" aria-label="Projects" aria-busy={projectListLoading}>
        {projectListFailed ? (
          <div className="project-pool-build-folder-feedback">
            <p>Projects could not be loaded.</p>
            <button className="secondary-button compact" type="button" onClick={() => setProjectListReload((value) => value + 1)}>Try again</button>
          </div>
        ) : (
          <>
            <div className="project-pool-build-folder-table-wrap">
              <table className={`project-pool-build-folder-table${user?.is_admin ? ' has-owner' : ''}`}>
                <thead>
                  <tr>
                    <th scope="col">Project</th>
                    <th scope="col">Domain</th>
                    <th scope="col">Repository</th>
                    <th scope="col">Server</th>
                    <th scope="col">Progress</th>
                    {user?.is_admin && <th scope="col">Owner</th>}
                    <th scope="col">Created</th>
                    <th scope="col">Operation</th>
                  </tr>
                </thead>
                <tbody>
                  {projectListLoading && projectItems.length === 0 ? (
                    <tr><td colSpan={user?.is_admin ? 8 : 7}><LoadingState className="project-pool-projects-loading">Loading projects</LoadingState></td></tr>
                  ) : projectItems.length === 0 ? (
                    <tr><td className="project-pool-build-folder-empty" colSpan={user?.is_admin ? 8 : 7}>
                      <strong>{projectQuery ? 'No matching projects' : 'No projects yet'}</strong>
                      <span>{projectQuery ? 'Try another name, repository, or server.' : 'Create a project to start its repository and build setup.'}</span>
                    </td></tr>
                  ) : projectItems.map((project) => {
                    const status = projectStatus(project)
                    const isDeletingProject = deletingProjectId === project.public_id
                    const step = project.current_step >= 3 ? 3 : project.current_step === 2 ? 2 : 1
                    const stage = ['Project', 'Build', 'Domain'][step - 1]
                    const continueProject = () => {
                      const params = new URLSearchParams({ folder: project.public_id, name: project.project_name })
                      onNavigate(project.can_manage
                        ? `/project-pools/projects/${encodeURIComponent(project.public_id)}/manage/environment?${params.toString()}`
                        : `/project-pools/projects/new/step-2?${params.toString()}`)
                    }
                    return (
                      <tr key={project.public_id} className={isDeletingProject ? 'is-deleting' : undefined} aria-busy={isDeletingProject || undefined}>
                        <td className="project-pool-build-folder-name-cell" data-label="Project">
                          <div className="project-pool-build-folder-title">
                            <Folder size={15} aria-hidden="true" />
                            <strong title={project.project_name}>{project.project_name}</strong>
                          </div>
                          {isDeletingProject
                            ? <span className="project-pool-build-folder-deleting" role="status"><LoaderCircle className="server-spin" size={12} aria-hidden="true" />Deleting project resources…</span>
                            : <span className={`project-pool-build-folder-status ${status.className}`}>
                              {status.label}{project.folder_deleted && project.cleaned_at ? ` · ${formatProjectDeletedAt(project.cleaned_at)}` : ''}
                            </span>}
                        </td>
                        <td data-label="Domain">
                          {project.assigned_domain
                            ? <div className="project-pool-build-folder-meta project-pool-build-folder-domain"><Globe size={14} aria-hidden="true" /><a href={`https://${project.assigned_domain}`} target="_blank" rel="noreferrer" aria-label={`Open ${project.assigned_domain} in a new tab`} title={project.assigned_domain}><strong>{project.assigned_domain}</strong><ExternalLink size={12} aria-hidden="true" /></a></div>
                            : <span className="project-pool-build-folder-no-domain">—</span>}
                        </td>
                        <td data-label="Repository">
                          <div className="project-pool-build-folder-meta"><GitBranch size={14} aria-hidden="true" /><strong title={project.repository_title}>{project.repository_title}</strong></div>
                        </td>
                        <td data-label="Server">
                          <div className="project-pool-build-folder-meta"><Server size={14} aria-hidden="true" /><strong title={project.server_name}>{project.server_name}</strong></div>
                        </td>
                        <td data-label="Progress">
                          <div className="project-pool-build-folder-progress" aria-label={`Current project stage: ${stage}`}>
                            <span className={`project-pool-build-folder-stage${project.status === 'create_failed' ? ' is-failed' : ''}`} aria-current="step">{stage}</span>
                          </div>
                        </td>
                        {user?.is_admin && <td data-label="Owner">
                          <div className="project-pool-build-folder-meta"><UserRound size={14} aria-hidden="true" /><strong title={project.owner_name}>{project.owner_name}</strong></div>
                        </td>}
                        <td className="project-pool-build-folder-date" data-label="Created">{formatProjectDate(project.created_at)}</td>
                        <td className="project-pool-build-folder-operation" data-label="Operation">
                          {project.folder_deleted ? (
                            <button className="icon-button project-pool-build-folder-remove" type="button" onClick={() => setProjectToRemove(project)} aria-label={`Delete ${project.project_name} from the list`} title="Delete project record">
                              <Trash2 size={14} aria-hidden="true" />
                            </button>
                          ) : project.can_manage || project.can_continue ? (
                            <div className="project-pool-build-folder-actions">
                              <button className="icon-button project-pool-build-folder-continue" type="button" onClick={continueProject} disabled={isDeletingProject} aria-label={`${project.can_manage ? 'Manage' : 'Continue'} ${project.project_name}`} title={project.can_manage ? 'Manage environment, commands, and deployment' : 'Continue project setup'}>
                                {project.can_manage ? <Settings2 size={14} aria-hidden="true" /> : <ChevronRight size={14} aria-hidden="true" />}
                              </button>
                              <button className="icon-button project-pool-build-folder-remove" type="button" onClick={() => setProjectToDelete(project)} disabled={isDeletingProject} aria-label={`Delete ${project.project_name} and its Nginx routes`} title="Delete project and routes">
                                <Trash2 size={14} aria-hidden="true" />
                              </button>
                            </div>
                          ) : !project.folder_deleted ? (
                            <button className="icon-button project-pool-build-folder-remove" type="button" onClick={() => setProjectToDelete(project)} disabled={isDeletingProject} aria-label={`Delete ${project.project_name} and its Nginx routes`} title="Delete project and routes">
                              <Trash2 size={14} aria-hidden="true" />
                            </button>
                          ) : <span className="project-pool-build-folder-no-operation">—</span>}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {!projectListLoading && projectTotal > BUILD_FOLDERS_PAGE_SIZE && <nav className="command-pagination project-pool-build-folder-pagination" aria-label="Project pages">
              <span className="command-pagination-summary">
                Showing {((projectPage - 1) * BUILD_FOLDERS_PAGE_SIZE) + 1}–{Math.min(projectPage * BUILD_FOLDERS_PAGE_SIZE, projectTotal)} of {projectTotal}
              </span>
              <div className="command-pagination-controls">
                <button className="command-pagination-arrow" type="button" aria-label="Previous page" disabled={projectPage <= 1} onClick={() => setProjectPage((page) => Math.max(1, page - 1))}>
                  <ChevronLeft size={16} aria-hidden="true" />
                </button>
                {pageItems(projectPage, projectTotal).map((item) => typeof item === 'number'
                  ? <button className={`command-pagination-page ${item === projectPage ? 'active' : ''}`} type="button" key={item} onClick={() => setProjectPage(item)} aria-label={`Page ${item}`} aria-current={item === projectPage ? 'page' : undefined}>{item}</button>
                  : <span className="command-pagination-gap" key={item} aria-hidden="true">…</span>)}
                <button className="command-pagination-arrow" type="button" aria-label="Next page" disabled={projectPage * BUILD_FOLDERS_PAGE_SIZE >= projectTotal} onClick={() => setProjectPage((page) => page + 1)}>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              </div>
            </nav>}
          </>
        )}
      </section>
      {projectToRemove && <ConfirmDialog
        title={`Remove ${projectToRemove.project_name} from Projects?`}
        description="This permanently removes the saved project record from this list. Its server folder has already been deleted."
        confirmLabel="Delete project record"
        destructive
        busy={removingProject}
        onCancel={() => setProjectToRemove(null)}
        onConfirm={removeDeletedProject}
      />}
      {projectToDelete && <ConfirmDialog
        title={`Delete ${projectToDelete.project_name}?`}
        description="This permanently deletes the project folder and its data, removes Observer-managed Nginx routes, and stops and removes its Docker Compose containers and managed volumes. This operation cannot be undone."
        confirmLabel="Delete project and data"
        destructive
        busy={deletingProject}
        onCancel={() => setProjectToDelete(null)}
        onConfirm={deleteProjectFolder}
      />}
    </div>
  )
}
