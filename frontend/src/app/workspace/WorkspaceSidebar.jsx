import {
  Activity,
  Archive,
  Bell,
  Box,
  Cable,
  Database,
  FolderKanban,
  GitBranch,
  GitPullRequest,
  Globe,
  Info,
  LayoutDashboard,
  MessageSquare,
  Network,
  Rocket,
  Send,
  Server as ServerIcon,
  Settings as SettingsIcon,
  ShieldCheck,
  Terminal,
  UsersRound,
  Wrench,
  X,
} from 'lucide-react'
import Brand from '../Brand.jsx'
import SidebarAccount from './SidebarAccount.jsx'

function SidebarNavItem({ item, onNavigate, subitem = false }) {
  const Icon = item.icon
  const className = [
    'sidebar-nav-item',
    subitem && 'sidebar-nav-subitem',
    item.selected && 'sidebar-nav-item-selected',
      item.disabled && 'sidebar-nav-item-disabled',
  ].filter(Boolean).join(' ')

  return (
    <button
      className={className}
      type="button"
      aria-current={item.selected ? 'page' : undefined}
      title={item.disabled ? `${item.label} (coming soon)` : item.label}
      disabled={item.disabled}
      onClick={() => onNavigate(item.path)}
    >
      <Icon size={item.iconSize || (subitem ? 15 : 17)} aria-hidden="true" />
      <span>{item.label}</span>
    </button>
  )
}

function SidebarNavGroup({ id, title, items, onNavigate, subpagesLabel }) {
  return (
    <div className="sidebar-nav-group" role="group" aria-labelledby={`sidebar-group-${id}`}>
      <h2 id={`sidebar-group-${id}`} className="sidebar-nav-group-title">{title}</h2>
      {subpagesLabel
        ? (
          <div className="sidebar-nav-subpages" role="group" aria-label={subpagesLabel}>
            {items.map((item) => <SidebarNavItem key={item.path} item={item} onNavigate={onNavigate} subitem />)}
          </div>
        )
        : items.map((item) => <SidebarNavItem key={item.path} item={item} onNavigate={onNavigate} />)}
    </div>
  )
}

function createAdminGroups(route, user) {
  return [
    {
      id: 'resources',
      title: 'Resources',
      items: [
        { label: 'Servers', path: '/servers', icon: ServerIcon, selected: route.onServerPage },
        { label: 'Report', path: '/report', icon: Activity, selected: route.reporting },
        { label: 'Projects', path: '/projects', icon: FolderKanban, selected: route.resourceProjectsPage },
      ],
    },
    {
      id: 'flow',
      title: 'Flow',
      items: [
        route.canOperateServers && { label: 'Commands', path: '/commands', icon: Terminal, selected: route.commandsPage },
        user.is_admin && { label: 'Deployment', path: '/auto-deploy', icon: Rocket, selected: route.autoDeployPage },
        { label: 'Containers', path: '/containers', icon: Box, selected: route.containersWorkspacePage },
      ].filter(Boolean),
    },
    {
      id: 'project-pools',
      title: 'PROJECT POOLS',
      subpagesLabel: 'Project pools pages',
      items: [
        { label: 'Projects', path: '/project-pools/projects', icon: FolderKanban, selected: route.projectPoolProjectsPage || route.projectPoolProjectCreatePage || route.projectPoolProjectStep2Page || route.projectPoolProjectStep3Page || route.projectPoolProjectOperationsPage },
        user.is_admin && { label: 'Repositories', path: '/project-pools/repositories', icon: GitBranch, selected: route.projectPoolRepositoriesPage },
        user.is_admin && { label: 'Domains', path: '/project-pools/domains', icon: Globe, selected: route.projectPoolDomainsPage },
        user.is_admin && { label: 'Configuration', path: '/project-pools/configuration', icon: SettingsIcon, selected: route.projectPoolConfigurationPage },
      ].filter(Boolean),
    },
    {
      id: 'git',
      title: 'GIT',
      subpagesLabel: 'GIT pages',
      items: [
        {
          label: 'Repositories',
          path: '/git/repositories',
          icon: GitBranch,
          selected: route.gitRepositoriesPage || route.gitInstallationCallbackPage,
        },
        { label: 'Pull Requests', path: '/git/pull-requests', icon: GitPullRequest, selected: route.gitPullRequestsPage },
      ],
    },
    {
      id: 'files',
      title: 'Files',
      items: [
        { label: 'Storage', path: '/storage', icon: Database, selected: route.storagePage },
        user.is_admin && { label: 'Backup', path: '/backups', icon: Archive, selected: route.backupPage },
      ],
    },
    {
      id: 'tools',
      title: 'Tools',
      items: [
        { label: 'Installer', path: '/installer', icon: Wrench, selected: route.installerPage },
        { label: 'Uptime', path: '/uptime', icon: Activity, selected: route.uptimePage },
      ],
    },
    {
      id: 'collaborators',
      title: 'Collaborators',
      subpagesLabel: 'User pages',
      items: [
        { label: 'Users', path: '/users', icon: UsersRound, selected: route.usersPage },
        { label: 'Permissions', path: '/users/permissions', icon: ShieldCheck, selected: route.permissionsPage },
      ],
    },
    /* Temporarily hidden from the sidebar while these provider sections are paused.
    {
      id: 'dns',
      title: 'ArvanCloud',
      subpagesLabel: 'ArvanCloud services',
      items: [
        { label: 'Machine Users', path: '/dns/accounts', icon: KeyRound, selected: route.arvanDnsAccountsPage },
        { label: 'Domains', path: '/dns/domains', icon: Globe2, selected: route.arvanDnsDomainsPage || route.arvanDnsDomainDetailPage },
        { label: 'Cloud Server', path: '/arvancloud/cloud-servers', icon: ServerIcon, selected: route.arvanCloudServersPage },
      ],
    },
    {
      id: 'parspack',
      title: 'ParsPack',
      subpagesLabel: 'ParsPack services',
      items: [
        { label: 'DNS', path: '/parspack/dns', icon: Globe2, selected: route.parsPackDnsPage || route.parsPackDnsZoneDetailPage },
        { label: 'API Access', path: '/parspack/access', icon: KeyRound, selected: route.parsPackApiAccessPage },
      ],
    },
    */
    {
      id: 'notif',
      title: 'Notif',
      items: [
        user.is_admin && { label: 'Telegram', path: '/telegram', icon: Send, selected: route.telegramPage },
        { label: 'Notifications', path: '/notifications', icon: Bell, selected: route.notificationsPage },
        { label: 'SMS Logs', path: '/sms-logs', icon: MessageSquare, selected: route.smsLogsPage },
        { label: 'VPN', path: '/vpn', icon: Cable, selected: route.vpnPage },
      ].filter(Boolean),
    },
    user.is_admin && {
      id: 'general',
      title: 'General',
      items: [
        { label: 'Settings', path: '/settings', icon: SettingsIcon, selected: route.settingsPage },
        { label: 'Informations', path: '/information', icon: Info, selected: route.informationPage },
        { label: 'Architecture', path: '/architecture', icon: Network, selected: route.architecturePage },
      ],
    },
  ].filter(Boolean)
}

