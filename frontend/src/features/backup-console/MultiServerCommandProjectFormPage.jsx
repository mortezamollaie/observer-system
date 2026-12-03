import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { ArrowDown, ArrowLeft, ArrowLeftRight, ArrowUp, LoaderCircle, Plus, RotateCw, X } from 'lucide-react'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import { commandVariableNames, projectVariableNames } from './commandVariables.js'

function createStep(rowKey) {
  return { rowKey, id: null, server_id: '', working_directory: '', name: '', command_text: '', timeout_seconds: 1200 }
}

function duplicateName(name) {
  const suffix = ' (copy)'
  return `${String(name || '').slice(0, 160 - suffix.length)}${suffix}`
}

function requestError(payload) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return 'The request could not be completed.'
}

export default function MultiServerCommandProjectFormPage({ isAdmin = false, canEditExisting = isAdmin, projectId = null, duplicateProjectId = null, onNavigate, onSessionExpired }) {
  const editing = projectId !== null
  const nextRowKey = useRef(1)
  const [servers, setServers] = useState([])
  const [tags, setTags] = useState([])
  const [project, setProject] = useState(null)
  const [form, setForm] = useState({ tag_id: '', name: '', description: '' })
  const [steps, setSteps] = useState([createStep('draft-0')])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [converting, setConverting] = useState(false)
  const [configurationDirty, setConfigurationDirty] = useState(false)
  const [pendingConversion, setPendingConversion] = useState(false)
  const [loadError, setLoadError] = useState('')

  async function request(path, options = {}) {
    const response = await fetch(path, {
      ...options,
      credentials: 'include',
      cache: 'no-store',
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
    })
    const payload = await response.json().catch(() => ({}))
    if (response.status === 401) {
      onSessionExpired()
      throw new Error('Your session expired. Sign in again to continue.')
    }
    if (!response.ok) throw new Error(requestError(payload))
    return payload
  }

  async function loadPage() {
    setLoading(true)
    setLoadError('')
    setConfigurationDirty(false)
    try {
      const [serverData, projectData, tagData] = await Promise.all([
        request('/api/v1/servers'),
        editing || duplicateProjectId ? request('/api/v1/command-projects') : Promise.resolve([]),
        request('/api/v1/command-tags'),
      ])
      if (!Array.isArray(serverData) || !Array.isArray(tagData)) throw new Error('The form data response was invalid. Refresh and try again.')
      setServers(serverData)
      setTags(tagData)
      if (editing) {
        if (!Array.isArray(projectData)) throw new Error('The command project response was invalid. Refresh and try again.')
        const project = projectData.find((item) => String(item.id) === String(projectId))
        if (!project || project.project_type !== 'MSC') throw new Error('This multi-server command project could not be found.')
        setProject(project)
        setForm({
          tag_id: project.tag_id ? String(project.tag_id) : '',
          name: project.name,
          description: project.description || '',
        })
        const savedSteps = (project.commands || []).map((step) => ({
          id: step.id,
          server_id: String(step.server_id || ''),
          working_directory: step.working_directory || '',
          name: step.name,
          command_text: step.command_text,
          timeout_seconds: step.timeout_seconds,
          rowKey: `command-${step.id}`,
        }))
        setSteps(savedSteps.length ? savedSteps : [createStep(`draft-${nextRowKey.current++}`)])
      } else if (duplicateProjectId) {
        if (!Array.isArray(projectData)) throw new Error('The command project response was invalid. Refresh and try again.')
        const source = projectData.find((item) => String(item.id) === String(duplicateProjectId))
        if (!source || source.project_type !== 'MSC') throw new Error('This multi-server command project could not be found.')
        const sourceSteps = (source.commands || []).map((step) => ({
          ...createStep(`draft-${nextRowKey.current++}`),
          server_id: serverData.some((server) => String(server.id) === String(step.server_id) && !server.is_archived) ? String(step.server_id) : '',
          working_directory: step.working_directory || '',
          name: step.name,
          command_text: step.command_text,
          timeout_seconds: step.timeout_seconds,
        }))
        setForm({
          tag_id: tagData.some((tag) => String(tag.id) === String(source.tag_id)) ? String(source.tag_id) : '',
          name: duplicateName(source.name),
          description: source.description || '',
        })
        setSteps(sourceSteps.length ? sourceSteps : [createStep(`draft-${nextRowKey.current++}`)])
      }
    } catch (requestFailure) {
      setLoadError('failed')
      toast.error(requestFailure.message, { id: 'multi-command-form-load-error' })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void loadPage() }, [projectId])

  function updateStep(rowKey, field, value) {
    if (editing) setConfigurationDirty(true)
    setSteps((current) => current.map((step) => step.rowKey === rowKey ? { ...step, [field]: value } : step))
  }

  function addStep() {
    if (steps.length < 50) {
      if (editing) setConfigurationDirty(true)
      setSteps((current) => [...current, createStep(`draft-${nextRowKey.current++}`)])
    }
  }

  function removeStep(rowKey) {
    if (editing && steps.length > 1) setConfigurationDirty(true)
    setSteps((current) => current.length > 1 ? current.filter((step) => step.rowKey !== rowKey) : current)
  }

  function moveStep(index, offset) {
    const target = index + offset
    if (target < 0 || target >= steps.length) return
    if (editing) setConfigurationDirty(true)
    setSteps((current) => {
      const next = [...current]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  async function saveProject(event) {
    event.preventDefault()
    setSaving(true)
    const creationFolder = new URLSearchParams(window.location.search).get('folder')
    const payload = {
      ...(!editing && creationFolder ? { folder_id: Number(creationFolder) } : {}),
      tag_id: form.tag_id ? Number(form.tag_id) : null,
      name: form.name.trim(),
      description: form.description.trim(),
      working_directory: steps[0]?.working_directory.trim() || '',
      commands: steps.map((step) => ({
        ...(editing && step.id ? { id: step.id } : {}),
        server_id: Number(step.server_id),
        working_directory: step.working_directory.trim(),
        name: step.name.trim(),
        command_text: step.command_text.trim(),
        timeout_seconds: Number(step.timeout_seconds),
      })),
    }
    try {
      await request(
        editing ? `/api/v1/command-projects/${projectId}/configuration` : '/api/v1/command-projects/multi-server',
        { method: editing ? 'PUT' : 'POST', body: JSON.stringify(payload) },
      )
      toast.success(editing ? 'Multi-server project updated.' : 'Multi-server project created.')
      onNavigate?.(`/commands${creationFolder ? `?folder=${creationFolder}` : ''}`)
    } catch (saveError) {
      toast.error(saveError.message)
    } finally {
      setSaving(false)
    }
  }

  async function convertProjectMode() {
    if (!editing || !isAdmin || converting) return
    setConverting(true)
    try {
      await request(`/api/v1/command-projects/${projectId}/convert`, {
        method: 'POST',
        body: JSON.stringify({ target_type: 'SSC' }),
      })
      toast.success('Converted to single-server mode.')
      setPendingConversion(false)
      onNavigate?.(`/commands/${projectId}/edit`)
    } catch (convertError) {
      toast.error(convertError.message)
    } finally {
      setConverting(false)
    }
  }

  const serverOptions = servers.filter((server) => !server.is_archived).map((server) => ({
    value: String(server.id),
    label: server.name,
    detail: `${server.address}${server.ssh_key_configured ? '' : ' · SSH key missing'}`,
  }))
  function getStepServerOptions(step) {
    const currentServer = servers.find((server) => String(server.id) === String(step.server_id))
    if (!currentServer?.is_archived || serverOptions.some((option) => option.value === String(currentServer.id))) return serverOptions
    return [...serverOptions, {
      value: String(currentServer.id),
      label: currentServer.name,
      detail: `Archived · ${currentServer.address}`,
      disabled: true,
    }]
  }
  const stepsReady = steps.length > 0 && steps.every((step) => (
    step.server_id
    && /^\/(?:[^\u0000-\u001f\u007f]*)$/.test(step.working_directory.trim())
    && step.name.trim()
    && step.command_text.trim()
    && Number(step.timeout_seconds) >= 1
    && Number(step.timeout_seconds) <= 1200
  ))
  const projectVariables = projectVariableNames(steps)
  const savedSteps = project?.commands || []
  const savedServerIds = new Set(savedSteps.map((step) => String(step.server_id || project?.server_id || '')))
  const savedWorkingDirectories = new Set(savedSteps.map((step) => String(step.working_directory || project?.working_directory || '')))
  const conversionBlockedReason = !savedSteps.length
    ? 'Add and save at least one step before changing project mode.'
    : configurationDirty
      ? 'Save your edits before changing project mode.'
      : savedServerIds.size !== 1
        ? 'Every saved step must target the same server.'
        : savedWorkingDirectories.size !== 1
          ? 'Every saved step must use the same working directory.'
          : ''

  if (!canEditExisting || (!isAdmin && !editing)) {
    return <div className="server-page-frame command-center">
      <div className="command-empty-state"><h2>Command project unavailable</h2><button className="secondary-button" type="button" onClick={() => onNavigate?.('/commands')}><ArrowLeft size={15} />Back to commands</button></div>
    </div>
  }

  return <div className="server-page-frame command-center command-project-setup-page">
    <section className="page-heading">
      <div><h1>{editing ? 'Edit multi-server commands' : 'New multi-server commands'}</h1><p className="muted">Each step runs on its selected server, in order.</p></div>
      <div className="command-heading-actions">
        {editing && isAdmin && <button className="secondary-button compact" type="button" onClick={() => setPendingConversion(true)} disabled={saving || converting || Boolean(conversionBlockedReason)} title={conversionBlockedReason || 'Convert this project to single-server mode.'} aria-describedby={conversionBlockedReason ? 'command-mode-conversion-hint' : undefined}><ArrowLeftRight size={14} />Convert to single-server</button>}
        <button className="secondary-button" type="button" onClick={() => onNavigate?.('/commands')}><ArrowLeft size={16} />Back to commands</button>
      </div>
    </section>
    {editing && isAdmin && conversionBlockedReason && <p className="command-mode-conversion-hint" id="command-mode-conversion-hint" role="status">{conversionBlockedReason}</p>}

    {loading ? <LoadingState className="command-empty-state" spinnerSize={20}>Loading multi-server command setup</LoadingState>
      : loadError ? <div className="command-empty-state"><div className="command-form-actions"><button className="secondary-button" type="button" onClick={() => void loadPage()}><RotateCw size={15} />Retry</button><button className="secondary-button" type="button" onClick={() => onNavigate?.('/commands')}><ArrowLeft size={15} />Back to commands</button></div></div>
        : <section className="command-project-form-card">
          <form className="command-project-form command-setup-form" onSubmit={saveProject} onChange={() => { if (editing) setConfigurationDirty(true) }}>
            <label>Project name<input type="text" required minLength="1" maxLength="160" value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} placeholder="e.g. Build and deploy image" /></label>
            <div className="command-server-field"><span className="command-form-label">Project tag <span className="optional">optional</span></span><CustomSelect value={form.tag_id} onChange={(tag_id) => { if (editing) setConfigurationDirty(true); setForm((current) => ({ ...current, tag_id })) }} options={[{ value: '', label: 'No tag' }, ...tags.map((tag) => ({ value: String(tag.id), label: tag.name }))]} ariaLabel="Choose a tag for this multi-server project" /></div>
            <label className="command-setup-description">Description<input type="text" maxLength="2000" value={form.description} onChange={(event) => setForm((current) => ({ ...current, description: event.target.value }))} placeholder="Optional" /></label>

            <section className="command-setup-commands command-setup-multi-commands" aria-labelledby="multi-command-steps-title">
              <div className="command-setup-heading"><div><h2 id="multi-command-steps-title">Steps <span>{steps.length}/50</span></h2><p>Execution stops when a step fails. Use <code>{'{{name}}'}</code> to request a value when running, or <code>{'\{{'}</code> for literal braces.</p></div>{isAdmin && <button className="secondary-button compact" type="button" onClick={addStep} disabled={steps.length >= 50}><Plus size={15} />Add step</button>}</div>
              {projectVariables.length > 0 && <p className="command-variable-project-note" role="status">This project uses {projectVariables.length} variable{projectVariables.length === 1 ? '' : 's'} ({projectVariables.map((name) => `{{${name}}}`).join(', ')}). Values are requested for manual runs; this project cannot be linked to Auto deployment.</p>}
              {serverOptions.length === 0 && <div className="command-server-empty"><p>Add a server before creating steps. SSH keys are checked when you run the project.</p><button className="secondary-button compact" type="button" onClick={() => onNavigate?.('/servers/new')}>Add a server</button></div>}
              <ol className="command-setup-list">
                {steps.map((step, index) => {
                  const variables = commandVariableNames(step.command_text)
                  return <li className="command-setup-step" key={step.rowKey}>
                  <header><span className="command-order-index">{String(index + 1).padStart(2, '0')}</span><strong>Step {index + 1}</strong><div className="command-setup-step-actions">
                    <button className="icon-button" type="button" aria-label={`Move step ${index + 1} up`} title="Move up" disabled={index === 0} onClick={() => moveStep(index, -1)}><ArrowUp size={15} /></button>
                    <button className="icon-button" type="button" aria-label={`Move step ${index + 1} down`} title="Move down" disabled={index === steps.length - 1} onClick={() => moveStep(index, 1)}><ArrowDown size={15} /></button>
                    {isAdmin && <button className="icon-button" type="button" aria-label={`Remove step ${index + 1}`} title="Remove step" disabled={steps.length === 1} onClick={() => removeStep(step.rowKey)}><X size={15} /></button>}
                  </div></header>
                  <div className="command-setup-fields command-setup-multi-fields">
                    <div className="command-server-field"><span className="command-form-label">Target server</span><CustomSelect value={step.server_id} onChange={(value) => updateStep(step.rowKey, 'server_id', value)} options={getStepServerOptions(step)} placeholder="Choose a server" ariaLabel={`Choose target server for step ${index + 1}`} disabled={!isAdmin} />{!isAdmin && <small>Only admins can change target servers.</small>}</div>
                    <label>Working directory<input type="text" required maxLength="2000" value={step.working_directory} onChange={(event) => updateStep(step.rowKey, 'working_directory', event.target.value)} placeholder="/srv/app" /><small>Absolute Linux path on this server.</small></label>
                    <label>Command name<input type="text" required maxLength="160" value={step.name} onChange={(event) => updateStep(step.rowKey, 'name', event.target.value)} placeholder="e.g. Build image" /></label>
                    <label>Timeout in seconds<input type="number" min="1" max="1200" required value={step.timeout_seconds} onChange={(event) => updateStep(step.rowKey, 'timeout_seconds', event.target.value)} /></label>
                    <label className="command-setup-shell">Shell command<input type="text" required maxLength="10000" spellCheck="false" value={step.command_text} onChange={(event) => updateStep(step.rowKey, 'command_text', event.target.value)} placeholder="docker build -t app:latest ." /></label>
                  </div>
                  <small className="command-template-help">{variables.length > 0 ? <>Requested at run time: {variables.map((name) => <code key={name}>{`{{${name}}}`}</code>)}</> : <>Insert a named value, for example <code>{'{{port}}'}</code>.</>}</small>
                </li>})}
              </ol>
            </section>

            <div className="command-form-actions"><button className="primary-button" type="submit" disabled={saving || !stepsReady || !form.name.trim() || serverOptions.length === 0}>{saving ? <><LoaderCircle className="server-spin" size={15} />Saving…</> : editing ? 'Save MSC' : 'Create MSC'}</button></div>
          </form>
        </section>}
    {pendingConversion && <ConfirmDialog title="Convert to single-server mode?" description="All saved steps use one server and one working directory. Their individual server settings will be cleared and the shared settings will be kept at project level. Save or discard any unsaved edits before continuing." confirmLabel={converting ? 'Converting…' : 'Convert project'} busy={converting} onCancel={() => setPendingConversion(false)} onConfirm={convertProjectMode} />}
  </div>
}
