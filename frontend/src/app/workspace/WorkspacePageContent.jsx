import DashboardPage from '../../features/dashboard/DashboardPage.jsx'
import ServersPage from '../../features/servers/ServersPage.jsx'
import ProjectsPage from '../../features/projects/ProjectsPage.jsx'
import ContainersPage from '../../features/servers/ContainersPage.jsx'
import ContainerLogsPage from '../../features/servers/ContainerLogsPage.jsx'
import ContainerTerminalPage from '../../features/servers/ContainerTerminalPage.jsx'
import ServerCreatePage from '../../features/servers/ServerCreatePage.jsx'
import ServerReportsPage from '../../features/servers/ServerReportsPage.jsx'
import ServerCommandsPage from '../../features/backup-console/ServerCommandsPage.jsx'
import CommandProjectFormPage from '../../features/backup-console/CommandProjectFormPage.jsx'
import MultiServerCommandProjectFormPage from '../../features/backup-console/MultiServerCommandProjectFormPage.jsx'
import CommandProjectRunsPage from '../../features/backup-console/CommandProjectRunsPage.jsx'
import NotificationsPage from '../../features/notifications/NotificationsPage.jsx'
import SmsLogsPage from '../../features/notifications/SmsLogsPage.jsx'
import SettingsPage from '../../features/settings/SettingsPage.jsx'
import StoragePage from '../../features/storage/StoragePage.jsx'
import ArvanDnsAccountsPage from '../../features/arvan-dns/ArvanDnsAccountsPage.jsx'
import ArvanDnsDomainsPage from '../../features/arvan-dns/ArvanDnsDomainsPage.jsx'
import ArvanDnsDomainDetailPage from '../../features/arvan-dns/ArvanDnsDomainDetailPage.jsx'
import ArvanCloudServersPage from '../../features/arvan-dns/ArvanCloudServersPage.jsx'
import ParsPackDnsPage from '../../features/parspack/ParsPackDnsPage.jsx'
import ParsPackDnsZonePage from '../../features/parspack/ParsPackDnsZonePage.jsx'
import ParsPackApiAccessPage from '../../features/parspack/ParsPackApiAccessPage.jsx'
import BackupPage from '../../features/backups/BackupPage.jsx'
import BackupFormPage from '../../features/backups/BackupFormPage.jsx'
import AutoDeploymentPage from '../../features/auto-deploy/AutoDeploymentPage.jsx'
import AutoDeploymentFormPage from '../../features/auto-deploy/AutoDeploymentFormPage.jsx'
import GitRepositoriesPage from '../../features/git/RepositoriesPage.jsx'
import PullRequestsPage from '../../features/git/PullRequestsPage.jsx'
import PullRequestDetailPage from '../../features/git/PullRequestDetailPage.jsx'
import GitInstallationCallbackPage from '../../features/git/GitInstallationCallbackPage.jsx'
import VpnPage from '../../features/vpn/VpnPage.jsx'
import TelegramPage from '../../features/telegram/TelegramPage.jsx'
import InformationPage from '../../features/information/InformationPage.jsx'
import ArchitecturePage from '../../features/architecture/ArchitecturePage.jsx'
import InstallerPage from '../../features/installer/InstallerPage.jsx'
import DnsChangerPage from '../../features/installer/DnsChangerPage.jsx'
import DockerInstallerPage from '../../features/installer/DockerInstallerPage.jsx'
import DockerSwarmInstallerPage from '../../features/installer/DockerSwarmInstallerPage.jsx'
import NginxInstallerPage from '../../features/installer/NginxInstallerPage.jsx'
import UptimePage from '../../features/uptime/UptimePage.jsx'
import UsersPage from '../../features/users/UsersPage.jsx'
import UserCreatePage from '../../features/users/UserCreatePage.jsx'
import PermissionsPage from '../../features/users/PermissionsPage.jsx'
import ProjectPoolRepositoriesPage from '../../features/project-pools/RepositoriesPage.jsx'
import ProjectPoolDomainsPage from '../../features/project-pools/DomainsPage.jsx'
import ProjectPoolProjectsPage, { ProjectPoolProjectDomainStep } from '../../features/project-pools/ProjectsPage.jsx'
import ProjectPoolEnvironmentsPage from '../../features/project-pools/EnvironmentsPage.jsx'
import ProjectPoolConfigurationPage from '../../features/project-pools/ConfigurationPage.jsx'

