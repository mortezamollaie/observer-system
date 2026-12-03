import Brand from '../Brand.jsx'
import SidebarAccount from './SidebarAccount.jsx'
import WorkspaceTopbar from './WorkspaceTopbar.jsx'

export default function RestrictedWorkspace({
  user,
  name,
  route,
  signingOut,
  theme,
  onSignOut,
  onToggleTheme,
  onNavigate,
}) {
  return (
    <div className="workspace-shell">
      <aside className="workspace-sidebar workspace-sidebar-no-access" aria-label="Workspace sidebar">
        <header className="sidebar-brand"><Brand /></header>
        <SidebarAccount user={user} name={name} signingOut={signingOut} onSignOut={onSignOut} />
      </aside>
      <div className="workspace-main">
        <WorkspaceTopbar
          user={user}
          name={name}
          route={route}
          theme={theme}
          onToggleTheme={onToggleTheme}
          onNavigate={onNavigate}
        />
        <main className="workspace-canvas workspace-canvas-servers">
          <div className="restricted-workspace-content" />
          <footer className="canvas-footer"><span>Observer workspace</span><span>Session active</span></footer>
        </main>
      </div>
    </div>
  )
}