function AdminNavigation({ route, user, onNavigate }) {
  const dashboardItem = {
    label: 'Dashboard',
    path: '/dashboard',
    icon: LayoutDashboard,
    selected: route.dashboard,
  }

  return (
    <>
      <SidebarNavItem item={dashboardItem} onNavigate={onNavigate} />
      {createAdminGroups(route, user).map((group) => (
        <SidebarNavGroup key={group.id} {...group} onNavigate={onNavigate} />
      ))}
    </>
  )
}

function UserNavigation({ route, onNavigate }) {
  const projectPoolItems = [
    { label: 'Projects', path: '/project-pools/projects', icon: FolderKanban, selected: route.projectPoolProjectsPage || route.projectPoolProjectCreatePage || route.projectPoolProjectStep2Page || route.projectPoolProjectStep3Page || route.projectPoolProjectOperationsPage },
  ]
  const items = [
    route.canAccessCommands && { label: 'Commands', path: '/commands', icon: Terminal, selected: route.commandsPage },
    route.canAccessDeployments && { label: 'Deployment', path: '/auto-deploy', icon: Rocket, selected: route.autoDeployPage },
    route.canAccessContainers && { label: 'Containers', path: '/containers', icon: Box, selected: route.containersWorkspacePage },
  ].filter(Boolean)

  return (
    <>
      <SidebarNavGroup
        id="project-pools"
        title="PROJECT POOLS"
        subpagesLabel="Project pools pages"
        items={projectPoolItems}
        onNavigate={onNavigate}
      />
      {items.map((item) => <SidebarNavItem key={item.path} item={item} onNavigate={onNavigate} />)}
    </>
  )
}

export default function WorkspaceSidebar({ user, route, name, signingOut, open = false, onClose, onSignOut, onNavigate }) {
  return (
    <aside id="workspace-sidebar" className={`workspace-sidebar${open ? ' is-open' : ''}`} aria-label="Workspace sidebar">
      <header className="sidebar-brand">
        <Brand />
        {onClose && (
          <button className="sidebar-close-button" type="button" onClick={onClose} aria-label="Close navigation">
            <X size={18} aria-hidden="true" />
          </button>
        )}
      </header>
      <nav className="sidebar-navigation" aria-label="Workspace navigation">
        {user.is_admin
          ? <AdminNavigation route={route} user={user} onNavigate={onNavigate} />
          : <UserNavigation route={route} onNavigate={onNavigate} />}
      </nav>
      <SidebarAccount user={user} name={name} signingOut={signingOut} onSignOut={onSignOut} />
    </aside>
  )
}
