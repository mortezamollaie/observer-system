import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { ArrowDown, ArrowLeft, ArrowLeftRight, ArrowUp, LoaderCircle, Plus, RotateCw, X } from 'lucide-react'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import { commandVariableNames, projectVariableNames } from './commandVariables.js'

const emptyProject = { server_id: '', tag_id: '', name: '', description: '', working_directory: '' }

function createCommand(rowKey) {
  return { rowKey, id: null, name: '', command_text: '', timeout_seconds: 1200 }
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

export default function CommandProjectFormPage({ isAdmin = false, canEditExisting = isAdmin, projectId = null, duplicateProjectId = null, onNavigate, onSessionExpired }) {
  const editing = projectId !== null
  const nextRowKey = useRef(1)
  const [servers, setServers] = useState([])
  const [tags, setTags] = useState([])
  const [pendingServerSetup, setPendingServerSetup] = useState(false)
  const [project, setProject] = useState(null)
  const [form, setForm] = useState(emptyProject)
  const [commands, setCommands] = useState(() => [createCommand('draft-0')])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [converting, setConverting] = useState(false)
  const [configurationDirty, setConfigurationDirty] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [pendingTagId, setPendingTagId] = useState(null)
  const [pendingConversion, setPendingConversion] = useState(false)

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
      if (!Array.isArray(serverData)) throw new Error('The server list response was invalid. Refresh and try again.')
      setServers(serverData)
      if (!Array.isArray(tagData)) throw new Error('The command tag list response was invalid. Refresh and try again.')
      setTags(tagData)
      if (editing) {
        if (!Array.isArray(projectData)) throw new Error('The command project list response was invalid. Refresh and try again.')
        const currentProject = projectData.find((item) => String(item.id) === String(projectId))
        if (!currentProject) throw new Error('This command project could not be found.')
        if (currentProject.project_type === 'MSC') throw new Error('Open this project from its MSC edit page.')
        setProject(currentProject)
        setForm({
          server_id: String(currentProject.server_id),
          tag_id: currentProject.tag_id ? String(currentProject.tag_id) : '',
          name: currentProject.name,
          description: currentProject.description || '',
          working_directory: currentProject.working_directory,
        })
        const savedCommands = (currentProject.commands || []).map((command) => ({
          id: command.id,
          name: command.name,
          command_text: command.command_text,
          timeout_seconds: command.timeout_seconds,
          rowKey: `command-${command.id}`,
        }))
        setCommands(savedCommands.length ? savedCommands : [createCommand(`draft-${nextRowKey.current++}`)])
      } else if (duplicateProjectId) {
        if (!Array.isArray(projectData)) throw new Error('The command project response was invalid. Refresh and try again.')
        const source = projectData.find((item) => String(item.id) === String(duplicateProjectId))
        if (!source || source.project_type === 'MSC') throw new Error('This single-server command project could not be found.')
        const sourceCommands = (source.commands || []).map((command) => ({
          ...createCommand(`draft-${nextRowKey.current++}`),
          name: command.name,
          command_text: command.command_text,
          timeout_seconds: command.timeout_seconds,
        }))
        setForm({
          server_id: serverData.some((server) => String(server.id) === String(source.server_id) && !server.is_archived) ? String(source.server_id) : '',
          tag_id: tagData.some((tag) => String(tag.id) === String(source.tag_id)) ? String(source.tag_id) : '',
          name: duplicateName(source.name),
          description: source.description || '',
          working_directory: source.working_directory || '',
        })
        setCommands(sourceCommands.length ? sourceCommands : [createCommand(`draft-${nextRowKey.current++}`)])
      }
    } catch (loadError) {
      setLoadError('failed')
      toast.error(loadError.message, { id: 'command-project-form-load-error' })
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { void loadPage() }, [projectId])

  useEffect(() => {
    try {
      setPendingServerSetup(Boolean(window.sessionStorage.getItem('observer-pending-server-setup')))
    } catch {
      setPendingServerSetup(false)
    }
  }, [])

  function updateProject(field, value) {
    if (editing) setConfigurationDirty(true)
    setForm((current) => ({ ...current, [field]: value }))
  }

  function requestTagChange(tagId) {
    if (tagId !== (form.tag_id || '')) setPendingTagId(tagId)
  }

  function confirmTagChange() {
    updateProject('tag_id', pendingTagId)
    setPendingTagId(null)
  }

  function updateCommand(rowKey, field, value) {
    if (editing) setConfigurationDirty(true)
    setCommands((current) => current.map((command) => command.rowKey === rowKey ? { ...command, [field]: value } : command))
  }

  function addCommand() {
    if (commands.length >= 50) return
    if (editing) setConfigurationDirty(true)
    setCommands((current) => [...current, createCommand(`draft-${nextRowKey.current++}`)])
  }

  function removeCommand(rowKey) {
    if (editing && commands.length > 1) setConfigurationDirty(true)
    setCommands((current) => current.length > 1 ? current.filter((command) => command.rowKey !== rowKey) : current)
  }

  function moveCommand(index, offset) {
    const target = index + offset
    if (target < 0 || target >= commands.length) return
    if (editing) setConfigurationDirty(true)
    setCommands((current) => {
      const next = [...current]
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  async function saveConfiguration(event) {
    event.preventDefault()
    setSaving(true)
    const creationFolder = new URLSearchParams(window.location.search).get('folder')
    const payload = {
      ...(!editing && creationFolder ? { folder_id: Number(creationFolder) } : {}),
      name: form.name.trim(),
      description: form.description.trim(),
      working_directory: form.working_directory.trim(),
      tag_id: form.tag_id ? Number(form.tag_id) : null,
      commands: commands.map(({ rowKey, id, name, command_text, timeout_seconds }) => ({
        ...(editing && id ? { id } : {}),
        name: name.trim(),
        command_text: command_text.trim(),
        timeout_seconds: Number(timeout_seconds),
      })),
    }
    if (!editing || Number(form.server_id) !== Number(project?.server_id)) payload.server_id = Number(form.server_id)

    try {
      await request(
        editing ? `/api/v1/command-projects/${projectId}/configuration` : '/api/v1/command-projects',
        { method: editing ? 'PUT' : 'POST', body: JSON.stringify(payload) },
      )
      toast.success(editing ? 'Command project updated.' : 'Command project created.')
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
        body: JSON.stringify({ target_type: 'MSC' }),
      })
      toast.success('Converted to multi-server mode.')
      setPendingConversion(false)
      onNavigate?.(`/commands/multi-server/${projectId}/edit`)
    } catch (convertError) {
      toast.error(convertError.message)
    } finally {
      setConverting(false)
    }
  }

  const serverOptions = servers.filter((server) => (
    !server.is_archived || (editing && String(server.id) === form.server_id)
  )).map((server) => ({
    value: String(server.id),
    label: server.name,
    detail: `${server.is_archived ? 'Archived · ' : ''}${server.address}${server.ssh_key_configured ? '' : ' · SSH key missing'}`,
    disabled: Boolean(server.is_archived),
  }))
  const projectVariables = projectVariableNames(commands)
  const conversionBlockedReason = !project?.commands?.length
    ? 'Add and save at least one command before changing project mode.'
    : configurationDirty
      ? 'Save your edits before changing project mode.'
      : ''

  if (!canEditExisting || (!isAdmin && !editing)) {
    return <div className="server-page-frame command-center">
      <div className="command-empty-state"><h2>Command project unavailable</h2><p>You do not have access to this command project.</p><button className="secondary-button" type="button" onClick={() => onNavigate?.('/commands')}><ArrowLeft size={15} />Back to commands</button></div>
    </div>
  }

  return <div className="server-page-frame command-center command-project-setup-page">
    <section className="page-heading">
      <div><h1>{editing ? 'Edit command project' : 'New command project'}</h1><p className="muted">Set the server context, then define every step in the order it should run.</p></div>
      <div className="command-heading-actions">
        {editing && isAdmin && <button className="secondary-button compact" type="button" onClick={() => setPendingConversion(true)} disabled={saving || converting || Boolean(conversionBlockedReason)} title={conversionBlockedReason || 'Convert this project to multi-server mode.'} aria-describedby={conversionBlockedReason ? 'command-mode-conversion-hint' : undefined}><ArrowLeftRight size={14} />Convert to multi-server</button>}
        <button className="secondary-button" type="button" onClick={() => onNavigate?.('/commands')}><ArrowLeft size={16} />Back to commands</button>
      </div>
    </section>
    {editing && isAdmin && conversionBlockedReason && <p className="command-mode-conversion-hint" id="command-mode-conversion-hint" role="status">{conversionBlockedReason}</p>}

    {loading ? <LoadingState className="command-empty-state" spinnerSize={20}>Loading command setup</LoadingState>
      : loadError ? <div className="command-empty-state"><div className="command-form-actions"><button className="secondary-button" type="button" onClick={() => void loadPage()}><RotateCw size={15} />Retry</button><button className="secondary-button" type="button" onClick={() => onNavigate?.('/commands')}><ArrowLeft size={15} />Back to commands</button></div></div>
        : <section className="command-project-form-card">
          <form className="command-project-form command-setup-form" onSubmit={saveConfiguration} onChange={() => { if (editing) setConfigurationDirty(true) }}>
            {!editing
              ? <div className="command-server-field"><span className="command-form-label">Server</span>{serverOptions.length > 0
                ? <CustomSelect value={form.server_id} onChange={(value) => updateProject('server_id', value)} options={serverOptions} placeholder="Choose a server" ariaLabel="Choose server for command project" />
                : <div className="command-server-empty" role="status"><p>No available servers. Finish SSH setup or add a server before creating this project.</p><div className="command-server-empty-actions"><button className="text-button" type="button" onClick={() => void loadPage()}><RotateCw size={14} />Refresh list</button><button className="secondary-button compact" type="button" onClick={() => onNavigate?.('/servers/new')}>{pendingServerSetup ? 'Continue SSH setup' : 'Add a server'}</button></div></div>}
              </div>
              : <div className="command-server-field"><span className="command-form-label">Server</span><CustomSelect value={form.server_id} onChange={(value) => updateProject('server_id', value)} options={serverOptions} placeholder="Choose a server" ariaLabel="Choose server for command project" disabled={!isAdmin} />{!isAdmin && <small>Only admins can change the target server.</small>}</div>}

            <div className="command-server-field"><span className="command-form-label">Project tag <span className="optional">optional</span></span><CustomSelect value={form.tag_id} onChange={requestTagChange} options={[{ value: '', label: 'No tag' }, ...tags.map((tag) => ({ value: String(tag.id), label: tag.name }))]} ariaLabel="Choose a tag for this command project" /></div>

            <label>Project name<input type="text" required minLength="1" maxLength="160" value={form.name} onChange={(event) => updateProject('name', event.target.value)} placeholder="e.g. Production deployment" /></label>
            <label>Working directory<input type="text" required maxLength="2000" value={form.working_directory} onChange={(event) => updateProject('working_directory', event.target.value)} placeholder="/srv/app" /><small>Commands run from this absolute Linux path.</small></label>
            <label className="command-setup-description">Description<input type="text" maxLength="2000" value={form.description} onChange={(event) => updateProject('description', event.target.value)} placeholder="What this command sequence does" /></label>

            <section className="command-setup-commands" aria-labelledby="command-setup-title">
              <div className="command-setup-heading"><div><h2 id="command-setup-title">Commands <span>{commands.length}/50</span></h2><p>Steps run in order and stop if one fails. Use <code>{'{{name}}'}</code> to request a value when running, or <code>{'\{{'}</code> for literal braces.</p></div>{isAdmin && <button className="secondary-button compact" type="button" onClick={addCommand} disabled={commands.length >= 50}><Plus size={15} />Add command</button>}</div>
              {projectVariables.length > 0 && <p className="command-variable-project-note" role="status">This project uses {projectVariables.length} variable{projectVariables.length === 1 ? '' : 's'} ({projectVariables.map((name) => `{{${name}}}`).join(', ')}). Values are requested for manual runs; this project cannot be linked to Auto deployment.</p>}
              <ol className="command-setup-list">
                {commands.map((command, index) => {
                  const variables = commandVariableNames(command.command_text)
                  return <li className="command-setup-step" key={command.rowKey}>
                  <header><span className="command-order-index">{String(index + 1).padStart(2, '0')}</span><strong>Step {index + 1}</strong><div className="command-setup-step-actions">
                    <button className="icon-button" type="button" aria-label={`Move step ${index + 1} up`} title="Move up" disabled={index === 0} onClick={() => moveCommand(index, -1)}><ArrowUp size={15} /></button>
                    <button className="icon-button" type="button" aria-label={`Move step ${index + 1} down`} title="Move down" disabled={index === commands.length - 1} onClick={() => moveCommand(index, 1)}><ArrowDown size={15} /></button>
                    {isAdmin && <button className="icon-button" type="button" aria-label={`Remove step ${index + 1}`} title="Remove command" disabled={commands.length === 1} onClick={() => removeCommand(command.rowKey)}><X size={15} /></button>}
                  </div></header>
                  <div className="command-setup-fields">
                    <label>Command name<input type="text" required maxLength="160" value={command.name} onChange={(event) => updateCommand(command.rowKey, 'name', event.target.value)} placeholder="e.g. Pull latest code" /></label>
                    <label>Timeout in seconds<input type="number" min="1" max="1200" required value={command.timeout_seconds} onChange={(event) => updateCommand(command.rowKey, 'timeout_seconds', event.target.value)} /></label>
                    <label className="command-setup-shell">Shell command<input type="text" required maxLength="10000" spellCheck="false" value={command.command_text} onChange={(event) => updateCommand(command.rowKey, 'command_text', event.target.value)} placeholder="git pull origin main" /></label>
                  </div>
                  <small className="command-template-help">{variables.length > 0 ? <>Requested at run time: {variables.map((name) => <code key={name}>{`{{${name}}}`}</code>)}</> : <>Insert a named value, for example <code>{'{{port}}'}</code>.</>}</small>
                </li>})}
              </ol>
            </section>

            <div className="command-form-actions"><button className="primary-button" type="submit" disabled={saving || commands.length === 0 || !form.server_id}>{saving ? <><LoaderCircle className="server-spin" size={15} />Saving…</> : editing ? 'Save project and commands' : 'Create project and commands'}</button></div>
          </form>
        </section>}
    {pendingTagId !== null && <ConfirmDialog title={pendingTagId ? `Apply ${tags.find((tag) => String(tag.id) === pendingTagId)?.name || 'tag'}?` : 'Remove the project tag?'} description={pendingTagId ? 'This tag will group the whole command project and make it available in Command Center filters.' : 'This command project will no longer appear under its current tag.'} confirmLabel={pendingTagId ? 'Apply tag' : 'Remove tag'} onCancel={() => setPendingTagId(null)} onConfirm={confirmTagChange} />}
    {pendingConversion && <ConfirmDialog title="Convert to multi-server mode?" description="The saved commands will become steps on the project’s current server and working directory. After conversion, you can assign different servers to individual steps. Save or discard any unsaved edits before continuing." confirmLabel={converting ? 'Converting…' : 'Convert project'} busy={converting} onCancel={() => setPendingConversion(false)} onConfirm={convertProjectMode} />}
  </div>
}
