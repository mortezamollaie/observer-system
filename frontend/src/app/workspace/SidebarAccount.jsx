import { LogOut } from 'lucide-react'
import { initialsFor } from '../userAccess.js'

export default function SidebarAccount({ user, name, signingOut, onSignOut }) {
  return (
    <footer className="sidebar-account">
      <div className="account-avatar" aria-hidden="true">{initialsFor(user)}</div>
      <div className="account-copy">
        <strong title={name}>{name}</strong>
        <span title={user.email}>{user.email}</span>
      </div>
      <button
        className="sign-out-button"
        type="button"
        onClick={onSignOut}
        disabled={signingOut}
        aria-label="Sign out"
        title="Sign out"
      >
        <LogOut size={17} />
      </button>
    </footer>
  )
}
