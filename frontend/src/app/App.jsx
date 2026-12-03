import { Component, useCallback, useEffect, useLayoutEffect, useState } from 'react'
import { Activity, ArrowRight, Bell, Check, Eye, EyeOff, Server as ServerIcon, ShieldCheck, X } from 'lucide-react'
import toast, { Toaster } from 'react-hot-toast'
import ActivityToasts from './ActivityToasts.jsx'
import Brand from './Brand.jsx'
import Workspace from './Workspace.jsx'
import { landingPath } from './userAccess.js'
import { appErrorMessage, reportUnexpectedError } from './errorNotifications.js'
import { LoadingSpinner, LoadingState } from '../components/ui/LoadingSpinner.jsx'

class ApplicationErrorBoundary extends Component {
  state = { hasError: false }

  static getDerivedStateFromError() {
    return { hasError: true }
  }

  componentDidCatch() {
    reportUnexpectedError()
  }

  render() {
    return this.state.hasError
      ? <button className="secondary-button" type="button" onClick={() => window.location.reload()}>Reload Observer</button>
      : this.props.children
  }
}

function errorFor(response, payload) {
  if (response.status === 401) return 'That email and password combination was not recognized. Try again.'
  if (response.status === 429) return 'Too many sign-in attempts. Please try again in a few minutes.'
  if (response.status === 422) return 'Enter a valid email address and password.'
  if (response.status >= 500) return 'Observer could not sign you in right now. Please try again shortly.'
  return typeof payload.detail === 'string' ? payload.detail : 'Observer could not sign you in. Please try again.'
}

