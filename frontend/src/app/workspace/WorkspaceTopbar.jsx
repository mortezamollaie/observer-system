import { Menu } from 'lucide-react'
import { initialsFor } from '../userAccess.js'
import WorkspaceBreadcrumbs from './WorkspaceBreadcrumbs.jsx'
import WorkspaceThemeToggle from './WorkspaceThemeToggle.jsx'

export default function WorkspaceTopbar({
  user,
  name,
  route,
  theme,
  onToggleTheme,
  onNavigate,
  navigationOpen = false,
  onOpenNavigation,
}) {
  return (
    <header className="workspace-topbar">
      {onOpenNavigation && (
        <button
          className="workspace-menu-button"
          type="button"
          onClick={onOpenNavigation}
          aria-label="Open navigation"
          aria-expanded={navigationOpen}
          aria-controls="workspace-sidebar"
        >
          <Menu size={19} aria-hidden="true" />
        </button>
      )}
      <WorkspaceBreadcrumbs route={route} onNavigate={onNavigate} />
      <div className="workspace-topbar-right">
        <WorkspaceThemeToggle theme={theme} onToggle={onToggleTheme} />
        <span className="workspace-status"><i aria-hidden="true" /> Connected</span>
        <span className="workspace-avatar" aria-label={name}>{initialsFor(user)}</span>
      </div>
    </header>
  )
}
