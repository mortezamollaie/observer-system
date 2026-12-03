import { useEffect, useState } from 'react'
import { ArrowLeft, ExternalLink, GitBranch, GitPullRequest } from 'lucide-react'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import { toastAppError } from '../../app/errorNotifications.js'
import './PullRequestsPage.css'
import './PullRequestDetailPage.css'

function errorMessage(payload) {
  return typeof payload?.detail === 'string' ? payload.detail : 'The request could not be completed.'
}

async function fetchPullRequestDetail(id, page, onSessionExpired, signal) {
  const response = await fetch(`/api/v1/git/pull-requests/${id}?page=${page}`, {
    credentials: 'include',
    cache: 'no-store',
    signal,
  })
  const payload = await response.json().catch(() => ({}))
  if (response.status === 401) {
    onSessionExpired?.()
    throw new Error('Your Observer session expired. Sign in again to continue.')
  }
  if (!response.ok) throw new Error(errorMessage(payload))
  return payload
}

function DiffPatch({ patch }) {
  return <pre className="git-pr-diff"><code>{patch.split('\n').map((line, index) => {
    const type = line.startsWith('@@')
      ? 'is-hunk'
      : line.startsWith('+') && !line.startsWith('+++')
        ? 'is-addition'
        : line.startsWith('-') && !line.startsWith('---')
          ? 'is-deletion'
          : ''
    return <span className={type} key={`${index}:${line}`}>{line || ' '}</span>
  })}</code></pre>
}

export default function PullRequestDetailPage({ pullRequestId, onNavigate, onSessionExpired }) {
  const [detail, setDetail] = useState(null)
  const [files, setFiles] = useState([])
  const [page, setPage] = useState(1)
  const [hasMore, setHasMore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingMore, setLoadingMore] = useState(false)
  const [loadError, setLoadError] = useState('')
  const [reloadKey, setReloadKey] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setLoadError('')
    setDetail(null)
    setFiles([])
    setPage(1)
    fetchPullRequestDetail(pullRequestId, 1, onSessionExpired, controller.signal)
      .then((payload) => {
        setDetail(payload)
        setFiles(Array.isArray(payload.files) ? payload.files : [])
        setPage(payload.page || 1)
        setHasMore(Boolean(payload.has_more))
      })
      .catch((error) => {
        if (!controller.signal.aborted) {
          setLoadError('failed')
          toastAppError(error, 'Could not load this pull request.')
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false)
      })
    return () => controller.abort()
  }, [pullRequestId, onSessionExpired, reloadKey])

  async function loadMore() {
    if (!detail || !hasMore || loadingMore) return
    const nextPage = page + 1
    const controller = new AbortController()
    setLoadingMore(true)
    try {
      const payload = await fetchPullRequestDetail(pullRequestId, nextPage, onSessionExpired, controller.signal)
      setFiles((current) => [...current, ...(Array.isArray(payload.files) ? payload.files : [])])
      setPage(payload.page || nextPage)
      setHasMore(Boolean(payload.has_more))
    } catch (error) {
      toastAppError(error, 'Could not load more pull request files.')
    } finally {
      setLoadingMore(false)
    }
  }

  return <div className="server-page-frame command-center git-pr-detail-page">
    <button className="git-pr-back-button" type="button" onClick={() => onNavigate('/git/pull-requests')}>
      <ArrowLeft size={15} aria-hidden="true" /> Pull Requests
    </button>
    {loadError ? <section className="git-pr-detail-error">
      <button className="secondary-button" type="button" onClick={() => setReloadKey((current) => current + 1)}>Retry</button>
    </section> : loading ? <LoadingState className="git-pr-detail-loading">Loading pull request</LoadingState> : detail && <>
      <section className="git-pr-detail-heading">
        <div className="git-pr-detail-heading-copy">
          <p className="git-pr-detail-repository">{detail.repository}</p>
          <h1>{detail.title}</h1>
          <div className="git-pr-detail-number"><GitPullRequest size={15} aria-hidden="true" /> #{detail.number}</div>
        </div>
        <a className="secondary-button git-pr-github-link" href={detail.html_url} target="_blank" rel="noreferrer">
          Open on GitHub <ExternalLink size={14} aria-hidden="true" />
        </a>
      </section>

      <section className="git-pr-detail-summary" aria-label="Pull request summary">
        <div><span>Author</span><strong>{detail.author_login || '—'}</strong></div>
        <div><span>Status</span><strong className={`git-pull-request-state git-pull-request-state-${detail.state}`}>{detail.draft ? 'Draft' : detail.state}</strong></div>
        <div className="git-pr-detail-branches"><span>Branches</span><strong><GitBranch size={13} aria-hidden="true" /> {detail.head_ref || '—'} <i>→</i> {detail.base_ref || '—'}</strong></div>
        <div><span>Files changed</span><strong>{detail.changed_files}</strong></div>
        <div><span>Diff</span><strong><em className="git-pr-additions">+{detail.additions}</em> <em className="git-pr-deletions">−{detail.deletions}</em></strong></div>
      </section>

      <section className="git-pr-detail-description">
        <h2>Description</h2>
        <p>{detail.body || 'No description provided.'}</p>
      </section>

      <section className="git-pr-files-section">
        <header className="git-pr-files-heading">
          <h2>Changed files</h2>
          <span>{files.length} / {detail.changed_files}</span>
        </header>
        {files.length === 0 ? <p className="git-pr-no-files">No changed files found.</p> : <div className="git-pr-files-list">
          {files.map((file, index) => <details className="git-pr-file" key={`${file.filename}:${index}`}>
            <summary>
              <span className="git-pr-file-name">{file.filename}</span>
              {file.previous_filename && <span className="git-pr-file-rename">from {file.previous_filename}</span>}
              <span className="git-pr-file-status">{file.status}</span>
              <span className="git-pr-file-change-count"><em className="git-pr-additions">+{file.additions}</em> <em className="git-pr-deletions">−{file.deletions}</em></span>
            </summary>
            {file.patch ? <DiffPatch patch={file.patch} /> : <p className="git-pr-no-patch">Diff unavailable for this file.</p>}
          </details>)}
        </div>}
        {hasMore && <button className="secondary-button git-pr-load-more" type="button" onClick={loadMore} disabled={loadingMore}>
          {loadingMore ? 'Loading…' : 'Load more files'}
        </button>}
      </section>
    </>}
  </div>
}
