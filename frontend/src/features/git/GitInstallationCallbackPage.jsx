import { useEffect, useState } from 'react'
import { CheckCircle2, CircleAlert, LoaderCircle } from 'lucide-react'
import './RepositoriesPage.css'

function responseError(payload) {
  if (typeof payload?.detail === 'string') return payload.detail
  return 'GitHub installation could not be completed.'
}

export default function GitInstallationCallbackPage({ onNavigate, onSessionExpired }) {
  const [result, setResult] = useState({ status: 'loading', message: 'Verifying GitHub installation…' })

  useEffect(() => {
    const parameters = new URLSearchParams(window.location.search)
    const installationId = parameters.get('installation_id') || ''
    const setupAction = parameters.get('setup_action') || ''
    const state = parameters.get('state') || ''
    const controller = new AbortController()

    if (!/^\d{1,19}$/.test(installationId) || /^0+$/.test(installationId) || !state) {
      setResult({ status: 'error', message: 'GitHub returned an incomplete installation response.' })
      return () => controller.abort()
    }

    fetch('/api/v1/git/callback', {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ installation_id: installationId, setup_action: setupAction, state }),
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}))
        if (response.status === 401) {
          onSessionExpired()
          throw new Error('Your Observer session expired. Sign in and try the installation again.')
        }
        if (!response.ok) throw new Error(responseError(payload))
        return payload
      })
      .then((payload) => {
        if (!controller.signal.aborted) {
          setResult({
            status: 'success',
            message: `Connected ${payload.account_login} · ${payload.repository_count} repositories imported.`,
          })
        }
      })
      .catch((error) => {
        if (!controller.signal.aborted) setResult({ status: 'error', message: error.message })
      })

    return () => controller.abort()
  }, [onSessionExpired])

  return <div className="server-page-frame command-center git-repositories-page git-install-callback-page">
    <section className={`git-install-result git-install-result-${result.status}`}>
      {result.status === 'loading' ? <LoaderCircle className="git-install-spinner" size={24} aria-hidden="true" /> : null}
      {result.status === 'success' ? <CheckCircle2 size={24} aria-hidden="true" /> : null}
      {result.status === 'error' ? <CircleAlert size={24} aria-hidden="true" /> : null}
      <strong>{result.status === 'success' ? 'GitHub connected' : result.status === 'error' ? 'Connection failed' : 'Connecting to GitHub'}</strong>
      <span>{result.message}</span>
      {result.status !== 'loading' && <button className="primary-button compact" type="button" onClick={() => onNavigate('/git/repositories')}>Back to Repositories</button>}
    </section>
  </div>
}
