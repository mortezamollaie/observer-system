import { useEffect, useState } from 'react'
import { ExternalLink, GitBranch } from 'lucide-react'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import { toastAppError } from '../../app/errorNotifications.js'
import './PullRequestsPage.css'

async function fetchPullRequests(onSessionExpired, signal) {
  const response = await fetch('/api/v1/git/pull-requests', {
    credentials: 'include',
    cache: 'no-store',
    signal,
  })
  const payload = await response.json().catch(() => ({}))
  if (response.status === 401) {
    onSessionExpired?.()
    throw new Error('Your Observer session expired. Sign in again to continue.')
  }
  if (!response.ok) {
    throw new Error(typeof payload?.detail === 'string' ? payload.detail : 'The request could not be completed.')
  }
  return Array.isArray(payload) ? payload : []
}

export default function PullRequestsPage({ onNavigate, onSessionExpired }) {
  const [pullRequests, setPullRequests] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    fetchPullRequests(onSessionExpired, controller.signal)
      .then(setPullRequests)
      .catch((error) => {
        if (!controller.signal.aborted) {
          setLoadError('failed')
          toastAppError(error, 'Could not load pull requests.')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [onSessionExpired, reloadKey])

  return <div className="server-page-frame command-center git-pull-requests-page">
    <section className="page-heading"><div><h1>Pull Requests</h1></div></section>
    {loadError ? <button className="secondary-button" type="button" onClick={() => { setLoading(true); setLoadError(''); setReloadKey((current) => current + 1) }}>Retry</button> : loading ? <LoadingState className="git-pull-requests-loading">Loading pull requests</LoadingState> : pullRequests.length === 0 ? <section className="git-pull-requests-empty">
      <GitBranch size={22} aria-hidden="true" />
      <strong>No pull requests received</strong>
      <span>Open a pull request on a connected repository.</span>
    </section> : <section className="git-pull-requests-table-wrap">
      <table className="git-pull-requests-table">
        <thead><tr><th>Repository</th><th>PR</th><th>Title</th><th>Author</th><th>Branches</th><th>Status</th><th>Review</th></tr></thead>
        <tbody>{pullRequests.map((pullRequest) => <tr key={pullRequest.id}>
          <td>
            <div className="git-pr-repository-cell">
              <span className="git-pr-repository-name" title={pullRequest.repository}>{pullRequest.repository}</span>
              <a className="secondary-button git-pr-repository-open" href={pullRequest.repository_url} target="_blank" rel="noreferrer" aria-label={`Open ${pullRequest.repository} repository`} title="Open repository">
                <ExternalLink size={13} aria-hidden="true" />
              </a>
            </div>
          </td>
          <td><span className="git-pr-number">#{pullRequest.number}</span></td>
          <td><span className="git-pr-title" title={pullRequest.title}>{pullRequest.title}</span></td>
          <td>{pullRequest.author_login || '—'}</td>
          <td className="git-pr-branches-cell">
            <span className="git-pr-branch-line"><span className="git-pr-branch-label">Target</span><span className="git-pr-branch-name" title={pullRequest.base_ref || '—'}>{pullRequest.base_ref || '—'}</span></span>
            <span className="git-pr-branch-line"><span className="git-pr-branch-label">Source</span><span className="git-pr-branch-name" title={pullRequest.head_ref || '—'}>{pullRequest.head_ref || '—'}</span></span>
          </td>
          <td><span className={`git-pull-request-state git-pull-request-state-${pullRequest.state}`}>{pullRequest.draft ? 'Draft' : pullRequest.state}</span></td>
          <td><button className="secondary-button git-pr-review-button" type="button" onClick={() => onNavigate(`/git/pull-requests/${pullRequest.id}`)}>Review</button></td>
        </tr>)}</tbody>
      </table>
    </section>}
  </div>
}