function SignIn({ onSignIn, apiStatus }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [submitting, setSubmitting] = useState(false)

  async function handleSubmit(event) {
    event.preventDefault()
    setSubmitting(true)
    try {
      await onSignIn({ email: email.trim(), password })
    } catch (requestError) {
      toast.error(requestError.message || 'Observer could not sign in. Please try again.')
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <main className="auth-screen">
      <section className="auth-panel" aria-labelledby="sign-in-heading">
        <header className="auth-header">
          <Brand />
          <span className="auth-header-note">SECURE WORKSPACE</span>
        </header>

        <div className="auth-content">
          <div className="auth-copy">
            <span className="auth-eyebrow">WELCOME BACK</span>
            <h1 id="sign-in-heading">Sign in to Observer</h1>
            <p>Pick up where you left off and check in on your servers.</p>
          </div>

          <form className="auth-form" onSubmit={handleSubmit}>
            <label className="field-label" htmlFor="email">Email address</label>
            <input
              id="email"
              className="auth-input"
              type="email"
              name="email"
              maxLength={320}
              autoComplete="email"
              autoCapitalize="none"
              spellCheck="false"
              placeholder="name@company.com"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              required
            />

            <div className="password-label-row">
              <label className="field-label" htmlFor="password">Password</label>
            </div>
            <div className="password-control">
              <input
                id="password"
                className="auth-input"
                type={showPassword ? 'text' : 'password'}
                name="password"
                maxLength={256}
                autoComplete="current-password"
                placeholder="Enter your password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
              />
              <button
                className="reveal-password"
                type="button"
                onClick={() => setShowPassword((visible) => !visible)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                aria-pressed={showPassword}
              >
                {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>

            <button className="sign-in-button" type="submit" disabled={submitting}>
              {submitting ? <><LoadingSpinner size={16} /><span className="server-visually-hidden">Signing in</span></> : <span>Sign in</span>}
              {!submitting && <ArrowRight className="sign-in-arrow" size={17} aria-hidden="true" />}
            </button>
          </form>

          <p className="auth-security-note"><ShieldCheck size={15} aria-hidden="true" /> Your session is protected by Observer.</p>
        </div>

        <footer className="auth-footer">
          <span>Observer</span>
          <span className={`service-state service-state-${apiStatus}`}>
            {apiStatus === 'checking' ? <><LoadingSpinner size={12} /><span className="server-visually-hidden">Checking connection</span></> : <><i aria-hidden="true" />{apiStatus === 'available' ? 'API available' : 'API unavailable'}</>}
          </span>
        </footer>
      </section>

      <aside className="auth-preview" aria-label="Observer server monitoring dashboard preview">
        <div className="auth-preview-glow auth-preview-glow-one" aria-hidden="true" />
        <div className="auth-preview-glow auth-preview-glow-two" aria-hidden="true" />
        <div className="auth-preview-content">
          <div className="preview-intro">
            <span className="preview-eyebrow"><Activity size={14} aria-hidden="true" /> SERVER OBSERVABILITY</span>
            <h2>Every server.<br /><span>One clear view.</span></h2>
            <p>Connection health, resource trends, and alerts together in one place.</p>
          </div>

          <div className="preview-window">
            <div className="preview-window-bar" aria-hidden="true">
              <span className="window-dot window-dot-red" />
              <span className="window-dot window-dot-yellow" />
              <span className="window-dot window-dot-green" />
              <span className="preview-window-address">app.observer <b>/</b> report</span>
              <span className="preview-window-label">DASHBOARD PREVIEW</span>
            </div>
            <div className="preview-dashboard" aria-hidden="true">
              <div className="preview-dashboard-heading">
                <div><span>OVERVIEW</span><h3>Infrastructure health</h3></div>
                <span className="preview-range">Last 24 hours <b>⌄</b></span>
              </div>

              <div className="preview-metric-grid">
                <div className="preview-metric-card"><span>Monitored servers</span><strong>12</strong><small><i className="preview-dot preview-dot-blue" /> SSH checks active</small></div>
                <div className="preview-metric-card"><span>Average CPU</span><strong>38<em>%</em></strong><small className="preview-good"><Activity size={12} /> Stable this hour</small></div>
                <div className="preview-metric-card"><span>Average disk</span><strong>64<em>%</em></strong><small><i className="preview-dot preview-dot-amber" /> Across all servers</small></div>
              </div>

              <div className="preview-dashboard-body">
                <section className="preview-chart-card">
                  <div className="preview-card-heading"><div><span>RESOURCE TREND</span><h4>CPU usage</h4></div><span className="preview-chart-key"><i /> CPU</span></div>
                  <div className="preview-chart" role="img" aria-label="Illustrative CPU usage trend">
                    <span className="preview-chart-y preview-chart-y-top">80%</span>
                    <span className="preview-chart-y preview-chart-y-mid">40%</span>
                    <span className="preview-chart-y preview-chart-y-bottom">0%</span>
                    <svg viewBox="0 0 520 140" preserveAspectRatio="none" aria-hidden="true">
                      <defs><linearGradient id="preview-chart-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#3f6df6" stopOpacity=".19" /><stop offset="100%" stopColor="#3f6df6" stopOpacity="0" /></linearGradient></defs>
                      <path className="preview-chart-area" d="M0 102 C22 96 30 73 54 82 S89 104 111 82 S142 61 166 74 S198 92 222 62 S255 54 276 67 S309 89 331 61 S363 46 388 57 S420 76 441 48 S482 30 520 38 L520 140 L0 140 Z" />
                      <path className="preview-chart-line" d="M0 102 C22 96 30 73 54 82 S89 104 111 82 S142 61 166 74 S198 92 222 62 S255 54 276 67 S309 89 331 61 S363 46 388 57 S420 76 441 48 S482 30 520 38" />
                    </svg>
                    <div className="preview-chart-labels"><span>09:00</span><span>12:00</span><span>15:00</span><span>18:00</span><span>21:00</span></div>
                  </div>
                </section>

                <section className="preview-health-card">
                  <div className="preview-card-heading"><div><span>CONNECTIONS</span><h4>Server status</h4></div><span className="preview-health-badge"><i /> Live</span></div>
                  <div className="preview-health-ring"><div><strong>11</strong><span>online</span></div></div>
                  <div className="preview-health-summary"><span><i className="preview-dot preview-dot-green" /> Healthy</span><strong>11</strong></div>
                  <div className="preview-health-summary"><span><i className="preview-dot preview-dot-amber" /> Attention</span><strong>1</strong></div>
                </section>
              </div>

              <div className="preview-server-list">
                <div className="preview-server-list-heading"><span>RECENT CHECKS</span><span>STATUS</span></div>
                <div className="preview-server-row"><span className="preview-server-icon"><ServerIcon size={13} /></span><strong>production-api</strong><small>CPU 32% <i /> RAM 61%</small><span className="preview-server-status"><i /> Online</span></div>
                <div className="preview-server-row"><span className="preview-server-icon"><ServerIcon size={13} /></span><strong>database-primary</strong><small>CPU 47% <i /> RAM 72%</small><span className="preview-server-status"><i /> Online</span></div>
              </div>
            </div>
          </div>

          <div className="preview-feature-strip">
            <span><ShieldCheck size={15} /> SSH monitoring</span>
            <i />
            <span><Activity size={15} /> Resource reports</span>
            <i />
            <span><Bell size={15} /> SMS alerts</span>
          </div>
        </div>
      </aside>
    </main>
  )
}

function SessionLoading() {
  return <LoadingState className="session-loading" spinnerSize={22}>Checking session</LoadingState>
}

const TOAST_STYLE = { display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '8px', textAlign: 'left', background: '#fff', color: '#252522', border: '1px solid #e4e3de', borderRadius: '8px', fontSize: '13px', minHeight: '40px', padding: '9px 13px', boxShadow: '0 8px 24px rgb(20 20 18 / 16%)' }

export default function App() {
  const [user, setUser] = useState(null)
  const [theme, setTheme] = useState(() => {
    try {
      return window.localStorage.getItem('observer-theme') === 'light' ? 'light' : 'dark'
    } catch {
      return 'dark'
    }
  })
  const [path, setPath] = useState(() => {
    if (window.location.pathname === '/') {
      window.history.replaceState({}, '', '/dashboard')
      return '/dashboard'
    }
    return window.location.pathname
  })
  const [checkingSession, setCheckingSession] = useState(true)
  const [apiStatus, setApiStatus] = useState('checking')
  const [signingOut, setSigningOut] = useState(false)
  const handleSessionExpired = useCallback(() => setUser(null), [])
  const darkTheme = theme === 'dark'

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = darkTheme ? 'dark' : 'light'
  }, [darkTheme])

  useEffect(() => {
    const originalToastError = toast.error.bind(toast)
    const normalizedToastError = (message, options) => originalToastError(appErrorMessage(message, 'Something went wrong. Please try again.'), options)
    const handleRuntimeError = () => reportUnexpectedError()
    const handleUnhandledRejection = (event) => {
      const message = appErrorMessage(event.reason, 'Something went wrong. Please try again.')
      if (message) toast.error(message, { id: 'observer-unhandled-rejection' })
    }

    toast.error = normalizedToastError
    window.addEventListener('error', handleRuntimeError)
    window.addEventListener('unhandledrejection', handleUnhandledRejection)
    return () => {
      window.removeEventListener('error', handleRuntimeError)
      window.removeEventListener('unhandledrejection', handleUnhandledRejection)
      if (toast.error === normalizedToastError) toast.error = originalToastError
    }
  }, [])
  const handleUserUpdated = useCallback((updatedUser) => {
    setUser((currentUser) => currentUser?.id === updatedUser.id
      ? { ...currentUser, full_name: updatedUser.full_name, email: updatedUser.email }
      : currentUser)
  }, [])
  const navigate = useCallback((nextPath) => {
    const target = new URL(nextPath, window.location.origin)
    const pathname = target.pathname === '/' ? '/dashboard' : target.pathname
    const targetUrl = `${pathname}${target.search}${target.hash}`
    if (`${window.location.pathname}${window.location.search}${window.location.hash}` !== targetUrl) {
      window.history.pushState({}, '', targetUrl)
    }
    setPath(pathname)
    window.dispatchEvent(new Event('observer:navigate'))
  }, [])

  function toggleTheme() {
    setTheme((currentTheme) => {
      const nextTheme = currentTheme === 'dark' ? 'light' : 'dark'
      try {
        window.localStorage.setItem('observer-theme', nextTheme)
      } catch {
        // Keep the in-memory preference when storage is unavailable.
      }
      return nextTheme
    })
  }

  useEffect(() => {
    function syncPath() { setPath(window.location.pathname === '/' ? '/dashboard' : window.location.pathname) }
    window.addEventListener('popstate', syncPath)
    return () => window.removeEventListener('popstate', syncPath)
  }, [])

  useEffect(() => {
    if (!checkingSession && user && !user.is_admin && path === '/dashboard') {
      navigate(landingPath(user))
    }
  }, [checkingSession, navigate, path, user])

  useLayoutEffect(() => {
    window.scrollTo(0, 0)
  }, [path])

  useEffect(() => {
    let active = true
    const healthController = new AbortController()
    const sessionController = new AbortController()
    const healthTimeout = setTimeout(() => healthController.abort(), 10000)
    const sessionTimeout = setTimeout(() => sessionController.abort(), 10000)

    fetch('/health', { credentials: 'include', cache: 'no-store', signal: healthController.signal })
      .then((response) => { if (active) setApiStatus(response.ok ? 'available' : 'unavailable') })
      .catch(() => { if (active) setApiStatus('unavailable') })
      .finally(() => clearTimeout(healthTimeout))

    fetch('/api/v1/auth/me', { credentials: 'include', cache: 'no-store', signal: sessionController.signal })
      .then((response) => (response.ok ? response.json() : null))
      .then((currentUser) => { if (active) setUser(currentUser) })
      .catch(() => { if (active) setUser(null) })
      .finally(() => {
        clearTimeout(sessionTimeout)
        if (active) setCheckingSession(false)
      })

    return () => {
      active = false
      clearTimeout(healthTimeout)
      clearTimeout(sessionTimeout)
      healthController.abort()
      sessionController.abort()
    }
  }, [])

  async function signIn(credentials) {
    let response
    const controller = new AbortController()
    const timeout = setTimeout(() => controller.abort(), 12000)
    try {
      response = await fetch('/api/v1/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        cache: 'no-store',
        signal: controller.signal,
        body: JSON.stringify(credentials),
      })
    } catch (requestError) {
      setApiStatus('unavailable')
      if (requestError.name === 'AbortError') {
        throw new Error('The sign-in request timed out. Check the connection and try again.')
      }
      throw new Error('Observer could not reach the API. Check the connection and try again.')
    } finally {
      clearTimeout(timeout)
    }

    const payload = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(errorFor(response, payload))
    setApiStatus('available')
    setUser(payload.user)
    navigate(landingPath(payload.user))
  }

  async function signOut() {
    setSigningOut(true)
    try {
      const response = await fetch('/api/v1/auth/logout', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
      })
      if (!response.ok) throw new Error('Sign out failed')
      setUser(null)
    } catch {
      toast.error('Observer could not confirm sign out. Check the connection and try again.')
    } finally {
      setSigningOut(false)
    }
  }

  return (
    <div className="app-shell">
      <Toaster
        position="top-center"
        gutter={8}
        containerStyle={{ top: 16 }}
        toastOptions={{
          duration: 3500,
          icon: <Check size={16} strokeWidth={2.5} color={darkTheme ? '#22d3ee' : '#2563eb'} aria-hidden="true" />,
          style: darkTheme
            ? { ...TOAST_STYLE, background: '#19212c', color: '#f4f7fb', border: '1px solid #354152', boxShadow: '0 10px 30px rgb(0 0 0 / 55%)' }
            : TOAST_STYLE,
          success: { icon: <Check size={16} strokeWidth={2.5} color={darkTheme ? '#22d3ee' : '#2563eb'} aria-hidden="true" /> },
          error: { icon: <X size={16} strokeWidth={2.5} color={darkTheme ? '#ff808e' : '#dc2626'} aria-hidden="true" /> },
        }}
      />
      {user && <ActivityToasts user={user} onSessionExpired={handleSessionExpired} />}
      {checkingSession
        ? <SessionLoading />
        : <ApplicationErrorBoundary key={user?.id || 'signed-out'}>{user
          ? <Workspace user={user} path={path} onNavigate={navigate} onSignOut={signOut} onSessionExpired={handleSessionExpired} onUserUpdated={handleUserUpdated} signingOut={signingOut} theme={theme} onToggleTheme={toggleTheme} />
          : <SignIn onSignIn={signIn} apiStatus={apiStatus} />}</ApplicationErrorBoundary>}
    </div>
  )
}
