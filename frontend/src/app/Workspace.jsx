import { useEffect, useRef, useState } from 'react'
import RestrictedWorkspace from './workspace/RestrictedWorkspace.jsx'
import WorkspacePageContent from './workspace/WorkspacePageContent.jsx'
import WorkspaceSidebar from './workspace/WorkspaceSidebar.jsx'
import WorkspaceTopbar from './workspace/WorkspaceTopbar.jsx'
import { getWorkspaceRoute } from './workspace/getWorkspaceRoute.js'
import useResponsiveTableLabels from './workspace/useResponsiveTableLabels.js'

export default function Workspace({
  user,
  path,
  onNavigate,
  onSignOut,
  onSessionExpired,
  onUserUpdated,
  signingOut,
  theme,
  onToggleTheme,
}) {
  const route = getWorkspaceRoute(user, path)
  const name = user.full_name?.trim() || user.email?.split('@')[0] || 'Observer user'
  const [navigationOpen, setNavigationOpen] = useState(false)
  const canvasRef = useRef(null)
  useResponsiveTableLabels(canvasRef)

  useEffect(() => {
    setNavigationOpen(false)
  }, [path])

  useEffect(() => {
    if (!navigationOpen) return undefined
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setNavigationOpen(false)
    }
    document.documentElement.classList.add('workspace-navigation-open')
    window.addEventListener('keydown', closeOnEscape)
    return () => {
      document.documentElement.classList.remove('workspace-navigation-open')
      window.removeEventListener('keydown', closeOnEscape)
    }
  }, [navigationOpen])

  if (route.noAccess) {
    return (
      <RestrictedWorkspace
        user={user}
        name={name}
        route={route}
        signingOut={signingOut}
        theme={theme}
        onSignOut={onSignOut}
        onToggleTheme={onToggleTheme}
        onNavigate={onNavigate}
      />
    )
  }

  return (
    <div className="workspace-shell">
      <WorkspaceSidebar
        user={user}
        route={route}
        name={name}
        signingOut={signingOut}
        open={navigationOpen}
        onClose={() => setNavigationOpen(false)}
        onSignOut={onSignOut}
        onNavigate={onNavigate}
      />
      {navigationOpen && <div className="workspace-navigation-backdrop" aria-hidden="true" onClick={() => setNavigationOpen(false)} />}
      <div className="workspace-main">
        <WorkspaceTopbar
          user={user}
          name={name}
          route={route}
          theme={theme}
          onToggleTheme={onToggleTheme}
          onNavigate={onNavigate}
          navigationOpen={navigationOpen}
          onOpenNavigation={() => setNavigationOpen(true)}
        />
        <main ref={canvasRef} className="workspace-canvas workspace-canvas-servers">
          <WorkspacePageContent
            route={route}
            user={user}
            theme={theme}
            onNavigate={onNavigate}
            onSessionExpired={onSessionExpired}
            onUserUpdated={onUserUpdated}
          />
          <footer className="canvas-footer"><span>Observer workspace</span><span>Session active</span></footer>
        </main>
      </div>
    </div>
  )
}
