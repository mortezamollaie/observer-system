import { useEffect, useState } from 'react'
import { GitBranch, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import { toastAppError } from '../../app/errorNotifications.js'
import './RepositoriesPage.css'

function errorMessage(payload) {
  if (typeof payload?.detail === 'string') return payload.detail
  return 'The request could not be completed.'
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
  if (!response.ok) throw new Error(errorMessage(payload))
  return payload
}

export default function GitRepositoriesPage({ onSessionExpired }) {
  const [configuration, setConfiguration] = useState(null)
  const [repositories, setRepositories] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)
  const [installing, setInstalling] = useState(false)
  const [pendingRemoval, setPendingRemoval] = useState(null)
  const [removing, setRemoving] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    Promise.all([
      request('/api/v1/git/configuration', { signal: controller.signal }, onSessionExpired),
      request('/api/v1/git/repositories', { signal: controller.signal }, onSessionExpired),
    ])
      .then(([appConfiguration, items]) => {
        setConfiguration(appConfiguration)
        setRepositories(Array.isArray(items) ? items : [])
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setLoadError('failed')
          toastAppError(error, 'Could not load repositories.')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [onSessionExpired, reloadKey])

  async function startInstallation() {
    setInstalling(true)
    try {
      const result = await request('/api/v1/git/install-url', { method: 'POST' }, onSessionExpired)
      window.location.assign(result.installation_url)
    } catch (error) {
      toast.error(error.message)
      setInstalling(false)
    }
  }

  async function removeRepository() {
    if (!pendingRemoval) return
    setRemoving(true)
    try {
      await request(`/api/v1/git/repositories/${pendingRemoval.id}`, { method: 'DELETE' }, onSessionExpired)
      setRepositories((current) => current.filter((repository) => repository.id !== pendingRemoval.id))
      toast.success('Repository removed from Observer.')
      setPendingRemoval(null)
    } catch (error) {
      toast.error(error.message)
    } finally {
      setRemoving(false)
    }
  }

  const missingConfiguration = configuration?.missing_configuration || []

  return <div className="server-page-frame command-center git-repositories-page">
    <section className="page-heading">
      <div><h1>Repositories</h1></div>
      <div className="git-repositories-heading-actions">
        <button
          className="primary-button compact"
          type="button"
          disabled={!configuration?.app_configured || installing}
          title={missingConfiguration.length ? 'GitHub App setup is required' : undefined}
          onClick={startInstallation}
        >
          {installing ? 'Redirecting…' : 'New Repository'}
        </button>
      </div>
    </section>

    {loadError ? <button className="secondary-button" type="button" onClick={() => { setLoading(true); setLoadError(''); setReloadKey((current) => current + 1) }}>Retry</button> : loading ? <LoadingState className="git-repositories-loading">Loading repositories</LoadingState> : repositories.length === 0 ? <section className="git-repositories-empty">
      <GitBranch size={22} aria-hidden="true" />
      <strong>No repositories connected</strong>
      <span>{configuration?.app_configured ? 'Select repositories to grant Observer access on GitHub.' : 'Configure a GitHub App in the backend environment.'}</span>
    </section> : <section className="git-repositories-table-wrap">
      <table className="git-repositories-table">
        <thead><tr><th>Repository</th><th>Account</th><th>Visibility</th><th>Default branch</th><th>Last push</th><th>Actions</th></tr></thead>
        <tbody>{repositories.map((repository) => <tr key={`${repository.installation_id}:${repository.repository_id}`}>
          <td><a href={repository.html_url} target="_blank" rel="noreferrer">{repository.full_name}</a></td>
          <td>{repository.account_login}</td>
          <td>{repository.private ? 'Private' : 'Public'}</td>
          <td>{repository.default_branch || '—'}</td>
          <td>{repository.pushed_at ? new Date(repository.pushed_at).toLocaleString() : '—'}</td>
          <td><button
            className="icon-button is-destructive git-repository-remove"
            type="button"
            aria-label={`Remove ${repository.full_name} from Observer`}
            title="Remove from Observer"
            disabled={removing}
            onClick={() => setPendingRemoval(repository)}
          ><Trash2 size={14} aria-hidden="true" /></button></td>
        </tr>)}</tbody>
      </table>
    </section>}
    {pendingRemoval && <ConfirmDialog
      title="Remove repository from Observer?"
      description={<><strong>{pendingRemoval.full_name}</strong> will be removed from this list and its pull request history will be deleted. GitHub App access will remain installed.</>}
      confirmLabel={removing ? 'Removing…' : 'Remove repository'}
      destructive
      busy={removing}
      onCancel={() => setPendingRemoval(null)}
      onConfirm={removeRepository}
    />}
  </div>
}
