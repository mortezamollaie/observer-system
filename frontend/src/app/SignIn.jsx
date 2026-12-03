import { useState } from 'react'
import { ArrowRight, Eye, EyeOff, ShieldCheck } from 'lucide-react'
import toast from 'react-hot-toast'
import Brand from './Brand.jsx'
import SignInPreview from './SignInPreview.jsx'
import { LoadingSpinner } from '../components/ui/LoadingSpinner.jsx'

export default function SignIn({ onSignIn, apiStatus }) {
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

      <SignInPreview />
    </main>
  )
}
