import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import {
  ChevronLeft, ChevronRight, Clock3, Command, Copy, History, LoaderCircle, Pencil, Play, Plus, RotateCw, Tag, Trash2, X,
  FolderInput, Server, ShieldAlert,
} from 'lucide-react'
import CommandFolders, { FolderDialog } from './CommandFolders.jsx'
import './CommandFolders.css'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import { projectVariableNames } from './commandVariables.js'

const CREATE_TAG_OPTION = '__create_command_tag__'
const PROJECTS_PER_PAGE = 8
const FOLDER_PROJECTS_PER_PAGE = 6

function getPageItems(currentPage, pageCount) {
  const pages = [...new Set([1, pageCount, currentPage - 1, currentPage, currentPage + 1])]
    .filter((page) => page >= 1 && page <= pageCount)
    .sort((first, second) => first - second)

  return pages.flatMap((page, index) => {
    const previousPage = pages[index - 1]
    return [
      ...(previousPage && page - previousPage > 1 ? [`gap-${previousPage}-${page}`] : []),
      page,
    ]
  })
}

function CommandVariableRunDialog({ project, values, submitting, onChange, onClose, onSubmit }) {
  const variables = projectVariableNames(project.commands)
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !submitting) onClose() }} onKeyDown={(event) => { if (event.key === 'Escape' && !submitting) onClose() }}>
    <section className="confirm-modal command-variable-dialog" role="dialog" aria-modal="true" aria-labelledby="command-variable-title" aria-describedby="command-variable-description">
      <button className="icon-button modal-close" type="button" onClick={onClose} disabled={submitting} aria-label="Close variable entry"><X size={17} /></button>
      <p className="eyebrow">MANUAL RUN</p>
      <h2 id="command-variable-title">Run {project.name}</h2>
      <p id="command-variable-description">Enter a value for each variable in this command project. Values are encrypted while the run is queued.</p>
      <form onSubmit={onSubmit}>
        <div className="command-variable-fields">
          {variables.map((name, index) => <label className="command-variable-field" htmlFor={`command-variable-${name}`} key={name}>
            <span><code>{`{{${name}}}`}</code></span>
            <input id={`command-variable-${name}`} autoFocus={index === 0} type="text" required maxLength={4096} autoComplete="off" spellCheck="false" value={values[name] ?? ''} onChange={(event) => onChange(name, event.target.value)} />
          </label>)}
        </div>
        <div className="modal-actions">
          <button className="secondary-button" type="button" onClick={onClose} disabled={submitting}>Cancel</button>
          <button className="primary-button" type="submit" disabled={submitting}>{submitting ? <><LoaderCircle className="server-spin" size={15} />Queuing…</> : <><Play size={15} />Run project</>}</button>
        </div>
      </form>
    </section>
  </div>
}

