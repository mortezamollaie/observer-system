import { Fragment } from 'react'

function breadcrumbsForRoute(route) {
  const items = [{ label: 'Observer' }]
  if (route.restrictedPage) return items

  const add = (label, path) => items.push({ label, path })
  const addCurrent = (label) => items.push({ label })

  if (route.projectPoolConfigurationPage || route.projectPoolProjectsPage || route.projectPoolProjectCreatePage || route.projectPoolProjectStep2Page || route.projectPoolProjectStep3Page || route.projectPoolProjectOperationsPage || route.projectPoolRepositoriesPage || route.projectPoolDomainsPage || route.projectPoolEnvironmentsPage) {
    addCurrent('PROJECT POOLS')
    if (route.projectPoolProjectOperationsPage) {
      const section = route.projectPoolProjectOperationMatch?.[2]
      add('Projects', '/project-pools/projects')
      addCurrent('Project management')
      addCurrent(section === 'commands' ? 'Commands' : section === 'deployment' ? 'Redeploy' : 'Environment')
    } else if (route.projectPoolProjectCreatePage || route.projectPoolProjectStep2Page || route.projectPoolProjectStep3Page) {
      add('Projects', '/project-pools/projects')
      addCurrent(route.projectPoolProjectStep2Page || route.projectPoolProjectStep3Page ? 'Project setup' : 'Create project')
    } else {
      addCurrent(route.projectPoolConfigurationPage ? 'Configuration' : route.projectPoolProjectsPage ? 'Projects' : route.projectPoolDomainsPage ? 'Domains' : route.projectPoolEnvironmentsPage ? 'Environments' : 'Repositories')
    }
  } else if (route.gitRepositoriesPage || route.gitPullRequestsPage || route.gitInstallationCallbackPage) {
    addCurrent('Tools')
    addCurrent('GIT')
    addCurrent(route.gitPullRequestsPage ? 'Pull Requests' : 'Repositories')
  } else if (route.arvanDnsPage) {
    add('ArvanCloud', '/dns/domains')
    if (route.arvanCloudServersPage) {
      addCurrent('Cloud Server')
    } else if (route.arvanDnsAccountsPage) {
      addCurrent('Machine Users')
    } else if (route.arvanDnsDomainDetailPage) {
      add('Domains', '/dns/domains')
      addCurrent(route.arvanDnsDomainDetailMatch[2])
    } else {
      addCurrent('Domains')
    }
  } else if (route.parsPackPage) {
    if (route.parsPackApiAccessPage) {
      addCurrent('ParsPack')
      addCurrent('API Access')
    } else if (route.parsPackDnsZoneDetailPage) {
      let zoneUuid = route.parsPackDnsZoneDetailMatch[2]
      try { zoneUuid = decodeURIComponent(zoneUuid) } catch { /* Keep the encoded segment visible for an invalid route. */ }
      add('ParsPack', '/parspack/dns')
      add('DNS', '/parspack/dns')
      addCurrent(zoneUuid)
    } else {
      addCurrent('ParsPack')
      addCurrent('DNS')
    }
  } else if (route.permissionsPage) {
    add('Users', '/users')
    addCurrent('Permissions')
  } else if (route.autoDeployPage) {
    if (route.autoDeployFormPage) {
      add('Auto deployment', '/auto-deploy')
      addCurrent(route.autoDeployEditMatch ? 'Edit project' : 'New project')
    } else {
      addCurrent('Auto deployment')
    }
  } else if (route.dashboard) {
    addCurrent('Dashboard')
  } else if (route.installerPage) {
    const installerPageName = route.dnsChangerPage
      ? 'DNS Changer'
      : route.nginxInstallerPage
        ? 'Nginx Installer'
        : route.dockerInstallerPage
          ? 'Docker Installer'
          : route.dockerSwarmInstallerPage
            ? 'Docker Swarm Installer'
            : null

    if (installerPageName) {
      add('Installer', '/installer')
      addCurrent(installerPageName)
    } else {
      addCurrent('Installer')
    }
  } else if (route.uptimePage) {
    if (route.uptimeCreatePage) {
      add('Uptime', '/uptime')
      addCurrent('Add monitor')
    } else {
      addCurrent('Uptime')
    }
  } else if (route.vpnPage) {
    addCurrent('VPN')
  } else if (route.telegramPage) {
    addCurrent('Telegram')
  } else if (route.informationPage) {
    addCurrent('Informations')
  } else if (route.architecturePage) {
    addCurrent('Architecture')
  } else if (route.backupPage) {
    if (route.backupFormPage) {
      add('Backup', '/backups')
      addCurrent(route.backupEditMatch ? 'Edit backup plan' : 'New backup plan')
    } else {
      addCurrent('Backup')
    }
  } else if (route.storagePage) {
    addCurrent('Storage')
  } else if (route.containersWorkspacePage) {
    add('Containers', '/containers')
    if (route.containerLogsMatch) addCurrent('Container logs')
    if (route.containerTerminalMatch) addCurrent('Container terminal')
  } else if (route.resourceProjectsPage) {
    if (route.resourceProjectMode === 'list') addCurrent('Projects')
    else {
      add('Projects', '/projects')
      if (route.resourceProjectMode === 'edit') {
        add('Project details', `/projects/${route.resourceProjectId}`)
        addCurrent('Edit project')
      } else addCurrent(route.resourceProjectMode === 'new' ? 'New project' : 'Project details')
    }
  } else if (route.reporting) {
    addCurrent('Report')
  } else if (route.commandsPage) {
    if (route.commandProjectFormPage || route.multiServerCommandFormPage) {
      add('Commands', '/commands')
      addCurrent(route.multiServerCommandFormPage
        ? route.multiServerCommandEditMatch ? 'Edit MSC' : 'New MSC'
        : route.commandProjectEditMatch ? 'Edit project' : 'New project')
    } else if (route.commandHistoryPage) {
      add('Commands', '/commands')
      addCurrent('Command history')
    } else {
      addCurrent('Commands')
    }
  } else if (route.notificationsPage) {
    addCurrent('Notifications')
  } else if (route.smsLogsPage) {
    addCurrent('SMS Logs')
  } else if (route.settingsPage) {
    addCurrent('Settings')
  } else if (route.usersSection) {
    if (route.userCreatePage) {
      add('Users', '/users')
      addCurrent('Create user')
    } else {
      addCurrent('Users')
    }
  } else {
    add('Servers', '/servers')
    if (route.creatingServer) addCurrent('Add server')
  }

  return items
}

export default function WorkspaceBreadcrumbs({ route, onNavigate }) {
  const items = breadcrumbsForRoute(route)

  return (
    <div className="workspace-location">
      {items.map((item, index) => (
        <Fragment key={`${item.label}:${index}`}>
          {index > 0 && <b aria-hidden="true">/</b>}
          {item.path
            ? <button type="button" onClick={() => onNavigate(item.path)}>{item.label}</button>
            : index === 0
              ? <span>{item.label}</span>
              : <strong>{item.label}</strong>}
        </Fragment>
      ))}
    </div>
  )
}
