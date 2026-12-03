import { useState } from 'react'
import { ArrowLeft, Eye, EyeOff, LoaderCircle, Plus } from 'lucide-react'
import toast from 'react-hot-toast'

function detailFrom(payload, fallback) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return fallback
}

export default function UserCreatePage({ onNavigate, onSessionExpired }) {
  const [form, setForm] = useState({ full_name: '', email: '', password: '', is_active: true })
  const [showPassword, setShowPassword] = useState(false)
  const [creating, setCreating] = useState(false)

  function setField(field, value) {
    setForm((current) => ({ ...current, [field]: value }))
  }

  async function createUser(event) {
    event.preventDefault()
    if (!form.full_name.trim()) {
      toast.error('Enter the user’s name.')
      return
    }
    setCreating(true)
    try {
      const response = await fetch('/api/v1/users', {
        method: 'POST',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          full_name: form.full_name.trim(),
          email: form.email.trim().toLowerCase(),
          password: form.password,
          is_active: form.is_active,
        }),
      })
      const payload = await response.json().catch(() => ({}))
      if (response.status === 401) {
        onSessionExpired()
        throw new Error('Your session has expired. Sign in again.')
      }
      if (!response.ok) throw new Error(detailFrom(payload, 'Could not create this user.'))
      toast.success('User created.')
      onNavigate('/users')
    } catch (error) {
      toast.error(error.message || 'Could not create this user.')
    } finally {
      setCreating(false)
    }
  }

  return (
    <div className="servers-page users-page">
      <header className="servers-page-heading user-create-heading">
        <div>
          <h1>Create user</h1>
        </div>
        <button className="server-secondary-button" type="button" onClick={() => onNavigate('/users')}>
          <ArrowLeft size={15} /> Back to users
        </button>
      </header>

      <section className="user-form-panel" aria-labelledby="user-form-title">
        <div className="user-form-intro">
          <h2 id="user-form-title">Account details</h2>
          <p>New users can sign in but do not have access to workspace data yet.</p>
        </div>
        <form className="user-form" onSubmit={createUser}>
          <label htmlFor="user-name"><span>Full name</span><input id="user-name" name="full_name" autoComplete="name" maxLength="120" value={form.full_name} onChange={(event) => setField('full_name', event.target.value)} placeholder="e.g. Jordan Lee" required /></label>
          <label htmlFor="user-email"><span>Email address</span><input id="user-email" name="email" type="email" autoComplete="email" autoCapitalize="none" spellCheck="false" maxLength="320" value={form.email} onChange={(event) => setField('email', event.target.value)} placeholder="name@company.com" required /></label>
          <label className="user-password-field" htmlFor="user-password"><span>Password</span><div><input id="user-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" minLength="16" maxLength="256" value={form.password} onChange={(event) => setField('password', event.target.value)} placeholder="At least 16 characters" required /><button type="button" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? 'Hide password' : 'Show password'} aria-pressed={showPassword}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button></div><small>Use at least 16 characters.</small></label>
          <div className="user-active-field">
            <div><strong>Account status</strong><small>Inactive accounts cannot sign in to Observer.</small></div>
            <button className={`user-switch${form.is_active ? ' is-active' : ''}`} type="button" role="switch" aria-checked={form.is_active} onClick={() => setField('is_active', !form.is_active)}><span>{form.is_active ? 'Active' : 'Inactive'}</span><i aria-hidden="true" /></button>
          </div>
          <footer className="user-form-actions">
            <button className="server-secondary-button" type="button" onClick={() => onNavigate('/users')} disabled={creating}>Cancel</button>
            <button className="server-primary-button" type="submit" disabled={creating || !form.full_name.trim() || !form.email.trim() || form.password.length < 16}>
              {creating ? <LoaderCircle className="server-spin" size={15} /> : <Plus size={15} />}
              {creating ? 'Creating…' : 'Create user'}
            </button>
          </footer>
        </form>
      </section>
    </div>
  )
}
