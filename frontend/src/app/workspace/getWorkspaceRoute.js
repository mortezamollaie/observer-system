import { hasFeaturePermission } from '../userAccess.js'

export function getWorkspaceRoute(user, path) {
  const canAccessCommands = hasFeaturePermission(user, 'commands')
  const canAccessDeployments = hasFeaturePermission(user, 'deployments')
  const canAccessContainers = hasFeaturePermission(user, 'containers')

  const installerPage = path === '/installer' || path.startsWith('/installer/')
  const uptimeCreatePage = path === '/uptime/new'
  const uptimePage = path === '/uptime' || uptimeCreatePage
  const dnsChangerPage = path === '/installer/dns'
  const nginxInstallerPage = path === '/installer/nginx'
  const dockerInstallerPage = path === '/installer/docker'
  const dockerSwarmInstallerPage = path === '/installer/docker-swarm'
  const creatingServer = path === '/servers/new'
  const containersPage = path === '/containers' && canAccessContainers
  const containerLogsMatch = canAccessContainers
    ? path.match(/^\/containers\/(\d+)\/([A-Fa-f0-9]{12,64})\/logs$/)
    : null
  const containerTerminalMatch = canAccessContainers
    ? path.match(/^\/containers\/(\d+)\/([A-Fa-f0-9]{12,64})\/terminal$/)
    : null
  const containersWorkspacePage = containersPage || Boolean(containerLogsMatch) || Boolean(containerTerminalMatch)

  const dashboard = path === '/dashboard' && user.is_admin
  const projectPoolConfigurationPage = user.is_admin && path === '/project-pools/configuration'
  const projectPoolProjectsPage = path === '/project-pools/projects'
  const projectPoolProjectCreatePage = path === '/project-pools/projects/new'
  const projectPoolProjectStep2Page = path === '/project-pools/projects/new/step-2'
  const projectPoolProjectStep3Page = path === '/project-pools/projects/new/step-3'
  const projectPoolProjectOperationMatch = path.match(/^\/project-pools\/projects\/([^/]+)\/manage\/(environment|commands|deployment)$/)
  const projectPoolProjectOperationsPage = Boolean(projectPoolProjectOperationMatch)
  const projectPoolProjectsWorkspacePage = projectPoolProjectsPage
    || projectPoolProjectCreatePage
    || projectPoolProjectStep2Page
    || projectPoolProjectStep3Page
    || projectPoolProjectOperationsPage
  const projectPoolRepositoriesPage = user.is_admin && path === '/project-pools/repositories'
  const projectPoolDomainsPage = user.is_admin && path === '/project-pools/domains'
  const projectPoolEnvironmentsPage = path === '/project-pools/environments'
  const reporting = path === '/report'
  const resourceProjectMatch = path.match(/^\/projects\/(\d+)(\/edit)?$/)
  const resourceProjectMode = path === '/projects/new' ? 'new' : resourceProjectMatch?.[2] ? 'edit' : resourceProjectMatch ? 'detail' : 'list'
  const resourceProjectId = resourceProjectMatch?.[1] || null
  const resourceProjectsPage = user.is_admin && (path === '/projects' || path === '/projects/new' || Boolean(resourceProjectMatch))
  const vpnPage = path === '/vpn'
  const telegramPage = path === '/telegram' && user.is_admin
  const canOperateServers = canAccessCommands
  const commandProjectEditMatch = path.match(/^\/commands\/(\d+)\/edit$/)
  const multiServerCommandEditMatch = path.match(/^\/commands\/multi-server\/(\d+)\/edit$/)
  const commandCreatePage = path === '/commands/new' || path === '/commands/multi-server/new'
  const multiServerCommandFormPage = path === '/commands/multi-server/new' || Boolean(multiServerCommandEditMatch)
  const commandHistoryMatch = path.match(/^\/commands\/(\d+)\/runs$/)
  const commandProjectFormPage = path === '/commands/new' || Boolean(commandProjectEditMatch)
  const commandHistoryPage = Boolean(commandHistoryMatch)
  const commandsPage = (
    path === '/commands'
    || commandHistoryPage
    || Boolean(commandProjectEditMatch)
    || Boolean(multiServerCommandEditMatch)
    || (commandCreatePage && user.is_admin)
  ) && canOperateServers

  const notificationsPage = path === '/notifications'
  const smsLogsPage = path === '/sms-logs'
  const settingsPage = path === '/settings'
  const userCreatePage = path === '/users/new' || path === '/collaborators/new'
  const permissionsPage = user.is_admin && (path === '/users/permissions' || path === '/collaborators/permissions')
  const usersPage = user.is_admin && (path === '/users' || path === '/collaborators' || userCreatePage)
  const usersSection = usersPage || permissionsPage
  const informationPage = path === '/information' && user.is_admin
  const architecturePage = path === '/architecture' && user.is_admin
  const arvanDnsAccountsPage = user.is_admin && path === '/dns/accounts'
  const arvanDnsDomainsPage = user.is_admin && path === '/dns/domains'
  const arvanDnsDomainDetailMatch = user.is_admin ? path.match(/^\/dns\/domains\/(\d+)\/([^/]+)$/) : null
  const arvanDnsDomainDetailPage = Boolean(arvanDnsDomainDetailMatch)
  const arvanCloudServersPage = user.is_admin && path === '/arvancloud/cloud-servers'
  const arvanDnsPage = arvanDnsAccountsPage || arvanDnsDomainsPage || arvanDnsDomainDetailPage || arvanCloudServersPage
  const parsPackDnsPage = user.is_admin && path === '/parspack/dns'
  const parsPackDnsZoneDetailMatch = user.is_admin ? path.match(/^\/parspack\/dns\/(\d+)\/([^/]+)$/) : null
  const parsPackDnsZoneDetailPage = Boolean(parsPackDnsZoneDetailMatch)
  const parsPackApiAccessPage = user.is_admin && path === '/parspack/access'
  const parsPackPage = parsPackDnsPage || parsPackDnsZoneDetailPage || parsPackApiAccessPage

  const storagePage = path === '/storage'

  const backupEditMatch = path.match(/^\/backups\/(\d+)\/edit$/)
  const backupNewPage = path === '/backups/new'
  const backupFormPage = backupNewPage || Boolean(backupEditMatch)
  const backupPage = (path === '/backups' || backupFormPage) && user.is_admin

  const autoDeployEditMatch = path.match(/^\/auto-deploy\/(\d+)\/edit$/)
  const autoDeployNewPage = path === '/auto-deploy/new'
  const autoDeployFormPage = autoDeployNewPage || Boolean(autoDeployEditMatch)
  const autoDeployPage = (
    path === '/auto-deploy'
    || (path !== '/auto-deploy/new' && Boolean(autoDeployEditMatch))
    || (autoDeployNewPage && user.is_admin)
  ) && canAccessDeployments

  const gitRepositoriesPage = user.is_admin && path === '/git/repositories'
  const gitPullRequestDetailMatch = path.match(/^\/git\/pull-requests\/(\d+)$/)
  const gitPullRequestDetailPage = user.is_admin && Boolean(gitPullRequestDetailMatch)
  const gitPullRequestsPage = user.is_admin && (path === '/git/pull-requests' || gitPullRequestDetailPage)
  const gitInstallationCallbackPage = user.is_admin && path === '/git/callback'

  const onServerPage = user.is_admin
    && !dashboard
    && !projectPoolConfigurationPage
    && !projectPoolProjectsPage
    && !projectPoolProjectCreatePage
    && !projectPoolProjectStep2Page
    && !projectPoolProjectStep3Page
    && !projectPoolProjectOperationsPage
    && !projectPoolRepositoriesPage
    && !projectPoolDomainsPage
    && !projectPoolEnvironmentsPage
    && !installerPage
    && !uptimePage
    && !creatingServer
    && !containersWorkspacePage
    && !reporting
    && !resourceProjectsPage
    && !vpnPage
    && !telegramPage
    && !commandsPage
    && !notificationsPage
    && !settingsPage
    && !usersSection
    && !informationPage
    && !architecturePage
    && !arvanDnsPage
    && !parsPackPage
    && !storagePage
    && !backupPage
    && !autoDeployPage
    && !gitRepositoriesPage
    && !gitPullRequestsPage
    && !gitInstallationCallbackPage

  return {
    duplicateCommandProjectId: new URLSearchParams(window.location.search).get('duplicate'),
    canAccessCommands,
    canAccessDeployments,
    canAccessContainers,
    canOperateServers,
    noAccess: !user.is_admin && !canAccessCommands && !canAccessDeployments && !canAccessContainers && !projectPoolProjectsWorkspacePage && !projectPoolEnvironmentsPage,
    restrictedPage: !user.is_admin && !(commandsPage || autoDeployPage || containersWorkspacePage || projectPoolProjectsWorkspacePage || projectPoolEnvironmentsPage),
    dashboard,
    projectPoolConfigurationPage,
    projectPoolProjectsPage,
    projectPoolProjectCreatePage,
    projectPoolProjectStep2Page,
    projectPoolProjectStep3Page,
    projectPoolProjectOperationMatch,
    projectPoolProjectOperationsPage,
    projectPoolRepositoriesPage,
    projectPoolDomainsPage,
    projectPoolEnvironmentsPage,
    installerPage,
    uptimeCreatePage,
    uptimePage,
    dnsChangerPage,
    nginxInstallerPage,
    dockerInstallerPage,
    dockerSwarmInstallerPage,
    creatingServer,
    containersPage,
    containerLogsMatch,
    containerTerminalMatch,
    containersWorkspacePage,
    reporting,
    resourceProjectsPage,
    resourceProjectMode,
    resourceProjectId,
    vpnPage,
    telegramPage,
    commandProjectEditMatch,
    multiServerCommandEditMatch,
    commandCreatePage,
    multiServerCommandFormPage,
    commandHistoryMatch,
    commandProjectFormPage,
    commandHistoryPage,
    commandsPage,
    notificationsPage,
    smsLogsPage,
    settingsPage,
    userCreatePage,
    usersPage,
    permissionsPage,
    usersSection,
    informationPage,
    architecturePage,
    arvanDnsAccountsPage,
    arvanDnsDomainsPage,
    arvanDnsDomainDetailMatch,
    arvanDnsDomainDetailPage,
    arvanDnsPage,
    arvanCloudServersPage,
    parsPackDnsPage,
    parsPackDnsZoneDetailMatch,
    parsPackDnsZoneDetailPage,
    parsPackApiAccessPage,
    parsPackPage,
    storagePage,
    backupEditMatch,
    backupFormPage,
    backupPage,
    autoDeployEditMatch,
    autoDeployFormPage,
    autoDeployPage,
    gitRepositoriesPage,
    gitPullRequestDetailMatch,
    gitPullRequestDetailPage,
    gitPullRequestsPage,
    gitInstallationCallbackPage,
    onServerPage,
  }
}