export default function ServerCommandsPage({ isAdmin = true, canEditExisting = isAdmin, onSessionExpired, onNavigate }) {
  const [folderId, setFolderId] = useState(() => {
    const value = Number(new URLSearchParams(window.location.search).get('folder'))
    return Number.isInteger(value) && value > 0 ? value : null
  })
  const [folders, setFolders] = useState([])
  const [movingProject, setMovingProject] = useState(null)
  const [moveTarget, setMoveTarget] = useState('')
  const [moving, setMoving] = useState(false)
  const [projects, setProjects] = useState([])
  const [tags, setTags] = useState([])
  const [filterServers, setFilterServers] = useState([])
  const [filterTags, setFilterTags] = useState([])
  const [projectPage, setProjectPage] = useState({ total: 0, page: 1, page_size: PROJECTS_PER_PAGE, total_pages: 1 })
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [selectedServerId, setSelectedServerId] = useState('')
  const [selectedTagId, setSelectedTagId] = useState('')
  const [currentPage, setCurrentPage] = useState(1)
  const [showCreateTag, setShowCreateTag] = useState(false)
  const [newTagName, setNewTagName] = useState('')
  const [tagSaving, setTagSaving] = useState(false)
  const [expandedProject, setExpandedProject] = useState(null)
  const [launchingProjects, setLaunchingProjects] = useState({})
  const [pendingRunProject, setPendingRunProject] = useState(null)
  const [runVariables, setRunVariables] = useState({})
  const runMonitors = useRef(new Map())
  const loadVersion = useRef(0)

  useEffect(() => {
    function syncFolder() {
      const value = Number(new URLSearchParams(window.location.search).get('folder'))
      setFolderId(Number.isInteger(value) && value > 0 ? value : null)
      setCurrentPage(1)
      setExpandedProject(null)
    }
    window.addEventListener('popstate', syncFolder)
    window.addEventListener('observer:navigate', syncFolder)
    return () => {
      window.removeEventListener('popstate', syncFolder)
      window.removeEventListener('observer:navigate', syncFolder)
    }
  }, [])

  async function request(path, options = {}) {
    const response = await fetch(path, {
      ...options,
      headers: { 'Content-Type': 'application/json', ...options.headers },
    })
    const payload = await response.json().catch(() => ({}))
    if (response.status === 401) {
      onSessionExpired()
      throw new Error('Your session expired. Sign in again to continue.')
    }
    if (!response.ok) throw new Error(payload.detail || 'The request could not be completed.')
    return payload
  }

  async function loadData(signal) {
    const version = ++loadVersion.current
    setLoading(true)
    setLoadFailed(false)
    try {
      const params = new URLSearchParams({ page: String(currentPage), page_size: String(folderId ? FOLDER_PROJECTS_PER_PAGE : PROJECTS_PER_PAGE) })
      params.set('folder_id', String(folderId || 0))
      if (selectedServerId) params.set('server_id', selectedServerId)
      if (selectedTagId) params.set('tag_id', selectedTagId)
      const [projectData, tagData, folderData] = await Promise.all([
        request(`/api/v1/command-projects/page?${params}`, { signal }),
        isAdmin ? request('/api/v1/command-tags', { signal }) : Promise.resolve(null),
        request('/api/v1/command-folders', { signal }),
      ])
      if (!Array.isArray(projectData.items)) throw new Error('The command project response was invalid. Refresh and try again.')
      if (signal?.aborted || version !== loadVersion.current) return
      setFolders(folderData)
      setProjects(projectData.items)
      setProjectPage(projectData)
      setFilterServers(projectData.servers || [])
      setFilterTags(projectData.tags || [])
      if (projectData.page !== currentPage) setCurrentPage(projectData.page)
      if (Array.isArray(tagData)) setTags(tagData)
    } catch (loadError) {
      if (!signal?.aborted && version === loadVersion.current) {
        setLoadFailed(true)
        toast.error(loadError.message, { id: 'command-project-load-error' })
      }
    } finally {
      if (!signal?.aborted && version === loadVersion.current) setLoading(false)
    }
  }

  function showRun(projectId, runResult) {
    setProjects((current) => current.map((item) => item.id === projectId ? { ...item, latest_run: runResult } : item))
  }

  async function monitorRun(projectId, initialRun, notifyOnCompletion = true) {
    if (runMonitors.current.has(initialRun.id)) return
    const controller = new AbortController()
    runMonitors.current.set(initialRun.id, controller)
    const isActive = (runResult) => ['queued', 'running', 'stopping'].includes(runResult.status)
    let result = initialRun
    showRun(projectId, result)

    try {
      try {
        const response = await fetch(`/api/v1/command-projects/${projectId}/runs/${result.id}/stream`, {
          headers: { Accept: 'text/event-stream' },
          signal: controller.signal,
        })
        if (response.status === 401) {
          onSessionExpired()
          throw new Error('Your session expired. Sign in again to continue.')
        }
        if (!response.ok || !response.body) throw new Error('Live stream unavailable')
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        while (isActive(result) && !controller.signal.aborted) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n')
          const frames = buffer.split('\n\n')
          buffer = frames.pop() || ''
          for (const frame of frames) {
            const data = frame.split('\n').filter((line) => line.startsWith('data:')).map((line) => line.slice(5).trim()).join('\n')
            if (!data) continue
            result = JSON.parse(data)
            showRun(projectId, result)
            if (!isActive(result)) break
          }
        }
        reader.releaseLock()
      } catch (streamError) {
        if (controller.signal.aborted) return
        if (streamError.message.includes('session expired')) throw streamError
      }

      while (isActive(result) && !controller.signal.aborted) {
        await new Promise((resolve) => {
          const timer = window.setTimeout(resolve, 800)
          controller.signal.addEventListener('abort', () => { window.clearTimeout(timer); resolve() }, { once: true })
        })
        if (controller.signal.aborted) break
        result = await request(`/api/v1/command-projects/${projectId}/runs/${result.id}`, { signal: controller.signal })
        showRun(projectId, result)
      }

    } catch (monitorError) {
      if (!controller.signal.aborted && notifyOnCompletion) toast.error(monitorError.message)
    } finally {
      if (runMonitors.current.get(initialRun.id) === controller) runMonitors.current.delete(initialRun.id)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    void loadData(controller.signal)
    return () => controller.abort()
  }, [currentPage, selectedServerId, selectedTagId, folderId])

  const serverOptions = filterServers.map((server) => ({ value: String(server.id), label: server.name }))
  const availableTags = isAdmin
    ? tags.map((tag) => ({ value: String(tag.id), label: tag.name }))
    : filterTags.map((tag) => ({ value: String(tag.id), label: tag.name }))
  const projectFilterOptions = [{ value: '', label: 'All servers' }, ...serverOptions]
  const tagFilterOptions = [
    { value: '', label: 'All tags' },
    ...availableTags,
    ...(isAdmin ? [{ value: CREATE_TAG_OPTION, label: 'Create a tag…' }] : []),
  ]
  const pageCount = projectPage.total_pages || 1
  const pageItems = getPageItems(currentPage, pageCount)
  const firstProjectIndex = projectPage.total ? (projectPage.page - 1) * projectPage.page_size : 0

  function chooseServerFilter(value) {
    setSelectedServerId(value)
    setCurrentPage(1)
  }

  useEffect(() => {
    if (selectedServerId && !filterServers.some((server) => String(server.id) === selectedServerId)) {
      setSelectedServerId('')
      setCurrentPage(1)
    }
  }, [filterServers, selectedServerId])

  useEffect(() => {
    if (selectedTagId && !availableTags.some((tag) => tag.value === selectedTagId)) {
      setSelectedTagId('')
      setCurrentPage(1)
    }
  }, [availableTags, selectedTagId])

  useEffect(() => {
    if (pageCount > 0 && currentPage > pageCount) setCurrentPage(pageCount)
  }, [currentPage, pageCount])

  useEffect(() => {
    for (const project of projects) {
      if (project.latest_run && ['queued', 'running', 'stopping'].includes(project.latest_run.status)) {
        void monitorRun(project.id, project.latest_run, false)
      }
    }
  }, [projects])

  useEffect(() => () => {
    for (const controller of runMonitors.current.values()) controller.abort()
    runMonitors.current.clear()
  }, [])

  async function deleteProject(project) {
    if (!window.confirm(`Permanently delete “${project.name}”? This removes its commands, execution history, and linked Auto Deploy rules and delivery history. This cannot be undone.`)) return
    try {
      await request(`/api/v1/command-projects/${project.id}`, { method: 'DELETE' })
      toast.success('Command project deleted permanently.')
      await loadData()
    } catch (deleteError) {
      toast.error(deleteError.message)
    }
  }

  async function queueRun(project, variables = {}) {
    setLaunchingProjects((current) => ({ ...current, [project.id]: true }))
    try {
      const result = await request(`/api/v1/command-projects/${project.id}/run`, {
        method: 'POST',
        body: JSON.stringify({ variables }),
      })
      showRun(project.id, result)
      void monitorRun(project.id, result)
      setPendingRunProject(null)
    } catch (runError) {
      toast.error(runError.message)
    } finally {
      setLaunchingProjects((current) => ({ ...current, [project.id]: false }))
    }
  }

  function run(project) {
    const variables = projectVariableNames(project.commands)
    if (variables.length) {
      setRunVariables(Object.fromEntries(variables.map((name) => [name, ''])))
      setPendingRunProject(project)
      return
    }
    void queueRun(project)
  }

  function submitVariableRun(event) {
    event.preventDefault()
    if (pendingRunProject) void queueRun(pendingRunProject, runVariables)
  }

  function chooseTagFilter(value) {
    if (value === CREATE_TAG_OPTION) {
      setNewTagName('')
      setShowCreateTag(true)
      return
    }
    setSelectedTagId(value)
    setCurrentPage(1)
  }

  async function createTag(event) {
    event.preventDefault()
    const name = newTagName.trim()
    if (!name) {
      toast.error('Enter a tag name.')
      return
    }
    setTagSaving(true)
    try {
      const tag = await request('/api/v1/command-tags', { method: 'POST', body: JSON.stringify({ name }) })
      setTags((current) => [...current.filter((item) => item.id !== tag.id), tag].sort((first, second) => first.name.localeCompare(second.name)))
      setShowCreateTag(false)
      setNewTagName('')
      toast.success('Tag created.')
    } catch (createError) {
      toast.error(createError.message)
    } finally {
      setTagSaving(false)
    }
  }

  function browseFolder(id) {
    setFolderId(id)
    setCurrentPage(1)
    setExpandedProject(null)
    const url = new URL(window.location.href)
    if (id) url.searchParams.set('folder', String(id))
    else url.searchParams.delete('folder')
    window.history.replaceState(window.history.state, '', url)
  }

  function newProject(path) {
    onNavigate?.(`${path}${folderId ? `?folder=${folderId}` : ''}`)
  }

  function folderPath(id) {
    const names = []
    const seen = new Set()
    while (id && !seen.has(id)) {
      seen.add(id)
      const folder = folders.find((item) => item.id === id)
      if (!folder) break
      names.unshift(folder.name)
      id = folder.parent_id
    }
    return names.join(' / ')
  }

  async function moveProject(event) {
    event.preventDefault()
    setMoving(true)
    try {
      await request(`/api/v1/command-folders/projects/${movingProject.id}`, {
        method: 'PUT', body: JSON.stringify({ folder_id: moveTarget ? Number(moveTarget) : null }),
      })
      setMovingProject(null)
      toast.success('Command project moved.')
      await loadData()
    } catch (error) { toast.error(error.message) }
    finally { setMoving(false) }
  }

  return <div className="server-page-frame command-center">
    <section className="page-heading">
      <div><h1>Commands</h1></div>
      <div className="command-heading-actions">
        <div className="command-center-filter-select"><CustomSelect value={selectedServerId} onChange={chooseServerFilter} options={projectFilterOptions} ariaLabel="Filter command projects by server" /></div>
        <div className="command-center-filter-select"><CustomSelect value={selectedTagId} onChange={chooseTagFilter} options={tagFilterOptions} ariaLabel="Filter command projects by tag" /></div>
        {isAdmin && <>
          <button className="primary-button compact command-new-project-button" type="button" onClick={() => newProject('/commands/new')} title="New single-server command project"><Plus size={15} />SSC</button>
          <button className="secondary-button compact command-new-msc-button" type="button" onClick={() => newProject('/commands/multi-server/new')} title="New multi-server command project"><Plus size={15} />MSC</button>
        </>}
      </div>
    </section>

    <CommandFolders folders={folders} folderId={folderId} loading={loading} failed={loadFailed} isAdmin={isAdmin} request={request} onBrowse={browseFolder} onCreated={() => loadData()} />
    <section className="command-project-list" aria-label="Command projects">
      {loading ? <LoadingState className="command-empty-state" spinnerSize={20}>Loading command projects</LoadingState>
        : loadFailed ? <div className="command-empty-state"><button className="secondary-button compact" type="button" onClick={() => void loadData()}><RotateCw size={15} />Retry</button></div>
        : projects.length === 0 && projectPage.total === 0 && !selectedServerId && !selectedTagId ? <div className="command-empty-state"><span className="command-empty-icon"><Command size={21} /></span><h2>{folderId ? 'This folder has no command projects' : 'No command projects yet'}</h2><p>{isAdmin ? 'Create a single-server or multi-server command sequence.' : 'No saved command projects are available for your groups yet.'}</p>{isAdmin && <div className="command-create-actions"><button className="primary-button compact" type="button" onClick={() => newProject('/commands/new')}><Plus size={16} />SSC</button><button className="secondary-button compact" type="button" onClick={() => newProject('/commands/multi-server/new')}><Plus size={16} />MSC</button></div>}</div>
          : projects.length === 0 ? <div className="command-empty-state"><h2>No command projects match these filters</h2><p>Choose another server or tag to see its command projects.</p><button className="secondary-button compact" type="button" onClick={() => { setSelectedServerId(''); setSelectedTagId(''); setCurrentPage(1) }}>Clear filters</button></div>
            : projects.map((project) => {
            const isExpanded = expandedProject === project.id
            const latestRun = project.latest_run
            const runStatus = latestRun?.status
            const runStatusLabel = ({
              success: 'Last run succeeded',
              failed: 'Last run failed',
              cancelled: 'Cancelled',
              queued: 'Queued',
              running: 'Running',
              stopping: 'Stopping…',
            })[runStatus] || (runStatus ? `Last run: ${runStatus}` : 'Not run yet')
            const runStatusTone = runStatus === 'success' ? 'healthy'
              : runStatus === 'failed' ? 'missing'
                : ['queued', 'running', 'stopping'].includes(runStatus) ? 'warning' : 'neutral'
            const activeRun = ['queued', 'running', 'stopping'].includes(runStatus)
            const launching = !!launchingProjects[project.id]
            const projectVariables = projectVariableNames(project.commands)
            const runDisabled = activeRun || launching || !project.server_active || !project.ssh_key_configured
            return <article className={`command-project-card ${isExpanded ? 'expanded' : ''}`} key={project.id}>
              <div className="command-project-header">
                <button className="command-project-summary" type="button" aria-expanded={isExpanded} onClick={() => setExpandedProject(isExpanded ? null : project.id)}>
                  <span className="command-project-icon"><Server size={19} /></span>
                  <span className="command-project-copy">
                    <span className="command-project-identity"><span className="command-project-name-line"><strong>{project.name}</strong><small className={`command-project-type${project.project_type === 'MSC' ? ' multi' : ''}`}>{project.project_type || 'SSC'}</small></span>{project.description && <small title={project.description}>{project.description}</small>}{projectVariables.length > 0 && <small className="command-project-manual-only">Manual only · {projectVariables.map((name) => `{{${name}}}`).join(', ')}</small>}</span>
                  </span>
                  <span className="command-project-server" title={project.server_name}>{project.server_name}</span>
                  <span className="command-project-directory" title={project.working_directory}>{project.working_directory}</span>
                  <span className={`command-project-tag ${project.tag_name ? '' : 'empty'}`}>{project.tag_name ? <><Tag size={12} />{project.tag_name}</> : 'No tag'}</span>
                  <span className="command-project-count">{project.commands.length} {project.commands.length === 1 ? 'command' : 'commands'}</span>
                  <span className={`badge command-project-latest-status ${runStatusTone}`} title={latestRun?.started_at ? `Started ${new Date(latestRun.started_at).toLocaleString()}` : undefined}><i aria-hidden="true" />{runStatusLabel}</span>
                </button>
                <div className="command-project-actions">
                  <button className="primary-button compact command-project-run-button" type="button" onClick={() => run(project)} disabled={runDisabled || !project.commands.length} title={!project.server_active ? 'Activate all target servers first' : !project.ssh_key_configured ? 'Configure SSH keys on all target servers first' : !project.commands.length ? 'Add commands first' : activeRun ? 'A run for this project is already active' : 'Run commands in order until one fails'}><Play size={15} />{launching ? 'Queuing…' : runStatus === 'queued' ? 'Queued…' : runStatus === 'running' ? 'Running…' : runStatus === 'stopping' ? 'Stopping…' : 'Run project'}</button><button className="icon-button command-project-history-button" type="button" onClick={() => onNavigate?.(`/commands/${project.id}/runs`)} aria-label={`View execution history for ${project.name}`} title="View execution history"><History size={16} /></button>{canEditExisting && <button className="icon-button" type="button" title="Move to folder" aria-label={`Move ${project.name} to folder`} onClick={() => { setMovingProject(project); setMoveTarget(String(project.folder_id || '')) }}><FolderInput size={15} /></button>}{canEditExisting && <button className="icon-button" type="button" onClick={() => onNavigate?.(project.project_type === 'MSC' ? `/commands/multi-server/${project.id}/edit` : `/commands/${project.id}/edit`)} aria-label={`Edit ${project.name}`} title="Edit project and commands"><Pencil size={16} /></button>}{isAdmin && <><button className="icon-button" type="button" onClick={() => onNavigate?.(`${project.project_type === 'MSC' ? '/commands/multi-server/new' : '/commands/new'}?duplicate=${project.id}`)} aria-label={`Duplicate ${project.name}`} title="Duplicate project"><Copy size={16} /></button><button className="icon-button" type="button" onClick={() => deleteProject(project)} disabled={activeRun || launching} aria-label={`Delete ${project.name}`} title={activeRun || launching ? 'Wait until the active command run finishes before deleting' : 'Permanently delete project'}><Trash2 size={16} /></button></>}
                </div>
              </div>
              {!project.server_active && <p className="command-inline-warning"><ShieldAlert size={15} />{project.project_type === 'MSC' ? 'Activate every target server before running these commands.' : 'Activate this server before running its commands.'}</p>}
              {project.server_active && !project.ssh_key_configured && <p className="command-inline-warning"><ShieldAlert size={15} />{project.project_type === 'MSC' ? 'Configure SSH keys on every target server before running these commands.' : 'Configure an SSH private key before running commands.'}</p>}
              {isExpanded && <div className="command-project-body">
                {project.commands.length === 0 ? <p className="command-list-empty">This project has no commands yet. Edit it to add steps.</p> : <ol className="server-command-list" aria-label={`${project.name} command order`}>
                  {project.commands.map((command, index) => <li key={command.id}>
                    <span className="command-order-index">{String(index + 1).padStart(2, '0')}</span>
                    <div className="server-command-copy"><strong>{command.name}</strong>{project.project_type === 'MSC' && <span className="server-command-target">{command.server_name} · {command.working_directory}</span>}<code>{command.command_text}</code><span className="server-command-timeout"><Clock3 size={12} /> Timeout {command.timeout_seconds}s</span></div>
                  </li>)}
                </ol>}
              </div>}
            </article>
          })}
    </section>
    {!loading && pageCount > 1 && <nav className="command-pagination" aria-label="Command project pages">
      <span className="command-pagination-summary">Showing {firstProjectIndex + 1}–{Math.min(firstProjectIndex + projectPage.page_size, projectPage.total)} of {projectPage.total} projects</span>
      <div className="command-pagination-controls">
        <button className="command-pagination-arrow" type="button" onClick={() => setCurrentPage((page) => Math.max(1, page - 1))} disabled={currentPage === 1} aria-label="Previous page" title="Previous page"><ChevronLeft size={16} /></button>
        {pageItems.map((item) => typeof item === 'number'
          ? <button className={`command-pagination-page ${item === currentPage ? 'active' : ''}`} type="button" key={item} onClick={() => setCurrentPage(item)} aria-label={`Page ${item}`} aria-current={item === currentPage ? 'page' : undefined}>{item}</button>
          : <span className="command-pagination-gap" key={item} aria-hidden="true">…</span>)}
        <button className="command-pagination-arrow" type="button" onClick={() => setCurrentPage((page) => Math.min(pageCount, page + 1))} disabled={currentPage === pageCount} aria-label="Next page" title="Next page"><ChevronRight size={16} /></button>
      </div>
    </nav>}
    {movingProject && <FolderDialog title={`Move ${movingProject.name}`} onClose={() => setMovingProject(null)} busy={moving}>
      <form onSubmit={moveProject}>
        <div className="command-folder-destination">
          <span>Destination folder</span>
          <CustomSelect value={moveTarget} onChange={setMoveTarget} disabled={moving} ariaLabel="Destination folder" options={[
            { value: '', label: 'Commands (root)' },
            ...folders.map((folder) => ({ value: String(folder.id), label: folderPath(folder.id) })),
          ]} />
        </div>
        <div className="modal-actions"><button className="secondary-button" type="button" disabled={moving} onClick={() => setMovingProject(null)}>Cancel</button><button className="primary-button" disabled={moving || moveTarget === String(movingProject.folder_id || '')}>{moving ? 'Moving…' : 'Move project'}</button></div>
      </form>
    </FolderDialog>}
    {showCreateTag && <div className="modal-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget && !tagSaving) setShowCreateTag(false) }}><section className="confirm-modal command-tag-dialog" role="dialog" aria-modal="true" aria-labelledby="create-command-tag-title"><button className="icon-button modal-close" type="button" onClick={() => setShowCreateTag(false)} disabled={tagSaving} aria-label="Close tag creation"><X size={17} /></button><p className="eyebrow">COMMAND TAGS</p><h2 id="create-command-tag-title">Create a tag</h2><p>Use a shared tag to group related command projects across servers.</p><form onSubmit={createTag}><label htmlFor="command-tag-name">Tag name<input id="command-tag-name" autoFocus required maxLength={80} value={newTagName} onChange={(event) => setNewTagName(event.target.value)} placeholder="e.g. production" /></label><div className="modal-actions"><button className="secondary-button" type="button" onClick={() => setShowCreateTag(false)} disabled={tagSaving}>Cancel</button><button className="primary-button" type="submit" disabled={tagSaving}>{tagSaving ? 'Creating…' : 'Create tag'}</button></div></form></section></div>}
    {pendingRunProject && <CommandVariableRunDialog
      project={pendingRunProject}
      values={runVariables}
      submitting={Boolean(launchingProjects[pendingRunProject.id])}
      onChange={(name, value) => setRunVariables((current) => ({ ...current, [name]: value }))}
      onClose={() => { if (!launchingProjects[pendingRunProject.id]) setPendingRunProject(null) }}
      onSubmit={submitVariableRun}
    />}
  </div>
}
