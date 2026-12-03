import { useEffect, useState } from 'react'
import { X } from 'lucide-react'
import toast from 'react-hot-toast'
import { toastAppError } from '../../app/errorNotifications.js'

const EMPTY_PROFILE = {
  dockerfile_path: '',
  build_context: '.',
  app_port: 3000,
  start_command: '',
  healthcheck_path: '/',
  seed_command: '',
  uses_database: true,
  database_image: 'postgres:16-alpine',
  database_name: 'observer',
  database_user: 'observer',
  database_password_configured: false,
  default_ttl_minutes: 480,
  max_ttl_minutes: 1440,
  cpu_limit: 1,
  memory_limit_mb: 1024,
  git_token_configured: false,
}

async function request(path, options = {}, onSessionExpired) {
  const response = await fetch(path, {
    credentials: 'include',
    cache: 'no-store',
    ...options,
    headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
  })
  const payload = await response.json().catch(() => ({}))
  if (response.status === 401) {
    onSessionExpired?.()
    throw new Error('Your Observer session expired. Sign in again to continue.')
  }
  if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : 'The request could not be completed.')
  return payload
}

export default function ProjectProfileDialog({ project, onClose, onSaved, onSessionExpired }) {
  const [form, setForm] = useState(EMPTY_PROFILE)
  const [token, setToken] = useState('')
  const [clearToken, setClearToken] = useState(false)
  const [databasePassword, setDatabasePassword] = useState('')
  const [clearDatabasePassword, setClearDatabasePassword] = useState(false)
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    Promise.all([
      request('/api/v1/project-pools/profiles/' + project.id, { signal: controller.signal }, onSessionExpired),
      request('/api/v1/project-pools/profiles/' + project.id + '/users', { signal: controller.signal }, onSessionExpired),
    ])
      .then(([profile, userOptions]) => {
        if (!controller.signal.aborted) {
          setForm({ ...EMPTY_PROFILE, ...profile })
          setUsers(Array.isArray(userOptions) ? userOptions : [])
        }
      })
      .catch((error) => { if (!controller.signal.aborted) toastAppError(error, 'Could not load the project profile.') })
      .finally(() => { if (!controller.signal.aborted) setLoading(false) })
    return () => controller.abort()
  }, [project.id, onSessionExpired])

  function set(name, value) {
    setForm((current) => ({ ...current, [name]: value }))
  }

  async function save(event) {
    event.preventDefault()
    setSaving(true)
    try {
      const payload = {
        ...form,
        app_port: Number(form.app_port),
        default_ttl_minutes: Number(form.default_ttl_minutes),
        max_ttl_minutes: Number(form.max_ttl_minutes),
        cpu_limit: Number(form.cpu_limit),
        memory_limit_mb: Number(form.memory_limit_mb),
        git_token: token,
        clear_git_token: clearToken,
        database_password: databasePassword,
        clear_database_password: clearDatabasePassword,
      }
      const saved = await request('/api/v1/project-pools/profiles/' + project.id, {
        method: 'PUT',
        body: JSON.stringify(payload),
      }, onSessionExpired)
      toast.success('Project profile saved.')
      onSaved(saved)
      onClose()
    } catch (error) {
      toastAppError(error, 'Could not save the project profile.')
    } finally {
      setSaving(false)
    }
  }

  return <div className="project-pool-project-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !saving) onClose() }}>
    <section className="project-pool-profile-modal" role="dialog" aria-modal="true" aria-labelledby="project-profile-title">
      <button className="icon-button project-pool-project-modal-close" type="button" onClick={onClose} aria-label="Close project profile" disabled={saving}><X size={17} aria-hidden="true" /></button>
      <h2 id="project-profile-title">{'Environment profile · ' + project.title}</h2>
      <p className="project-pool-profile-intro">Observer builds the selected branch from this repository Dockerfile, runs the image on a loopback-only port, and configures the host Nginx site and Certbot certificate.</p>
      {loading ? <p>Loading profile…</p> : <form onSubmit={save}>
        <div className="project-pool-profile-grid">
          <label>Dockerfile path<input required maxLength={500} value={form.dockerfile_path} onChange={(event) => set('dockerfile_path', event.target.value)} placeholder="Dockerfile" /></label>
          <label>Build context<input required maxLength={500} value={form.build_context} onChange={(event) => set('build_context', event.target.value)} placeholder="." /></label>
          <label>Application port<input type="number" min="1" max="65535" required value={form.app_port} onChange={(event) => set('app_port', event.target.value)} /></label>
          <label className="project-pool-profile-wide">Run command override · optional<textarea rows="2" maxLength="4000" value={form.start_command} onChange={(event) => set('start_command', event.target.value)} placeholder="Leave blank to use the Dockerfile CMD" /></label>
          <label>Health check path<input required value={form.healthcheck_path} onChange={(event) => set('healthcheck_path', event.target.value)} placeholder="/" /></label>
          <label className="project-pool-profile-toggle project-pool-profile-wide"><input type="checkbox" checked={form.uses_database} onChange={(event) => set('uses_database', event.target.checked)} />This project needs a database</label>
          {form.uses_database && <>
          <label>Database image<input required value={form.database_image} onChange={(event) => set('database_image', event.target.value)} /></label>
          <label>Database name<input required maxLength={63} value={form.database_name} onChange={(event) => set('database_name', event.target.value)} placeholder="observer" /></label>
          <label>Database user<input required maxLength={63} value={form.database_user} onChange={(event) => set('database_user', event.target.value)} placeholder="observer" /></label>
          <label className="project-pool-profile-wide">Database password<input type="password" autoComplete="new-password" value={databasePassword} onChange={(event) => { setDatabasePassword(event.target.value); setClearDatabasePassword(false) }} placeholder={form.database_password_configured ? 'Password saved · leave blank to keep it' : 'Optional · generated per environment when blank'} /></label>
          {form.database_password_configured && <label className="project-pool-profile-clear-token"><input type="checkbox" checked={clearDatabasePassword} onChange={(event) => setClearDatabasePassword(event.target.checked)} />Remove the saved database password</label>}
          </>}
          <label className="project-pool-profile-wide">Seed command<textarea rows="2" maxLength="4000" value={form.seed_command} onChange={(event) => set('seed_command', event.target.value)} placeholder="npm run db:seed (optional)" /></label>
          <label>Default lifetime · minutes<input type="number" min="15" max="10080" required value={form.default_ttl_minutes} onChange={(event) => set('default_ttl_minutes', event.target.value)} /></label>
          <label>Maximum lifetime · minutes<input type="number" min="15" max="10080" required value={form.max_ttl_minutes} onChange={(event) => set('max_ttl_minutes', event.target.value)} /></label>
          <label>CPU limit<input type="number" min="0.1" max="16" step="0.1" required value={form.cpu_limit} onChange={(event) => set('cpu_limit', event.target.value)} /></label>
          <label>Memory limit · MB<input type="number" min="128" max="65536" required value={form.memory_limit_mb} onChange={(event) => set('memory_limit_mb', event.target.value)} /></label>
          <label className="project-pool-profile-wide">HTTPS Git token<input type="password" autoComplete="new-password" value={token} onChange={(event) => { setToken(event.target.value); setClearToken(false) }} placeholder={form.git_token_configured ? 'Token saved · leave blank to keep it' : 'Optional for private HTTPS repositories'} /></label>
        </div>
        <fieldset className="project-pool-profile-users">
          <legend>Users allowed to create environments</legend>
          {users.length ? users.map((user) => <label key={user.id}><input type="checkbox" checked={(form.allowed_user_ids || []).includes(user.id)} onChange={(event) => set('allowed_user_ids', event.target.checked ? [...(form.allowed_user_ids || []), user.id] : (form.allowed_user_ids || []).filter((id) => id !== user.id))} /><span><strong>{user.name}</strong><small>{user.email}</small></span></label>) : <p>No active user accounts are available.</p>}
          <small>Administrators always retain access. Each allowed user can run up to two active environments.</small>
        </fieldset>
        {form.git_token_configured && <label className="project-pool-profile-clear-token"><input type="checkbox" checked={clearToken} onChange={(event) => setClearToken(event.target.checked)} /> Remove the saved Git token</label>}
        <p className="project-pool-profile-note">Build paths are relative to the selected repository. Database setup is optional; when enabled, set its image and credentials to match the project. Install host Nginx and Certbot with the Nginx plugin on the target server.</p>
        <div className="project-pool-project-form-actions"><button className="secondary-button" type="button" onClick={onClose} disabled={saving}>Cancel</button><button className="primary-button" type="submit" disabled={saving}>{saving ? 'Saving…' : 'Save profile'}</button></div>
      </form>}
    </section>
  </div>
}
