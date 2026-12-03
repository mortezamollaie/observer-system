import { useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, Eye, EyeOff, KeyRound, LoaderCircle, Pencil, Plus, RefreshCw, UserRoundCheck, UserRoundX } from 'lucide-react'
import toast from 'react-hot-toast'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'

const PAGE_SIZE = 10

function detailFrom(payload, fallback) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return fallback
}

export default function UsersPage({ user, onNavigate, onSessionExpired, onUserUpdated }) {
  const [page, setPage] = useState(1)
  const [reloadToken, setReloadToken] = useState(0)
  const [data, setData] = useState({ items: [], total: 0, page: 1, page_size: PAGE_SIZE })
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [pendingUser, setPendingUser] = useState(null)
  const [updatingUserId, setUpdatingUserId] = useState(null)
  const [editingUser, setEditingUser] = useState(null)
  const [editName, setEditName] = useState('')
  const [editEmail, setEditEmail] = useState('')
  const [savingUserId, setSavingUserId] = useState(null)
  const [passwordUser, setPasswordUser] = useState(null)
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [updatingPasswordUserId, setUpdatingPasswordUserId] = useState(null)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    setLoading(true)
    setLoadError('')

    fetch(`/api/v1/users/page?page=${page}&page_size=${PAGE_SIZE}`, {
      credentials: 'include',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}))
        if (response.status === 401) {
          onSessionExpired()
          throw new Error('Your session has expired. Sign in again.')
        }
        if (!response.ok) throw new Error(detailFrom(payload, 'Could not load users.'))
        return payload
      })
      .then((payload) => { if (active) setData(payload) })
      .catch((error) => {
        if (active && error.name !== 'AbortError') {
          setLoadError(error.message || 'Could not load users.')
          toast.error(error.message || 'Could not load users.')
        }
      })
      .finally(() => { if (active) setLoading(false) })

    return () => {
      active = false
      controller.abort()
    }
  }, [page, reloadToken, onSessionExpired])

  async function confirmStatusChange() {
    if (!pendingUser) return
    setUpdatingUserId(pendingUser.id)
    try {
      const response = await fetch(`/api/v1/users/${pendingUser.id}`, {
        method: 'PATCH',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ is_active: !pendingUser.is_active }),
      })
      const payload = await response.json().catch(() => ({}))
      if (response.status === 401) {
        onSessionExpired()
        throw new Error('Your session has expired. Sign in again.')
      }
      if (!response.ok) throw new Error(detailFrom(payload, 'Could not update this account.'))
      setData((current) => ({ ...current, items: current.items.map((item) => item.id === payload.id ? payload : item) }))
      setPendingUser(null)
      toast.success(payload.is_active ? 'User activated.' : 'User deactivated.')
    } catch (error) {
      toast.error(error.message || 'Could not update this account.')
    } finally {
      setUpdatingUserId(null)
    }
  }

  function openEditDialog(account) {
    setEditingUser(account)
    setEditName(account.full_name || '')
    setEditEmail(account.email || '')
  }

  function closeEditDialog() {
    if (savingUserId) return
    setEditingUser(null)
    setEditName('')
    setEditEmail('')
  }

  async function saveUserDetails(event) {
    event.preventDefault()
    if (!editingUser) return
    const fullName = editName.trim()
    const email = editEmail.trim()
    if (!fullName || !email) {
      toast.error('Enter a name and email address.')
      return
    }

    setSavingUserId(editingUser.id)
    try {
      const response = await fetch(`/api/v1/users/${editingUser.id}`, {
        method: 'PATCH',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ full_name: fullName, email }),
      })
      const payload = await response.json().catch(() => ({}))
      if (response.status === 401) {
        onSessionExpired()
        throw new Error('Your session has expired. Sign in again.')
      }
      if (!response.ok) throw new Error(detailFrom(payload, 'Could not update this user.'))
      setData((current) => ({ ...current, items: current.items.map((item) => item.id === payload.id ? payload : item) }))
      if (payload.id === user.id) onUserUpdated?.(payload)
      setEditingUser(null)
      setEditName('')
      setEditEmail('')
      toast.success('User details updated.')
    } catch (error) {
      toast.error(error.message || 'Could not update this user.')
    } finally {
      setSavingUserId(null)
    }
  }

  function openPasswordDialog(user) {
    setPasswordUser(user)
    setNewPassword('')
    setConfirmPassword('')
    setShowPassword(false)
  }

  function closePasswordDialog() {
    if (updatingPasswordUserId) return
    setPasswordUser(null)
    setNewPassword('')
    setConfirmPassword('')
  }

  async function confirmPasswordChange(event) {
    event.preventDefault()
    if (!passwordUser) return
    if (newPassword !== confirmPassword) {
      toast.error('The passwords do not match.')
      return
    }
    setUpdatingPasswordUserId(passwordUser.id)
    try {
      const response = await fetch(`/api/v1/users/${passwordUser.id}/password`, {
        method: 'PUT',
        credentials: 'include',
        cache: 'no-store',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: newPassword }),
      })
      const payload = await response.json().catch(() => ({}))
      if (response.status === 401) {
        onSessionExpired()
        throw new Error('Your session has expired. Sign in again.')
      }
      if (!response.ok) throw new Error(detailFrom(payload, 'Could not change this password.'))
      const changedOwnPassword = passwordUser.id === user.id
      setPasswordUser(null)
      setNewPassword('')
      setConfirmPassword('')
      setShowPassword(false)
      toast.success(changedOwnPassword ? 'Password changed. Sign in again with your new password.' : 'Password changed. The user must sign in again.')
      if (changedOwnPassword) onSessionExpired()
    } catch (error) {
      toast.error(error.message || 'Could not change this password.')
    } finally {
      setUpdatingPasswordUserId(null)
    }
  }

  const totalPages = Math.max(1, Math.ceil(data.total / PAGE_SIZE))
  const firstItem = data.total ? (page - 1) * PAGE_SIZE + 1 : 0
  const lastItem = Math.min(page * PAGE_SIZE, data.total)

  return (
    <div className="servers-page users-page">
      <header className="servers-page-heading">
        <div>
          <h1>Users</h1>
        </div>
        <button className="server-primary-button" type="button" onClick={() => onNavigate('/users/new')}>
          <Plus size={16} /> Create
        </button>
      </header>

      <section className="user-list-section" aria-label="Users">
        {loadError && <button className="server-secondary-button user-retry" type="button" onClick={() => setReloadToken((token) => token + 1)}><RefreshCw size={14} /> Retry</button>}
        <div className="server-table-scroll user-table-wrap" aria-busy={loading}>
          <table className="server-table user-table">
            <thead>
              <tr><th scope="col">Name</th><th scope="col">Email</th><th scope="col">Status</th><th scope="col"><span className="server-visually-hidden">Actions</span></th></tr>
            </thead>
            <tbody>
              {loading && <tr><td colSpan="4"><LoadingState className="user-table-loading">Loading users</LoadingState></td></tr>}
              {!loading && data.items.map((account) => (
                <tr key={account.id}>
                  <td><strong>{account.full_name || 'Unnamed user'}</strong>{account.is_admin && <span className="user-admin-badge">Admin</span>}</td>
                  <td>{account.email}</td>
                  <td><span className={`user-status${account.is_active ? ' user-status-active' : ' user-status-inactive'}`}><i />{account.is_active ? 'Active' : 'Inactive'}</span></td>
                  <td className="user-actions">
                    <div className="user-row-actions">
                      <button className="server-icon-button user-edit-action" type="button" onClick={() => openEditDialog(account)} disabled={savingUserId === account.id} aria-label={`Edit ${account.full_name}`} title="Edit user">
                        {savingUserId === account.id ? <LoaderCircle className="server-spin" size={15} /> : <Pencil size={15} />}
                      </button>
                      <button className="server-icon-button user-password-action" type="button" onClick={() => openPasswordDialog(account)} disabled={updatingPasswordUserId === account.id} aria-label={`Change password for ${account.full_name}`} title="Change password">
                        {updatingPasswordUserId === account.id ? <LoaderCircle className="server-spin" size={15} /> : <KeyRound size={15} />}
                      </button>
                      {account.id === user.id
                        ? <span className="user-current-user">You</span>
                        : <button className={`user-status-action${account.is_active ? ' is-deactivate' : ''}`} type="button" onClick={() => setPendingUser(account)} aria-label={`${account.is_active ? 'Deactivate' : 'Activate'} ${account.full_name}`}>
                            {account.is_active ? <><UserRoundX size={14} /> Deactivate</> : <><UserRoundCheck size={14} /> Activate</>}
                          </button>}
                    </div>
                  </td>
                </tr>
              ))}
              {!loading && data.items.length === 0 && (
                <tr><td className="user-empty-cell" colSpan="4">No users have been added yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        {!loading && data.total > PAGE_SIZE && (
          <nav className="user-pagination" aria-label="User list pages">
            <span>Showing {firstItem}–{lastItem} of {data.total}</span>
            <div>
              <button className="server-page-button" type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page <= 1} aria-label="Previous page"><ChevronLeft size={17} /></button>
              <span>Page {page} of {totalPages}</span>
              <button className="server-page-button" type="button" onClick={() => setPage((current) => Math.min(totalPages, current + 1))} disabled={page >= totalPages} aria-label="Next page"><ChevronRight size={17} /></button>
            </div>
          </nav>
        )}
      </section>

      {pendingUser && (
        <div className="user-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !updatingUserId) setPendingUser(null) }}>
          <section className="user-modal" role="dialog" aria-modal="true" aria-labelledby="user-status-title" aria-busy={Boolean(updatingUserId)}>
            <h2 id="user-status-title">{pendingUser.is_active ? 'Deactivate' : 'Activate'} account?</h2>
            <p>{pendingUser.is_active ? `${pendingUser.full_name} will no longer be able to sign in.` : `${pendingUser.full_name} will be able to sign in again.`}</p>
            <div>
              <button className="server-secondary-button" type="button" onClick={() => setPendingUser(null)} disabled={Boolean(updatingUserId)}>Cancel</button>
              <button className={`server-primary-button${pendingUser.is_active ? ' user-danger-button' : ''}`} type="button" onClick={confirmStatusChange} disabled={Boolean(updatingUserId)}>
                {updatingUserId ? <LoaderCircle className="server-spin" size={15} /> : null}
                {updatingUserId ? 'Saving…' : pendingUser.is_active ? 'Deactivate account' : 'Activate account'}
              </button>
            </div>
          </section>
        </div>
      )}

      {editingUser && (
        <div className="user-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closeEditDialog() }}>
          <section className="user-modal" role="dialog" aria-modal="true" aria-labelledby="user-edit-title" aria-busy={Boolean(savingUserId)}>
            <h2 id="user-edit-title">Edit user</h2>
            <form className="user-edit-form" onSubmit={saveUserDetails}>
              <label htmlFor="user-edit-name">
                <span>Name</span>
                <input id="user-edit-name" name="full_name" type="text" autoComplete="name" maxLength={120} value={editName} onChange={(event) => setEditName(event.target.value)} required />
              </label>
              <label htmlFor="user-edit-email">
                <span>Email</span>
                <input id="user-edit-email" name="email" type="email" autoComplete="email" maxLength={320} value={editEmail} onChange={(event) => setEditEmail(event.target.value)} required />
              </label>
              <div className="user-password-actions">
                <button className="server-secondary-button" type="button" onClick={closeEditDialog} disabled={Boolean(savingUserId)}>Cancel</button>
                <button className="server-primary-button" type="submit" disabled={Boolean(savingUserId) || !editName.trim() || !editEmail.trim()}>
                  {savingUserId ? <LoaderCircle className="server-spin" size={15} /> : <Pencil size={15} />}
                  {savingUserId ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}

      {passwordUser && (
        <div className="user-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) closePasswordDialog() }}>
          <section className="user-modal" role="dialog" aria-modal="true" aria-labelledby="user-password-title" aria-busy={Boolean(updatingPasswordUserId)}>
            <h2 id="user-password-title">Change password</h2>
            <p>Set a new password for {passwordUser.full_name || passwordUser.email}. {passwordUser.id === user.id ? 'Your existing sessions' : 'Their existing sessions'} will be signed out.</p>
            <form className="user-password-form" onSubmit={confirmPasswordChange}>
              <label className="user-password-field" htmlFor="user-new-password">
                <span>New password</span>
                <div>
                  <input id="user-new-password" name="new_password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" minLength={16} maxLength={256} value={newPassword} onChange={(event) => setNewPassword(event.target.value)} placeholder="At least 16 characters" required />
                  <button type="button" onClick={() => setShowPassword((visible) => !visible)} aria-label={showPassword ? 'Hide passwords' : 'Show passwords'} aria-pressed={showPassword}>{showPassword ? <EyeOff size={16} /> : <Eye size={16} />}</button>
                </div>
                <small>Use at least 16 characters.</small>
              </label>
              <label className="user-password-field" htmlFor="user-confirm-password">
                <span>Confirm password</span>
                <input id="user-confirm-password" name="confirm_password" type={showPassword ? 'text' : 'password'} autoComplete="new-password" minLength={16} maxLength={256} value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} placeholder="Enter the new password again" required />
                {confirmPassword && confirmPassword !== newPassword && <small className="user-password-mismatch">Passwords do not match.</small>}
              </label>
              <div className="user-password-actions">
                <button className="server-secondary-button" type="button" onClick={closePasswordDialog} disabled={Boolean(updatingPasswordUserId)}>Cancel</button>
                <button className="server-primary-button" type="submit" disabled={Boolean(updatingPasswordUserId) || newPassword.length < 16 || confirmPassword.length < 16 || newPassword !== confirmPassword}>
                  {updatingPasswordUserId ? <LoaderCircle className="server-spin" size={15} /> : <KeyRound size={15} />}
                  {updatingPasswordUserId ? 'Saving…' : 'Change password'}
                </button>
              </div>
            </form>
          </section>
        </div>
      )}
    </div>
  )
}
