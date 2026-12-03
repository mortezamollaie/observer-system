import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Check, Clipboard, GitBranch, KeyRound, Rocket, RotateCw, Save } from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import { LoadingSpinner, LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import './AutoDeploymentPage.css'

const EMPTY_FORM = {
  name: '',
  provider: 'github',
  repository_url: '',
  branch: 'main',
  trigger_event: 'push',
  command_project_id: '',
  command_id: '',
  is_active: true,
}

function errorMessage(payload) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return 'The request could not be completed.'
}

function statusLabel(status) {
  return ({ queued: 'Queued', running: 'Running', success: 'Succeeded', failed: 'Failed', ignored: 'Ignored' })[status] || status || 'Unknown'
}

export default function AutoDeploymentFormPage({ isAdmin = true, projectId = null, onNavigate, onSessionExpired }) {
  const editing = projectId !== null
  const [form, setForm] = useState(EMPTY_FORM)
  const [commandProjects, setCommandProjects] = useState([])
  const [project, setProject] = useState(null)
  const [deliveries, setDeliveries] = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [rotating, setRotating] = useState(false)
  const [connectionSecret, setConnectionSecret] = useState('')
  const [createdProject, setCreatedProject] = useState(null)
  const [copied, setCopied] = useState('')

  async function request(path, options = {}) {
    const response = await fetch(path, {
      credentials: 'include',
      cache: 'no-store',
      ...options,
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
    })
    const payload = await response.json().catch(() => ({}))
    if (response.status === 401) {
      onSessionExpired()
      throw new Error('Your session expired. Sign in again to continue.')
    }
    if (!response.ok) throw new Error(errorMessage(payload))
    return payload
  }

  async function loadPage(signal) {
    setLoading(true)
    try {
      const optionsPath = editing
        ? `/api/v1/auto-deploy/options/command-projects?deployment_id=${projectId}`
        : '/api/v1/auto-deploy/options/command-projects'
      const optionsPromise = isAdmin ? request(optionsPath, { signal }) : Promise.resolve([])
      const projectPromise = editing ? request(`/api/v1/auto-deploy/${projectId}`, { signal }) : Promise.resolve(null)
      const [options, currentProject] = await Promise.all([optionsPromise, projectPromise])
      if (!Array.isArray(options)) throw new Error('The command-project list response was invalid.')
      setCommandProjects(options)
      if (currentProject) {
        setProject(currentProject)
        setForm({
          name: currentProject.name,
          provider: currentProject.provider,
          repository_url: currentProject.repository_url,
          branch: currentProject.branch,
          trigger_event: currentProject.trigger_event,
          command_project_id: String(currentProject.command_project_id),
          command_id: currentProject.command_id ? String(currentProject.command_id) : '',
          is_active: currentProject.is_active,
        })
        const recent = await request(`/api/v1/auto-deploy/${projectId}/deliveries?limit=10`, { signal })
        setDeliveries(Array.isArray(recent) ? recent : [])
      }
    } catch (loadError) {
      if (!signal?.aborted) toast.error(loadError.message)
    } finally {
      if (!signal?.aborted) setLoading(false)
    }
  }

  useEffect(() => {
    const controller = new AbortController()
    void loadPage(controller.signal)
    return () => controller.abort()
  }, [projectId])

  const selectedCommandProject = useMemo(
    () => commandProjects.find((item) => String(item.id) === form.command_project_id),
    [commandProjects, form.command_project_id],
  )

  const webhookUrl = useMemo(() => {
    const selected = createdProject || project
    if (!selected?.webhook_path || typeof window === 'undefined') return ''
    return new URL(selected.webhook_path, window.location.origin).toString()
  }, [createdProject, project])

  function setField(name, value) {
    setForm((current) => ({ ...current, [name]: value }))
  }

  async function save(event) {
    event.preventDefault()
    if (!form.command_project_id) {
      toast.error('Select a saved command project to run.')
      return
    }
    setSaving(true)
    const payload = {
      ...form,
      command_project_id: Number(form.command_project_id),
      command_id: form.command_id ? Number(form.command_id) : null,
    }
    try {
      if (editing) {
        const updated = await request(`/api/v1/auto-deploy/${projectId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        })
        setProject(updated)
        setForm((current) => ({ ...current, is_active: updated.is_active }))
        toast.success('Deployment updated.')
      } else {
        const created = await request('/api/v1/auto-deploy', {
          method: 'POST',
          body: JSON.stringify(payload),
        })
        setCreatedProject(created)
        setConnectionSecret(created.webhook_secret)
      }
    } catch (saveError) {
      toast.error(saveError.message)
    } finally {
      setSaving(false)
    }
  }

  async function rotateSecret() {
    if (!window.confirm('The current Git provider secret will stop working immediately. Continue?')) return
    setRotating(true)
    try {
      const result = await request(`/api/v1/auto-deploy/${projectId}/rotate-secret`, { method: 'POST' })
      setProject(result.project)
      setConnectionSecret(result.webhook_secret)
    } catch (rotateError) {
      toast.error(rotateError.message)
    } finally {
      setRotating(false)
    }
  }

  async function copyValue(value, key) {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(key)
      window.setTimeout(() => setCopied(''), 1800)
    } catch {
      toast.error('Clipboard access is unavailable. Select and copy the value manually.')
    }
  }

  if (loading) return <div className="server-page-frame command-center auto-deploy-page"><LoadingState className="command-empty-state" spinnerSize={20}>Loading deployment project</LoadingState></div>

  if (editing && !project) return <div className="server-page-frame command-center auto-deploy-page">
    <header className="page-heading">
      <h1>Project unavailable</h1>
      <div className="command-heading-actions"><button className="secondary-button compact" type="button" onClick={() => void loadPage()}><RotateCw size={14} />Retry</button><button className="secondary-button compact" type="button" onClick={() => onNavigate('/auto-deploy')}><ArrowLeft size={14} />Back to deployments</button></div>
    </header>
  </div>

  if (createdProject) return <div className="server-page-frame command-center auto-deploy-page">
    <header className="page-heading">
      <h1>Deployment created</h1>
      <div className="command-heading-actions"><button className="secondary-button compact" type="button" onClick={() => onNavigate('/auto-deploy')}><ArrowLeft size={14} />Back to deployments</button></div>
    </header>
    <section className="auto-deploy-connection-panel">
      <div className="auto-deploy-section-title"><div><KeyRound size={16} /><h2>{createdProject.name}</h2></div></div>
      <ConnectionDetails webhookUrl={webhookUrl} secret={connectionSecret} copied={copied} onCopy={copyValue} />
    </section>
    <div className="auto-deploy-form-actions"><button className="primary-button" type="button" onClick={() => onNavigate(`/auto-deploy/${createdProject.id}/edit`)}>Open project</button></div>
  </div>

  return <div className="server-page-frame command-center auto-deploy-page">
    <header className="page-heading">
      <h1>{editing ? 'Edit deployment' : 'New deployment'}</h1>
      <div className="command-heading-actions"><button className="secondary-button compact" type="button" onClick={() => onNavigate('/auto-deploy')}><ArrowLeft size={14} />Back to deployments</button></div>
    </header>


    {editing && project && <section className="auto-deploy-connection-panel">
      <div className="auto-deploy-section-title"><div><KeyRound size={16} /><h2>Webhook connection</h2></div>
        {isAdmin && <button className="secondary-button compact" type="button" onClick={rotateSecret} disabled={rotating}>{rotating ? <LoadingSpinner size={14} /> : <RotateCw size={14} />}Rotate secret</button>}
      </div>
      <ConnectionDetails webhookUrl={webhookUrl} secret={connectionSecret} copied={copied} onCopy={copyValue} secretConfigured={project.webhook_secret_configured} />
    </section>}

    {connectionSecret && editing && <div className="auto-deploy-secret-notice" role="status">Update the webhook secret in your Git provider.</div>}

    <form className="auto-deploy-form" onSubmit={save}>
      <section className="auto-deploy-form-section">
        <div className="auto-deploy-section-title"><div><GitBranch size={16} /><h2>Repository trigger</h2></div></div>
        <div className="auto-deploy-form-grid">
          <label className="auto-deploy-field">Project name<input value={form.name} onChange={(event) => setField('name', event.target.value)} maxLength={160} required placeholder="Production deployment" /></label>
          <label className="auto-deploy-field">Git provider<CustomSelect value={form.provider} onChange={(value) => setField('provider', value)} options={[{ value: 'github', label: 'GitHub' }, { value: 'gitea', label: 'Gitea' }]} ariaLabel="Git provider" /></label>
          <label className="auto-deploy-field auto-deploy-field-wide">Repository URL<input type="url" value={form.repository_url} onChange={(event) => setField('repository_url', event.target.value)} required placeholder="https://github.com/owner/repository" /></label>
          <label className="auto-deploy-field">Branch<input value={form.branch} onChange={(event) => setField('branch', event.target.value)} required maxLength={255} placeholder="main" /></label>
          <label className="auto-deploy-field">Run when<CustomSelect value={form.trigger_event} onChange={(value) => setField('trigger_event', value)} options={[{ value: 'push', label: 'A push reaches this branch' }, { value: 'merge', label: 'A pull request is merged into this branch' }, { value: 'both', label: 'A push or a pull request is merged into this branch' }]} ariaLabel="Webhook trigger event" /></label>
        </div>
      </section>

      <section className="auto-deploy-form-section">
        <div className="auto-deploy-section-title"><div><Rocket size={16} /><h2>Deployment command</h2></div></div>
        <p className="auto-deploy-variable-note">Command projects with variables are manual-only and do not appear in this list.</p>
        {!isAdmin && editing ? <div className="auto-deploy-form-grid">
          <label className="auto-deploy-field">Command project<input value={project?.command_project_name || 'Unavailable command project'} readOnly /></label>
          <label className="auto-deploy-field">Commands to run<input value={project?.command_name || 'Unavailable command'} readOnly /></label>
        </div> : commandProjects.length === 0 ? <div className="auto-deploy-no-commands">No command projects. <button type="button" onClick={() => onNavigate('/commands')}>Open Commands</button></div> : <div className="auto-deploy-form-grid">
          <label className="auto-deploy-field">Command project<CustomSelect disabled={!isAdmin} value={form.command_project_id} onChange={(value) => {
            setField('command_project_id', value)
            setField('command_id', '')
          }} options={commandProjects.map((item) => ({ value: String(item.id), label: item.name, detail: item.project_type === 'MSC' ? 'Multiple servers' : undefined }))} placeholder="Select a command project" ariaLabel="Command project" /></label>
          <label className="auto-deploy-field">Commands to run<CustomSelect value={form.command_id} disabled={!isAdmin || !selectedCommandProject} onChange={(value) => setField('command_id', value)} options={[{ value: '', label: 'Run all commands in order' }, ...(selectedCommandProject?.commands || []).map((command) => ({ value: String(command.id), label: command.name }))]} placeholder="Select commands to run" ariaLabel="Commands to run" /></label>
        </div>}
      </section>

      <label className="auto-deploy-active-field"><input type="checkbox" checked={form.is_active} onChange={(event) => setField('is_active', event.target.checked)} /><span><strong>Webhook active</strong></span></label>
      <div className="auto-deploy-form-actions">
        <button className="secondary-button" type="button" onClick={() => onNavigate('/auto-deploy')}>Cancel</button>
        <button className="primary-button" type="submit" disabled={saving || ((isAdmin || !editing) && commandProjects.length === 0)}>{saving ? <><LoadingSpinner size={14} />Saving…</> : <><Save size={14} />{editing ? 'Save changes' : 'Create project'}</>}</button>
      </div>
    </form>

    {editing && <section className="auto-deploy-deliveries-panel">
      <div className="auto-deploy-section-title"><div><GitBranch size={16} /><h2>Recent deliveries</h2></div></div>
      {deliveries.length === 0 ? <p className="auto-deploy-no-deliveries">No deliveries yet.</p> : <div className="auto-deploy-table-wrap"><table className="auto-deploy-table auto-deploy-deliveries-table"><thead><tr><th>Received</th><th>Event</th><th>Branch</th><th>Commit</th><th>Status</th><th>Run</th></tr></thead><tbody>{deliveries.map((delivery) => <tr key={delivery.id}>
        <td>{new Date(delivery.received_at).toLocaleString()}</td><td>{delivery.event_name || '—'}</td><td>{delivery.branch || '—'}</td><td><code>{delivery.commit_sha ? delivery.commit_sha.slice(0, 12) : '—'}</code></td><td><span className={`auto-deploy-delivery-status is-${delivery.status}`}>{statusLabel(delivery.status)}</span>{delivery.error_message && <small className="auto-deploy-delivery-error">{delivery.error_message}</small>}</td><td>{delivery.command_run_id ? `#${delivery.command_run_id}` : '—'}</td>
      </tr>)}</tbody></table></div>}
    </section>}
  </div>
}

function ConnectionDetails({ webhookUrl, secret, copied, onCopy, secretConfigured = true }) {
  if (!webhookUrl) return null
  return <div className="auto-deploy-connection-values">
    <label><span>Webhook URL</span><div><input readOnly value={webhookUrl} /><button className="auto-deploy-icon-button" type="button" onClick={() => onCopy(webhookUrl, 'url')} aria-label="Copy webhook URL" title="Copy webhook URL">{copied === 'url' ? <Check size={14} /> : <Clipboard size={14} />}</button></div></label>
    <label><span>Webhook secret {secret ? '· copy now' : secretConfigured ? '· configured' : '· not set'}</span><div><input readOnly type={secret ? 'text' : 'password'} value={secret || (secretConfigured ? '••••••••••••••••••••••••' : '')} placeholder="Generate a secret" />{secret && <button className="auto-deploy-icon-button" type="button" onClick={() => onCopy(secret, 'secret')} aria-label="Copy webhook secret" title="Copy webhook secret">{copied === 'secret' ? <Check size={14} /> : <Clipboard size={14} />}</button>}</div></label>
  </div>
}