function renderInstallerPage(route, props) {
  if (route.dnsChangerPage) return <DnsChangerPage user={props.user} {...props} />
  if (route.nginxInstallerPage) return <NginxInstallerPage user={props.user} {...props} />
  if (route.dockerInstallerPage) return <DockerInstallerPage user={props.user} {...props} />
  if (route.dockerSwarmInstallerPage) return <DockerSwarmInstallerPage user={props.user} {...props} />
  return <InstallerPage onNavigate={props.onNavigate} />
}

export default function WorkspacePageContent({ route, user, theme, onNavigate, onSessionExpired, onUserUpdated }) {
  const pageProps = { user, onNavigate, onSessionExpired }

  if (route.restrictedPage) return <div className="restricted-workspace-content" />
  if (route.dashboard) return <DashboardPage {...pageProps} />
  if (route.resourceProjectsPage) return <ProjectsPage key={`${route.resourceProjectMode}-${route.resourceProjectId || 'new'}`} mode={route.resourceProjectMode} projectId={route.resourceProjectId} onNavigate={onNavigate} onSessionExpired={onSessionExpired} />
  if (route.projectPoolConfigurationPage) return <ProjectPoolConfigurationPage onNavigate={onNavigate} onSessionExpired={onSessionExpired} />
  if (route.projectPoolProjectStep3Page) return <ProjectPoolProjectDomainStep onNavigate={onNavigate} onSessionExpired={onSessionExpired} />
  if (route.projectPoolProjectOperationsPage) {
    const [, operationFolderId, operationSection] = route.projectPoolProjectOperationMatch
    return <ProjectPoolProjectsPage key={operationSection} user={user} operationFolderId={operationFolderId} operationSection={operationSection} onNavigate={onNavigate} onSessionExpired={onSessionExpired} />
  }
  if (route.projectPoolProjectsPage || route.projectPoolProjectCreatePage || route.projectPoolProjectStep2Page) return <ProjectPoolProjectsPage user={user} isCreatePage={route.projectPoolProjectCreatePage} isStep2={route.projectPoolProjectStep2Page} onNavigate={onNavigate} onSessionExpired={onSessionExpired} />
  if (route.projectPoolEnvironmentsPage) return <ProjectPoolEnvironmentsPage onNavigate={onNavigate} onSessionExpired={onSessionExpired} />
  if (route.projectPoolRepositoriesPage) return <ProjectPoolRepositoriesPage onSessionExpired={onSessionExpired} />
  if (route.projectPoolDomainsPage) return <ProjectPoolDomainsPage onSessionExpired={onSessionExpired} />
  if (route.gitRepositoriesPage) return <GitRepositoriesPage onSessionExpired={onSessionExpired} />
  if (route.gitPullRequestDetailPage) {
    return (
      <PullRequestDetailPage
        pullRequestId={Number(route.gitPullRequestDetailMatch[1])}
        onNavigate={onNavigate}
        onSessionExpired={onSessionExpired}
      />
    )
  }
  if (route.gitPullRequestsPage) return <PullRequestsPage onNavigate={onNavigate} onSessionExpired={onSessionExpired} />
  if (route.gitInstallationCallbackPage) return <GitInstallationCallbackPage onNavigate={onNavigate} onSessionExpired={onSessionExpired} />
  if (route.arvanDnsAccountsPage) return <ArvanDnsAccountsPage onSessionExpired={onSessionExpired} />
  if (route.arvanDnsDomainsPage) return <ArvanDnsDomainsPage onNavigate={onNavigate} onSessionExpired={onSessionExpired} />
  if (route.arvanCloudServersPage) return <ArvanCloudServersPage onSessionExpired={onSessionExpired} />
  if (route.arvanDnsDomainDetailPage) {
    let domain = route.arvanDnsDomainDetailMatch[2]
    try { domain = decodeURIComponent(domain) } catch { /* Keep the encoded segment visible for an invalid route. */ }
    return <ArvanDnsDomainDetailPage accountId={Number(route.arvanDnsDomainDetailMatch[1])} domain={domain} onNavigate={onNavigate} onSessionExpired={onSessionExpired} />
  }
  if (route.parsPackDnsPage) return <ParsPackDnsPage onNavigate={onNavigate} onSessionExpired={onSessionExpired} />
  if (route.parsPackDnsZoneDetailPage) {
    let zoneUuid = route.parsPackDnsZoneDetailMatch[2]
    try { zoneUuid = decodeURIComponent(zoneUuid) } catch { /* Keep the encoded segment visible for an invalid route. */ }
    return <ParsPackDnsZonePage accountId={Number(route.parsPackDnsZoneDetailMatch[1])} zoneUuid={zoneUuid} onNavigate={onNavigate} onSessionExpired={onSessionExpired} />
  }
  if (route.parsPackApiAccessPage) return <ParsPackApiAccessPage onSessionExpired={onSessionExpired} />
  if (route.installerPage) return renderInstallerPage(route, pageProps)
  if (route.uptimePage) return <UptimePage {...pageProps} isCreatePage={route.uptimeCreatePage} />
  if (route.vpnPage) return <VpnPage onSessionExpired={onSessionExpired} />
  if (route.telegramPage) return <TelegramPage onSessionExpired={onSessionExpired} />
  if (route.backupPage && route.backupFormPage) {
    return <BackupFormPage jobId={route.backupEditMatch?.[1] || null} onNavigate={onNavigate} onSessionExpired={onSessionExpired} />
  }
  if (route.backupPage) return <BackupPage onNavigate={onNavigate} onSessionExpired={onSessionExpired} />
  if (route.storagePage) return <StoragePage user={user} onSessionExpired={onSessionExpired} />
  if (route.autoDeployPage && route.autoDeployFormPage) {
    return (
      <AutoDeploymentFormPage
        isAdmin={user.is_admin}
        projectId={route.autoDeployEditMatch?.[1] || null}
        onNavigate={onNavigate}
        onSessionExpired={onSessionExpired}
      />
    )
  }
  if (route.autoDeployPage) return <AutoDeploymentPage isAdmin={user.is_admin} onNavigate={onNavigate} onSessionExpired={onSessionExpired} />
  if (route.containerTerminalMatch) {
    return (
      <ContainerTerminalPage
        serverId={route.containerTerminalMatch[1]}
        containerId={route.containerTerminalMatch[2]}
        theme={theme}
        onNavigate={onNavigate}
        onSessionExpired={onSessionExpired}
      />
    )
  }
  if (route.containerLogsMatch) {
    return (
      <ContainerLogsPage
        serverId={route.containerLogsMatch[1]}
        containerId={route.containerLogsMatch[2]}
        onNavigate={onNavigate}
        onSessionExpired={onSessionExpired}
      />
    )
  }
  if (route.containersPage) return <ContainersPage onNavigate={onNavigate} onSessionExpired={onSessionExpired} />
  if (route.reporting) return <ServerReportsPage user={user} theme={theme} onSessionExpired={onSessionExpired} />
  if (route.commandsPage && route.multiServerCommandFormPage) {
    return (
      <MultiServerCommandProjectFormPage
        isAdmin={user.is_admin}
        canEditExisting={route.canAccessCommands}
        projectId={route.multiServerCommandEditMatch?.[1] || null}
        duplicateProjectId={route.duplicateCommandProjectId}
        onNavigate={onNavigate}
        onSessionExpired={onSessionExpired}
      />
    )
  }
  if (route.commandsPage && route.commandProjectFormPage) {
    return (
      <CommandProjectFormPage
        isAdmin={user.is_admin}
        canEditExisting={route.canAccessCommands}
        projectId={route.commandProjectEditMatch?.[1] || null}
        duplicateProjectId={route.duplicateCommandProjectId}
        onNavigate={onNavigate}
        onSessionExpired={onSessionExpired}
      />
    )
  }
  if (route.commandsPage && route.commandHistoryPage) {
    return <CommandProjectRunsPage projectId={route.commandHistoryMatch?.[1]} onNavigate={onNavigate} onSessionExpired={onSessionExpired} />
  }
  if (route.commandsPage) return <ServerCommandsPage isAdmin={user.is_admin} canEditExisting={route.canAccessCommands} onNavigate={onNavigate} onSessionExpired={onSessionExpired} />
  if (route.notificationsPage) return <NotificationsPage {...pageProps} />
  if (route.smsLogsPage) return <SmsLogsPage onSessionExpired={onSessionExpired} />
  if (route.informationPage) return <InformationPage onSessionExpired={onSessionExpired} />
  if (route.architecturePage) return <ArchitecturePage onNavigate={onNavigate} onSessionExpired={onSessionExpired} />
  if (route.settingsPage) return <SettingsPage user={user} onSessionExpired={onSessionExpired} />
  if (route.permissionsPage) return <PermissionsPage onSessionExpired={onSessionExpired} />
  if (route.usersSection && route.userCreatePage) return <UserCreatePage onNavigate={onNavigate} onSessionExpired={onSessionExpired} />
  if (route.usersSection) return <UsersPage {...pageProps} onUserUpdated={onUserUpdated} />
  if (route.creatingServer) return <ServerCreatePage {...pageProps} />
  return <ServersPage {...pageProps} />
}
