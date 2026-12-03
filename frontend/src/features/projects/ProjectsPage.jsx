import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ExternalLink, GitBranch, PanelsTopLeft, Pencil, Plus, Server, Trash2, Upload } from 'lucide-react'
import toast from 'react-hot-toast'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import { FolderDialog } from '../backup-console/CommandFolders.jsx'
import '../backup-console/CommandFolders.css'
import './ProjectsPage.css'

function ProjectLogo({ project, variant = 'tile', alt = '' }) {
  if (project.logo_url) return <img className={`reference-project-logo reference-project-logo-${variant}`} src={project.logo_url} alt={alt} />
  return <span className={`reference-project-logo-placeholder reference-project-logo-placeholder-${variant}`} role={alt ? 'img' : undefined} aria-label={alt ? `${project.name} logo placeholder` : undefined} aria-hidden={alt ? undefined : 'true'}><PanelsTopLeft size={variant === 'detail' ? 36 : 28} strokeWidth={1.7} /></span>
}

export default function ProjectsPage({ onSessionExpired, onNavigate, mode = 'list', projectId = null }) {
  const [projects, setProjects] = useState([])
  const [sources, setSources] = useState([])
  const [servers, setServers] = useState([])
  const selectedId = projectId ? Number(projectId) : null
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const isForm = mode === 'new' || mode === 'edit'
  const [form, setForm] = useState(mode === 'new' ? { name: '', description: '', logo_base64: null, preview: '' } : null)
  const [saving, setSaving] = useState(false)
  const [reading, setReading] = useState(false)
  const [error, setError] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [sourceEditor, setSourceEditor] = useState(null)
  const [sourceToDelete, setSourceToDelete] = useState(null)
  const [sourceForm, setSourceForm] = useState(null)
  const [sourceSaving, setSourceSaving] = useState(false)
  const [sourceError, setSourceError] = useState('')
  const readVersion = useRef(0)
  const selected = projects.find((item) => item.id === selectedId)
  const editing = mode === 'edit' ? selected : null
  const sourceLocationReady = sourceForm?.location_type === 'server'
    ? Boolean(sourceForm.server_id)
    : sourceForm?.location_type === 'external'
      ? Boolean(sourceForm.external_title.trim() && sourceForm.external_ip.trim())
      : Boolean(sourceForm?.location_text.trim())
  async function request(path = '', options = {}) {
    const url = path.startsWith('/api/v1/') ? path : `/api/v1/reference-projects${path}`
    const response = await fetch(url, { ...options, headers: { 'Content-Type': 'application/json' } })
    const data = await response.json().catch(() => ({}))
    if (response.status === 401) onSessionExpired?.()
    if (!response.ok) throw new Error(typeof data.detail === 'string' ? data.detail : 'Could not save project. Check the fields and try again.')
    return data
  }
  async function load(signal) {
    setLoading(true)
    setFailed(false)
    try {
      const data = await request('', { signal })
      if (!signal?.aborted) {
        setProjects(data)
        if (mode === 'edit') {
          const project = data.find((item) => item.id === selectedId)
          if (project) setForm({ name: project.name, description: project.description, logo_base64: null, preview: project.logo_url })
        }
        if (mode === 'detail' && selectedId && data.some((project) => project.id === selectedId)) {
          const [sourceData, serverData] = await Promise.all([
            request(`/${selectedId}/sources`, { signal }),
            request('/api/v1/servers', { signal }),
          ])
          if (!signal?.aborted) { setSources(sourceData); setServers(serverData) }
        }
      }
    }
    catch (error) { if (!signal?.aborted) { setFailed(true); toast.error(error.message) } }
    finally { if (!signal?.aborted) setLoading(false) }
  }
  useEffect(() => { const controller = new AbortController(); void load(controller.signal); return () => controller.abort() }, [])
  function openForm(project = null) { onNavigate(project ? `/projects/${project.id}/edit` : '/projects/new') }
  function closeForm() { onNavigate(editing ? `/projects/${editing.id}` : '/projects') }
  useEffect(() => () => { readVersion.current++ }, [])
  async function chooseLogo(event) {
    const file = event.target.files?.[0]
    if (!file) return
    const version = ++readVersion.current
    setError('')
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type) || file.size > 2 * 1024 * 1024) {
      setError('Choose a PNG, JPEG or WebP logo up to 2 MB.')
      setReading(false)
      event.target.value = ''
      return
    }
    setReading(true)
    try {
      const preview = await new Promise((resolve, reject) => { const reader = new FileReader(); reader.onload = () => resolve(reader.result); reader.onerror = reject; reader.readAsDataURL(file) })
      if (version === readVersion.current) setForm((current) => current && ({ ...current, logo_base64: preview.split(',')[1], preview }))
    } catch { if (version === readVersion.current) setError('The logo could not be read. Choose the file again.') }
    finally { if (version === readVersion.current) setReading(false) }
  }
  async function save(event) {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      const project = await request(editing ? `/${editing.id}` : '', { method: editing ? 'PUT' : 'POST', body: JSON.stringify({ name: form.name.trim(), description: form.description, logo_base64: form.logo_base64 }) })
      setProjects((current) => [...current.filter((item) => item.id !== project.id), project].sort((a, b) => a.name.localeCompare(b.name)))
      onNavigate(`/projects/${project.id}`)
      toast.success(editing ? 'Project updated.' : 'Project created.')
    } catch (error) { setError(error.message) }
    finally { setSaving(false) }
  }
  async function remove(event) {
    event.preventDefault()
    setSaving(true)
    setError('')
    try {
      await request(`/${selected.id}`, { method: 'DELETE' })
      setProjects((current) => current.filter((item) => item.id !== selected.id))
      onNavigate('/projects')
      setDeleting(false)
      toast.success('Project deleted.')
    } catch (error) { setError(error.message) }
    finally { setSaving(false) }
  }
  function openSourceEditor(source = null) {
    setSourceError('')
    setSourceForm(source ? {
      id: source.id, name: source.name, domain: source.domain || '', location_type: source.location_type || 'server',
      server_id: source.server_id ? String(source.server_id) : '', external_title: source.external_title || '',
      external_ip: source.external_ip || '', location_text: source.location_text || '', repository_url: source.repository_url || '',
      port: source.port == null ? '' : String(source.port),
    } : { name: '', domain: '', location_type: 'server', server_id: '', external_title: '', external_ip: '', location_text: '', repository_url: '', port: '' })
    setSourceEditor(true)
  }
  async function saveSource(event) {
    event.preventDefault()
    setSourceSaving(true)
    setSourceError('')
    try {
      const { id, ...formValues } = sourceForm
      const payload = {
        name: formValues.name.trim(), domain: formValues.domain.trim() || null, location_type: formValues.location_type,
        server_id: formValues.location_type === 'server' ? Number(formValues.server_id) : null,
        external_title: formValues.location_type === 'external' ? formValues.external_title.trim() : null,
        external_ip: formValues.location_type === 'external' ? formValues.external_ip.trim() : null,
        location_text: formValues.location_type === 'other' ? formValues.location_text.trim() : null,
        repository_url: formValues.repository_url.trim() || null,
        port: formValues.port === '' ? null : Number(formValues.port),
      }
      const source = await request(`/${selected.id}/sources${id ? `/${id}` : ''}`, { method: id ? 'PUT' : 'POST', body: JSON.stringify(payload) })
      setSources((current) => [...current.filter((item) => item.id !== source.id), source].sort((a, b) => a.name.localeCompare(b.name) || a.id - b.id))
      if (!id) setProjects((current) => current.map((project) => project.id === selected.id ? { ...project, source_count: (project.source_count || 0) + 1 } : project))
      setSourceEditor(false)
      toast.success(id ? 'Project source updated.' : 'Project source added.')
    } catch (error) { setSourceError(error.message) }
    finally { setSourceSaving(false) }
  }
  async function removeSource(event) {
    event.preventDefault()
    setSourceSaving(true)
    setSourceError('')
    try {
      await request(`/${selected.id}/sources/${sourceToDelete.id}`, { method: 'DELETE' })
      setSources((current) => current.filter((source) => source.id !== sourceToDelete.id))
      setProjects((current) => current.map((project) => project.id === selected.id ? { ...project, source_count: Math.max(0, (project.source_count || 0) - 1) } : project))
      setSourceToDelete(null)
      toast.success('Project source deleted.')
    } catch (error) { setSourceError(error.message) }
    finally { setSourceSaving(false) }
  }
  return <div className="server-page-frame reference-projects command-center">
    <section className="page-heading"><h1>{isForm ? (mode === 'edit' ? 'Edit project' : 'New project') : selected ? selected.name : 'Projects'}</h1>{(selected || isForm) && <div className="reference-project-heading-actions">{selected && !isForm && <><button className="secondary-button compact" onClick={() => openForm(selected)}><Pencil size={15} />Edit project</button><button className="secondary-button compact reference-project-delete" onClick={() => { setError(''); setDeleting(true) }}><Trash2 size={15} />Delete project</button></>}<button className="secondary-button compact" disabled={saving} onClick={() => onNavigate('/projects')}><ArrowLeft size={15} />All projects</button></div>}</section>
    {loading ? <LoadingState className="command-empty-state" spinnerSize={20}>Loading projects</LoadingState> : failed ? <button className="secondary-button" onClick={() => load()}>Retry loading projects</button> : selectedId && !selected ? <div className="reference-project-detail"><p>Project not found.</p><button className="secondary-button" onClick={() => onNavigate('/projects')}>All projects</button></div> : isForm ? null : selected ? <article className="reference-project-detail">
      <div className="reference-project-identity"><ProjectLogo project={selected} variant="detail" alt={`${selected.name} logo`} /><div><h2>{selected.name}</h2><p>Project reference</p></div></div>
      <div className="reference-project-description">{selected.description || 'No description yet.'}</div>
      <section className="reference-project-sources" aria-labelledby="reference-project-sources-title">
        <div className="reference-project-sources-heading"><div><h3 id="reference-project-sources-title">Project sources</h3><p>Track where each source is hosted.</p></div><button className="secondary-button compact" onClick={() => openSourceEditor()}><Plus size={15} />Add source</button></div>
        {sources.length === 0 ? <p className="reference-project-sources-empty">No sources added yet.</p> : <div className="reference-project-sources-list">{sources.map((source) => <article className="reference-project-source" key={source.id}>
          <div className="reference-project-source-icon"><Server size={17} /></div><div className="reference-project-source-info"><strong>{source.name}</strong><span>{source.domain || 'No domain'}</span><small>{source.location_type === 'external' ? `${source.external_title} · ${source.external_ip}` : source.location_type === 'other' ? source.location_text : source.server_name || 'Server unavailable'}{source.port ? ` · Port ${source.port}` : ''}</small>{source.repository_url && <a className="reference-project-source-repository" href={source.repository_url} target="_blank" rel="noreferrer" title={source.repository_url}><GitBranch size={13} /><span>GitHub repository</span><ExternalLink size={12} /></a>}</div>
          <div className="reference-project-source-actions"><button className="icon-button" aria-label={`Edit ${source.name}`} title="Edit source" onClick={() => openSourceEditor(source)}><Pencil size={15} /></button><button className="icon-button" aria-label={`Delete ${source.name}`} title="Delete source" onClick={() => { setSourceError(''); setSourceToDelete(source) }}><Trash2 size={15} /></button></div>
        </article>)}</div>}
      </section>
    </article> : <section className="reference-project-grid" aria-label="Project directory">
      {projects.map((project) => <button key={project.id} className="reference-project-tile" onClick={() => onNavigate(`/projects/${project.id}`)}><ProjectLogo project={project} /><strong>{project.name}</strong><span className="reference-project-description-preview">{project.description || 'No description yet.'}</span><span className="reference-project-source-count"><Server size={13} />{project.source_count || 0} {project.source_count === 1 ? 'source' : 'sources'}</span></button>)}
      <button className="reference-project-tile reference-project-create" onClick={() => openForm()}><Plus size={36} /><strong>New project</strong><span>Add project information</span></button>
    </section>}
    {isForm && !loading && !failed && form && <section className="reference-project-form-panel" aria-label={editing ? 'Edit project' : 'New project'}>
      <form className="reference-project-form" onSubmit={save}>
        <label htmlFor="reference-project-name">Project name<input id="reference-project-name" autoFocus required maxLength={160} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
        <label htmlFor="reference-project-logo">Project logo (optional)<span className="reference-logo-upload">{form.preview ? <img src={form.preview} alt="Logo preview" /> : <Upload size={24} />}<span>PNG, JPEG or WebP · up to 2 MB</span></span><input id="reference-project-logo" type="file" accept="image/png,image/jpeg,image/webp" onChange={chooseLogo} /></label>
        <label htmlFor="reference-project-description">Description<textarea id="reference-project-description" rows={6} maxLength={20000} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} /></label>
        {error && <p className="command-folder-error" role="alert">{error}</p>}
        <div className="modal-actions"><button type="button" className="secondary-button" disabled={saving} onClick={closeForm}>Cancel</button><button className="primary-button" disabled={saving || reading || !form.name.trim()}>{saving ? 'Saving…' : 'Save project'}</button></div>
      </form>
    </section>}
    {deleting && <FolderDialog title={`Delete ${selected.name}?`} busy={saving} onClose={() => setDeleting(false)}><p>This removes its reference information and logo permanently.</p><form onSubmit={remove}>{error && <p className="command-folder-error" role="alert">{error}</p>}<div className="modal-actions"><button className="secondary-button" type="button" disabled={saving} onClick={() => setDeleting(false)}>Cancel</button><button className="primary-button command-folder-confirm-delete" disabled={saving}>{saving ? 'Deleting…' : 'Delete project'}</button></div></form></FolderDialog>}
    {sourceEditor && sourceForm && <FolderDialog title={sourceForm.id ? 'Edit project source' : 'Add project source'} busy={sourceSaving} onClose={() => setSourceEditor(false)}><form className="reference-project-source-form" onSubmit={saveSource}>
      <label>Source name<input autoFocus required maxLength={120} value={sourceForm.name} placeholder="Backend" onChange={(event) => setSourceForm((current) => ({ ...current, name: event.target.value }))} /></label>
      <label>Domain (optional)<input maxLength={253} value={sourceForm.domain} placeholder="api.example.com" onChange={(event) => setSourceForm((current) => ({ ...current, domain: event.target.value }))} /></label>
      <label>Hosting location<CustomSelect value={sourceForm.location_type} onChange={(location_type) => setSourceForm((current) => ({ ...current, location_type }))} options={[{ value: 'server', label: 'Observer server' }, { value: 'external', label: 'External server' }, { value: 'other', label: 'Other location' }]} ariaLabel="Hosting location type" /></label>
      {sourceForm.location_type === 'server' && <><label>Server<CustomSelect value={sourceForm.server_id} onChange={(server_id) => setSourceForm((current) => ({ ...current, server_id }))} options={servers.map((server) => ({ value: String(server.id), label: server.name, detail: server.address }))} placeholder="Choose a server" ariaLabel="Source server" /></label>{servers.length === 0 && <p className="reference-project-sources-empty">No available servers. Add a server before creating a source.</p>}</>}
      {sourceForm.location_type === 'external' && <><label>Server title<input required maxLength={160} value={sourceForm.external_title} placeholder="Production VPS" onChange={(event) => setSourceForm((current) => ({ ...current, external_title: event.target.value }))} /></label><label>IP address<input required maxLength={45} value={sourceForm.external_ip} placeholder="203.0.113.10" onChange={(event) => setSourceForm((current) => ({ ...current, external_ip: event.target.value }))} /></label></>}
      {sourceForm.location_type === 'other' && <label>Location<input required maxLength={200} value={sourceForm.location_text} placeholder="Cloudflare" onChange={(event) => setSourceForm((current) => ({ ...current, location_text: event.target.value }))} /></label>}
      <label>GitHub repository (optional)<input type="url" maxLength={500} value={sourceForm.repository_url} placeholder="https://github.com/owner/repository" onChange={(event) => setSourceForm((current) => ({ ...current, repository_url: event.target.value }))} /></label>
      <label>Port (optional)<input type="number" min="1" max="65535" step="1" value={sourceForm.port} placeholder="8080" onChange={(event) => setSourceForm((current) => ({ ...current, port: event.target.value }))} /></label>
      {sourceError && <p className="command-folder-error" role="alert">{sourceError}</p>}
      <div className="modal-actions"><button className="secondary-button" type="button" disabled={sourceSaving} onClick={() => setSourceEditor(false)}>Cancel</button><button className="primary-button" disabled={sourceSaving || !sourceForm.name.trim() || !sourceLocationReady}>{sourceSaving ? 'Saving…' : 'Save source'}</button></div>
    </form></FolderDialog>}
    {sourceToDelete && <FolderDialog title={`Delete ${sourceToDelete.name}?`} busy={sourceSaving} onClose={() => setSourceToDelete(null)}><p>This removes the source information from this project.</p><form onSubmit={removeSource}>{sourceError && <p className="command-folder-error" role="alert">{sourceError}</p>}<div className="modal-actions"><button className="secondary-button" type="button" disabled={sourceSaving} onClick={() => setSourceToDelete(null)}>Cancel</button><button className="primary-button command-folder-confirm-delete" disabled={sourceSaving}>{sourceSaving ? 'Deleting…' : 'Delete source'}</button></div></form></FolderDialog>}
  </div>
}
