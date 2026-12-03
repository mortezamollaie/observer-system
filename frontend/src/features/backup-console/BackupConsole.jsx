import { lazy, Suspense, useEffect, useState } from 'react'
import toast, { Toaster } from 'react-hot-toast'
import ConfirmDialog from '../../components/ui/ConfirmDialog.jsx'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import { LoadingSpinner, LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import ServerCommandsPage from './ServerCommandsPage.jsx'
import ServerGroupsPage from './ServerGroupsPage.jsx'
import ServerToolsPage from './ServerToolsPage.jsx'
import { LanguageSwitcher } from '../../i18n.jsx'
import {
  Archive, BriefcaseBusiness, Check, ChevronDown, Cloud, Copy, Database,
  Download, Folder, FolderArchive, Globe2, KeyRound, LayoutDashboard, Search,
  LockKeyhole, LogOut, Menu, Plus, RefreshCw, Terminal,
  Server, ShieldCheck, Trash2, UserPlus, UsersRound, Wrench, X,
} from 'lucide-react'

const ServerTerminalPage = lazy(() => import('./ServerTerminalPage.jsx'))

function createErrorToastSetter() {
  return (message) => { if (message) toast.error(message) }
}

function Logo() {
  return <div className="brand-mark"><Archive size={18} strokeWidth={2.4} /></div>
}

function Login({ onLogin }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const setError = createErrorToastSetter()
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [apiStatus, setApiStatus] = useState('checking')

  useEffect(() => {
    let active = true
    fetch('/health').then((response) => {
      if (active) setApiStatus(response.ok ? 'available' : 'unavailable')
    }).catch(() => { if (active) setApiStatus('unavailable') })
    return () => { active = false }
  }, [])

  async function submit(event) {
    event.preventDefault()
    setError('')
    setIsSubmitting(true)
    try {
      await onLogin({ email, password })
    } catch (requestError) {
      setError(requestError.message || 'Unable to sign in. Please try again.')
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <main className="login-shell">
      <section className="login-panel">
        <div className="login-topline"><div className="login-brand"><Logo /><span>Observer</span></div><LanguageSwitcher /></div>
        <div className="login-content">
          <p className="eyebrow">OBSERVER ACCESS</p>
          <h1>Sign in to Observer</h1>
          <p className="muted">One shared account for every monitoring module in your workspace.</p>
          <form onSubmit={submit}>
            <label>Email address<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" required /></label>
            <label>Password<input type="password" value={password} onChange={(event) => setPassword(event.target.value)} autoComplete="current-password" required /></label>

            <button className="primary-button" type="submit" disabled={isSubmitting}>{isSubmitting ? 'Signing in…' : <>Sign in <span>→</span></>}</button>
          </form>
          <p className="login-note"><ShieldCheck size={15} /> Protected, centralized access.</p>
        </div>
      </section>
      <aside className="login-aside">
        <div className="grid-glow" />
        <div className="aside-copy"><p className="eyebrow">UNIFIED OBSERVABILITY</p><h2>One view for the systems that matter.</h2><p>Start with backups today, then bring servers, websites, and the rest of your infrastructure into one workspace.</p></div>
        <div className="mini-status" role="status" aria-live="polite">{apiStatus === 'checking' ? <><LoadingSpinner size={13} /><span className="server-visually-hidden">Checking API availability</span></> : <><span className={`status-dot ${apiStatus === 'unavailable' ? 'offline' : ''}`} /> {apiStatus === 'available' ? 'API is available' : 'API is unavailable'}</>}</div>
      </aside>
    </main>
  )
}

function Sidebar({ module, page, setPage, onModuleChange, onLogout, open, setOpen, user, workspace }) {
  const [expanded, setExpanded] = useState({ backup: false, servers: false })
  const canOperateServers = user.is_admin || user.server_group_roles?.some((membership) => ['operator', 'maintainer'].includes(membership.role))
  const canMaintainServers = user.is_admin || user.server_group_roles?.some((membership) => membership.role === 'maintainer')
  const groups = [
    { id: 'servers', label: 'Servers', icon: Server, links: [['Servers', Server], ...(canOperateServers ? [['Commands', Terminal]] : []), ...(canMaintainServers ? [['Server tools', Wrench], ['SSH terminal', Terminal]] : []), ...(user.is_admin ? [['Access groups', UsersRound]] : [])] },
    { id: 'backup', label: 'Backup', icon: FolderArchive, links: [['Backups', FolderArchive], ['Projects', BriefcaseBusiness], ['Buckets', Folder], ['S3 Accounts', Server]] },
  ]
  const connection = module === 'backup'
    ? { active: workspace.activeAccounts > 0, title: workspace.activeAccounts ? `${workspace.activeAccounts} active S3 account${workspace.activeAccounts === 1 ? '' : 's'}` : 'No active S3 account', detail: `${workspace.bucketCount} configured bucket${workspace.bucketCount === 1 ? '' : 's'}` }
    : { active: workspace.serverCount > 0, title: `${workspace.serverCount} registered server${workspace.serverCount === 1 ? '' : 's'}`, detail: 'Server inventory' }
  return <aside className={`sidebar ${open ? 'is-open' : ''}`}>
    <div className="sidebar-top"><div className="brand"><Logo /><span>Observer</span></div><button className="icon-button close-menu" onClick={() => setOpen(false)}><X size={18} /></button></div>
    <nav><button className={`nav-link global-nav ${page === 'Dashboard' ? 'active' : ''}`} onClick={() => { setPage('Dashboard'); setOpen(false) }}><LayoutDashboard size={18} /><span>Dashboard</span></button>{groups.map((group) => { const GroupIcon = group.icon; const isExpanded = expanded[group.id]; return <section className={`module-nav ${page !== 'Dashboard' && module === group.id ? 'current' : ''}`} key={group.id}><button className="module-nav-trigger" type="button" onClick={() => setExpanded((current) => ({ ...current, [group.id]: !current[group.id] }))}><GroupIcon size={18} /><span>{group.label}</span><ChevronDown className={isExpanded ? 'expanded' : ''} size={16} /></button>{isExpanded && <div className="module-nav-links">{group.links.map(([name, Icon]) => <button key={name} className={`nav-link ${module === group.id && page === name ? 'active' : ''}`} onClick={() => { onModuleChange(group.id, name); setOpen(false) }}><Icon size={17} /><span>{name}</span></button>)}</div>}</section> })}{user.is_admin && <button className={`nav-link global-nav ${page === 'Users' ? 'active' : ''}`} onClick={() => { setPage('Users'); setOpen(false) }}><UsersRound size={18} /><span>Users</span></button>}</nav>
    <div className="sidebar-bottom"><div className="connection" role="status" aria-live="polite"><span className={`status-dot ${connection.active ? '' : 'offline'}`} />{workspace.loading ? <LoadingState className="sidebar-connection-loading" spinnerSize={14}>Loading workspace status</LoadingState> : <div><strong>{connection.title}</strong><small>{connection.detail}</small></div>}</div><div className="user-row"><div className="avatar">{user.email.slice(0, 2).toUpperCase()}</div><div><strong>{user.full_name || user.email.split('@')[0]}</strong><small>Signed in</small></div><button className="icon-button" title="Sign out" onClick={onLogout}><LogOut size={17} /></button></div></div>
  </aside>
}

function Metric({ icon: Icon, title, value, detail, trend }) {
  return <article className="metric"><div className="metric-icon"><Icon size={19} /></div><p>{title}</p><h3>{value}</h3><small className={trend ? 'good' : ''}>{trend && '↗ '}{detail}</small></article>
}

function OverviewStat({ label, value, detail }) {
  return <div className="overview-stat"><dt>{label}</dt><dd>{value}</dd><small>{detail}</small></div>
}

function WorkspaceOverview({ onSessionExpired, onGoServers, onGoBackups }) {
  const [data, setData] = useState({ backups: null, servers: null })
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const setError = createErrorToastSetter()

  async function loadSummary() {
    setRefreshing(true)
    setError('')
    try {
      const [backupResponse, serverResponse] = await Promise.all([
        fetch('/api/v1/backups/dashboard/summary'),
        fetch('/api/v1/servers/dashboard/summary'),
      ])
      if (backupResponse.status === 401 || serverResponse.status === 401) { onSessionExpired(); return }
      const [backupPayload, serverPayload] = await Promise.all([
        backupResponse.json().catch(() => ({})),
        serverResponse.json().catch(() => ({})),
      ])
      if (!backupResponse.ok || !serverResponse.ok) throw new Error('Unable to load the complete workspace summary.')
      setData({ backups: backupPayload, servers: serverPayload })
    } catch (requestError) {
      setError(requestError.message || 'Unable to load the workspace summary.')
    } finally {
      setLoading(false)
      setRefreshing(false)
    }
  }

  useEffect(() => {
    loadSummary()
    const interval = window.setInterval(loadSummary, 60_000)
    return () => window.clearInterval(interval)
  }, [])

  const backups = data.backups
  const servers = data.servers
  const projects = backups?.projects || []
  const serverItems = servers?.servers || []

  return <div className="workspace-overview">
    <section className="page-heading"><div><h1>Infrastructure at a glance</h1><p className="muted">A combined summary of server availability and backup health.</p></div><button className="secondary-button dashboard-refresh" onClick={loadSummary} disabled={refreshing}><RefreshCw size={16} /> {refreshing ? 'Refreshing…' : 'Refresh'}</button></section>

    <section className="overview-summary-grid" aria-label="Infrastructure summary">
      <div className="overview-summary"><h2>Backups</h2><dl><OverviewStat label="Healthy projects" value={backups ? `${backups.healthy_count}/${backups.project_count}` : '—'} detail="Within backup-age policy" /><OverviewStat label="Tracked objects" value={backups ? backups.total_backups : '—'} detail="Across configured buckets" /><OverviewStat label="Protected storage" value={backups ? formatBytes(backups.total_size_bytes) : '—'} detail="Total stored size" /><OverviewStat label="Projects" value={backups ? backups.project_count : '—'} detail="Configured for backup tracking" /></dl></div>
      <div className="overview-summary"><h2>Servers</h2><dl><OverviewStat label="Registered" value={servers ? servers.total_servers : '—'} detail="Active and inactive inventory" /><OverviewStat label="Active" value={servers ? servers.active_servers : '—'} detail="Included in scheduled checks" /><OverviewStat label="SSH reachable" value={servers ? `${servers.ssh_reachable}/${servers.total_servers}` : '—'} detail="Recent successful checks" /><OverviewStat label="SSH keys ready" value={servers ? `${servers.ssh_configured}/${servers.total_servers}` : '—'} detail="Credentials configured" /></dl></div>
    </section>

    <section className="section-heading"><div><h2>Server status</h2><p className="muted">Latest SSH check and connection health.</p></div><button className="text-button" onClick={onGoServers}>Manage servers →</button></section>
    <section className="table-card server-status-card"><div className="table-wrap"><table><thead><tr><th>Server</th><th>Address</th><th>Environment</th><th>Last SSH check</th><th>Status</th></tr></thead><tbody>
      {loading && serverItems.length === 0 ? <tr><td colSpan="5" className="empty-table"><LoadingState className="table-loading-state">Loading server status</LoadingState></td></tr> : serverItems.length === 0 ? <tr><td colSpan="5" className="empty-table">No servers have been registered yet.</td></tr> : serverItems.slice(0, 6).map((server) => { const state = server.is_stale ? 'stale' : server.last_ssh_status; return <tr key={server.id}><td><strong>{server.name}</strong>{server.owner && <><br /><small>{server.owner}</small></>}</td><td>{server.address}</td><td>{server.environment || '—'}</td><td>{formatCheckDate(server.last_ssh_checked_at)}{server.last_ssh_latency_ms !== null && <><br /><small>{server.last_ssh_latency_ms} ms</small></>}</td><td><span className={`badge ${state === 'success' ? 'healthy' : state === 'stale' ? 'stale' : 'missing'}`}><i />{state}</span></td></tr> })}
    </tbody></table></div></section>

    <section className="section-heading"><div><h2>Backup health</h2><p className="muted">Latest backup and inventory health for each project.</p></div><button className="text-button" onClick={onGoBackups}>View backups →</button></section>
    <section className="table-card backup-status-card"><div className="table-wrap"><table><thead><tr><th>Project</th><th>Latest backup</th><th>Last sync</th><th>Objects</th><th>Storage</th><th>Status</th></tr></thead><tbody>
      {loading && projects.length === 0 ? <tr><td colSpan="6" className="empty-table"><LoadingState className="table-loading-state">Loading backup health</LoadingState></td></tr> : projects.length === 0 ? <tr><td colSpan="6" className="empty-table">No backup projects have been configured yet.</td></tr> : projects.slice(0, 6).map((project) => <tr key={project.id}><td><strong>{project.title}</strong><br /><small>{project.address}</small></td><td>{formatDate(project.last_backup_at)}</td><td>{project.last_sync_at ? <>{formatDate(project.last_sync_at)}<br /><small>{project.last_sync_status}</small></> : 'Never synced'}</td><td>{project.backup_count}</td><td>{formatBytes(project.total_size_bytes)}</td><td><span className={`badge ${project.health}`}><i />{project.health}</span></td></tr>)}
    </tbody></table></div></section>
  </div>
}

function Dashboard({ page, setPage, onLogout, user }) {
  const [menuOpen, setMenuOpen] = useState(false)
  const [module, setModule] = useState('backup')
  const [workspace, setWorkspace] = useState({ loading: true, activeAccounts: 0, bucketCount: 0, serverCount: 0 })
  useEffect(() => {
    let active = true
    async function loadStorage() {
      try {
        const [accountsResponse, bucketsResponse, serversResponse] = await Promise.all([fetch('/api/v1/s3-accounts'), fetch('/api/v1/buckets'), fetch('/api/v1/servers')])
        if (accountsResponse.status === 401 || bucketsResponse.status === 401 || serversResponse.status === 401) { onLogout(); return }
        if (!accountsResponse.ok || !bucketsResponse.ok || !serversResponse.ok) throw new Error('Workspace data is unavailable')
        const [accounts, buckets, servers] = await Promise.all([accountsResponse.json(), bucketsResponse.json(), serversResponse.json()])
        if (active) setWorkspace({ loading: false, activeAccounts: accounts.filter((account) => account.is_active).length, bucketCount: buckets.length, serverCount: servers.length })
      } catch {
        if (active) setWorkspace({ loading: false, activeAccounts: 0, bucketCount: 0, serverCount: 0 })
      }
    }
    loadStorage()
    const interval = window.setInterval(loadStorage, 60_000)
    return () => { active = false; window.clearInterval(interval) }
  }, [])
  function switchModule(nextModule, nextPage) {
    setModule(nextModule)
    setPage(nextPage || (nextModule === 'backup' ? 'Backups' : 'Servers'))
    setMenuOpen(false)
  }
  const isAdmin = !!user.is_admin
  const canOperateServers = isAdmin || user.server_group_roles?.some((membership) => ['operator', 'maintainer'].includes(membership.role))
  const canMaintainServers = isAdmin || user.server_group_roles?.some((membership) => membership.role === 'maintainer')
  const pageContent = page === 'Dashboard'
    ? <WorkspaceOverview onSessionExpired={onLogout} onGoServers={() => switchModule('servers', 'Servers')} onGoBackups={() => switchModule('backup', 'Backups')} />
    : module === 'servers'
      ? page === 'Users' ? <UsersPage onSessionExpired={onLogout} /> : page === 'Commands' && canOperateServers ? <ServerCommandsPage isAdmin={isAdmin} onSessionExpired={onLogout} /> : page === 'Access groups' && isAdmin ? <ServerGroupsPage onSessionExpired={onLogout} /> : page === 'Server tools' && canMaintainServers ? <ServerToolsPage onSessionExpired={onLogout} /> : page === 'SSH terminal' && canMaintainServers ? <Suspense fallback={<LoadingState className="terminal-loading-state">Loading terminal</LoadingState>}><ServerTerminalPage onSessionExpired={onLogout} /></Suspense> : <ServersPage isAdmin={isAdmin} onSessionExpired={onLogout} />
      : page === 'Backups' ? <BackupsPage isAdmin={isAdmin} onSessionExpired={onLogout} /> : page === 'Users' ? <UsersPage onSessionExpired={onLogout} /> : page === 'Projects' ? <ProjectsPage isAdmin={isAdmin} onSessionExpired={onLogout} /> : page === 'S3 Accounts' ? <S3AccountsPage isAdmin={isAdmin} onSessionExpired={onLogout} /> : <BucketsPage onSessionExpired={onLogout} />
  return <div className="app-shell"><Sidebar module={module} page={page} setPage={setPage} onModuleChange={switchModule} onLogout={onLogout} open={menuOpen} setOpen={setMenuOpen} user={user} workspace={workspace} /><main className="main-area"><header className="topbar"><button className="icon-button menu-toggle" onClick={() => setMenuOpen(true)}><Menu size={20} /></button><div className="topbar-context"><div className="breadcrumb"><span>{page === 'Users' ? 'Global' : page === 'Dashboard' ? 'Workspace' : module === 'backup' ? 'Backup' : 'Servers'}</span><span>/</span><strong>{page}</strong></div></div><div className="top-actions"><LanguageSwitcher /><div className="header-avatar" title={user.full_name || user.email}>{user.email.slice(0, 2).toUpperCase()}</div></div></header><div className="content">{pageContent}</div></main></div>
}

function formatBytes(value) {
  if (!value) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  const index = Math.min(Math.floor(Math.log(value) / Math.log(1024)), units.length - 1)
  return `${(value / 1024 ** index).toFixed(index ? 1 : 0)} ${units[index]}`
}

function formatDate(value) { return value ? new Intl.DateTimeFormat(document.documentElement.lang === 'fa' ? 'fa-IR' : 'en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : 'No backup yet' }
function formatCheckDate(value) { return value ? formatDate(value) : 'Not checked yet' }

function Overview({ setPage, onSessionExpired }) {
  const [data, setData] = useState(null)
  const setError = createErrorToastSetter()
  async function loadSummary() {
    setError('')
    const response = await fetch('/api/v1/backups/dashboard/summary')
    const payload = await response.json().catch(() => ({}))
    if (response.status === 401) { onSessionExpired(); return }
    if (!response.ok) { setError(payload.detail || 'Unable to load backup summary.'); return }
    setData(payload)
  }
  useEffect(() => { loadSummary() }, [])
  const projects = data?.projects || []
  return <><section className="page-heading"><div><p className="eyebrow">OVERVIEW</p><h1>Backup landscape</h1><p className="muted">Live metadata from your configured projects and storage buckets.</p></div><button className="primary-button compact" onClick={() => setPage('Backups')}><FolderArchive size={17} /> View backups</button></section><section className="metrics-grid"><Metric icon={ShieldCheck} title="Healthy projects" value={data ? `${data.healthy_count}/${data.project_count}` : '—'} detail="Within backup-age policy" trend={data?.healthy_count > 0} /><Metric icon={FolderArchive} title="Tracked backups" value={data ? data.total_backups : '—'} detail="Objects discovered in buckets" /><Metric icon={Database} title="Protected storage" value={data ? formatBytes(data.total_size_bytes) : '—'} detail="Across all project buckets" /><Metric icon={Cloud} title="Projects configured" value={data ? data.project_count : '—'} detail="Ready for bucket assignment" /></section><section className="section-heading"><div><h2>Project backup health</h2><p className="muted">Latest object, sync time, and total inventory per project.</p></div><button className="text-button" onClick={loadSummary}>Refresh →</button></section><section className="table-card"><div className="table-wrap"><table><thead><tr><th>Project</th><th>Bucket</th><th>Last backup</th><th>Last sync</th><th>Backups</th><th>Storage</th><th>Status</th></tr></thead><tbody>{projects.length === 0 ? <tr><td colSpan="7" className="empty-table">No projects have been configured yet.</td></tr> : projects.map((project) => <tr key={project.id}><td><strong>{project.title}</strong><br /><small>{project.address}</small></td><td>{project.bucket_id ? 'Assigned' : 'Not assigned'}</td><td>{formatDate(project.last_backup_at)}</td><td>{project.last_sync_at ? <>{formatDate(project.last_sync_at)}<br /><small>{project.last_sync_status}</small></> : 'Never synced'}</td><td>{project.backup_count}</td><td>{formatBytes(project.total_size_bytes)}</td><td><span className={`badge ${project.health}`}><i />{project.health}</span></td></tr>)}</tbody></table></div></section></>
}

function generatePassword() {
  const characters = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%*'
  const random = new Uint32Array(16)
  crypto.getRandomValues(random)
  return Array.from(random, (value) => characters[value % characters.length]).join('')
}

function UsersPage({ onSessionExpired }) {
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const setError = createErrorToastSetter()
  const [submitting, setSubmitting] = useState(false)
  const [form, setForm] = useState({ full_name: '', email: '', password: '', is_admin: false, is_active: true })
  const [pendingUser, setPendingUser] = useState(null)
  const [copied, setCopied] = useState(false)

  async function request(path, options = {}) {
    const response = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...options.headers } })
    const payload = await response.json().catch(() => ({}))
    if (response.status === 401) { onSessionExpired(); throw new Error('Your session has expired. Please sign in again.') }
    if (!response.ok) throw new Error(payload.detail || 'Something went wrong. Please try again.')
    return payload
  }

  async function loadUsers() {
    setLoading(true)
    setError('')
    try { setUsers(await request('/api/v1/users')) } catch (requestError) { setError(requestError.message) } finally { setLoading(false) }
  }

  useEffect(() => { loadUsers() }, [])

  async function createUser(event) {
    event.preventDefault()
    setSubmitting(true)
    setError('')
    try {
      const user = await request('/api/v1/users', { method: 'POST', body: JSON.stringify(form) })
      setUsers((current) => [user, ...current])
      setForm({ full_name: '', email: '', password: '', is_admin: false, is_active: true })
      toast.success('User created.')
    } catch (requestError) { setError(''); toast.error(requestError.message) } finally { setSubmitting(false) }
  }

  async function toggleUser(user) {
    setError('')
    try {
      const updated = await request(`/api/v1/users/${user.id}`, { method: 'PATCH', body: JSON.stringify({ is_active: !user.is_active }) })
      setUsers((current) => current.map((item) => item.id === user.id ? updated : item))
      toast.success(`User ${updated.is_active ? 'activated' : 'deactivated'}.`)
    } catch (requestError) { setError(''); toast.error(requestError.message) }
  }

  async function copyGeneratedPassword() {
    try {
      await navigator.clipboard.writeText(form.password)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      setError('Unable to copy the password. Please copy it from the password field.')
    }
  }

  return <>
    <section className="page-heading"><div><p className="eyebrow">GLOBAL ACCESS</p><h1>User management</h1><p className="muted">These accounts are shared across every Observer module.</p></div></section>
    <section className="users-layout">
      <article className="create-user-card"><div className="card-heading"><div className="card-icon"><UserPlus size={19} /></div><div><h2>Add a global user</h2><p>Create a shared sign-in account and set its active status.</p></div></div><form className="user-form" onSubmit={createUser}><label>Full name<input required value={form.full_name} onChange={(event) => setForm({ ...form, full_name: event.target.value })} placeholder="e.g. Jordan Lee" /></label><label>Email address<input type="email" required value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} placeholder="jordan@example.com" /></label><label>Password<div className="password-input"><input type="password" required minLength="8" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} placeholder="At least 8 characters" /><button type="button" title="Generate password" onClick={() => { setForm({ ...form, password: generatePassword() }); setCopied(false) }}><KeyRound size={16} /> Generate</button></div><small>Generated passwords stay hidden. {form.password && <button className="copy-password" type="button" onClick={copyGeneratedPassword}><Copy size={13} /> {copied ? 'Copied' : 'Copy generated password'}</button>}</small></label><label className="active-control"><span><strong>Administrator</strong><small>Can manage users, storage credentials, and delete backups.</small></span><input type="checkbox" checked={form.is_admin} onChange={(event) => setForm({ ...form, is_admin: event.target.checked })} /></label><label className="active-control"><span><strong>Active account</strong><small>Allow this user to sign in to Observer.</small></span><input type="checkbox" checked={form.is_active} onChange={(event) => setForm({ ...form, is_active: event.target.checked })} /></label><button className="primary-button" type="submit" disabled={submitting}>{submitting ? 'Creating user…' : <><Plus size={17} /> Create user</>}</button></form></article>
      <article className="users-card"><div className="users-card-header"><div><h2>Global users</h2>{!loading && <p>{users.length} account{users.length === 1 ? '' : 's'} shared across Observer</p>}</div><button className="icon-button refresh-button" title="Refresh users" onClick={loadUsers}><RefreshCw size={17} /></button></div><div className="user-list">{loading ? <LoadingState className="empty-state">Loading users</LoadingState> : users.length === 0 ? <p className="empty-state">No users have been created yet.</p> : users.map((user) => <div className="managed-user" key={user.id}><div className="user-initials">{user.full_name.slice(0, 2).toUpperCase()}</div><div className="managed-user-info"><strong>{user.full_name}{user.is_admin && <small className="admin-badge"> · Admin</small>}</strong><span>{user.email}</span></div><button className={`status-toggle ${user.is_active ? 'enabled' : ''}`} onClick={() => setPendingUser(user)} aria-label={`Set ${user.full_name} ${user.is_active ? 'inactive' : 'active'}`}><i />{user.is_active ? 'Active' : 'Inactive'}</button></div>)}</div></article>
    </section>
    {pendingUser && <ConfirmDialog title={`${pendingUser.is_active ? 'Deactivate' : 'Activate'} ${pendingUser.full_name}?`} description={pendingUser.is_active ? 'This user will no longer be able to sign in.' : 'This user will be able to sign in again.'} confirmLabel={pendingUser.is_active ? 'Deactivate user' : 'Activate user'} destructive={pendingUser.is_active} onCancel={() => setPendingUser(null)} onConfirm={async () => { await toggleUser(pendingUser); setPendingUser(null) }} />}
  </>
}


function ProjectsPage({ isAdmin, onSessionExpired }) {
  const [projects, setProjects] = useState([])
  const [loading, setLoading] = useState(true)
  const setError = createErrorToastSetter()
  const [submitting, setSubmitting] = useState(false)
  const [form, setForm] = useState({ title: '', address: '', description: '', max_backup_age_hours: '24', retention_days: '' })
  const [editingPolicy, setEditingPolicy] = useState(null)
  const [savingPolicy, setSavingPolicy] = useState(false)

  async function request(path, options = {}) {
    const response = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...options.headers } })
    const payload = await response.json().catch(() => ({}))
    if (response.status === 401) { onSessionExpired(); throw new Error('Your session has expired. Please sign in again.') }
    if (!response.ok) throw new Error(payload.detail || 'Something went wrong. Please try again.')
    return payload
  }

  async function loadProjects() {
    setLoading(true); setError('')
    try { setProjects(await request('/api/v1/projects')) } catch (requestError) { setError(requestError.message) } finally { setLoading(false) }
  }
  useEffect(() => { loadProjects() }, [])
  async function createProject(event) {
    event.preventDefault(); setSubmitting(true); setError('')
    try {
      const project = await request('/api/v1/projects', {
        method: 'POST',
        body: JSON.stringify({
          title: form.title,
          address: form.address,
          description: form.description,
          max_backup_age_hours: Number(form.max_backup_age_hours) || 24,
          retention_days: form.retention_days ? Number(form.retention_days) : null,
        }),
      })
      setProjects((current) => [project, ...current])
      setForm({ title: '', address: '', description: '', max_backup_age_hours: '24', retention_days: '' })
      toast.success('Project created.')
    } catch (requestError) { setError(''); toast.error(requestError.message) } finally { setSubmitting(false) }
  }
  async function savePolicy(event) {
    event.preventDefault(); setSavingPolicy(true); setError('')
    try {
      const updated = await request(`/api/v1/projects/${editingPolicy.id}/settings`, {
        method: 'PATCH',
        body: JSON.stringify({
          max_backup_age_hours: Number(editingPolicy.max_backup_age_hours) || 24,
          retention_days: editingPolicy.retention_days ? Number(editingPolicy.retention_days) : null,
        }),
      })
      setProjects((current) => current.map((item) => item.id === updated.id ? updated : item))
      setEditingPolicy(null)
      toast.success('Project policy updated.')
    } catch (requestError) { setError(''); toast.error(requestError.message) } finally { setSavingPolicy(false) }
  }
  return <><section className="page-heading"><div><p className="eyebrow">ORGANIZATION</p><h1>Projects</h1><p className="muted">Register the applications and services whose backups will be monitored.</p></div></section><section className="users-layout"><article className="create-user-card"><div className="card-heading"><div className="card-icon"><BriefcaseBusiness size={19} /></div><div><h2>Add a project</h2><p>Backups can be associated with it later.</p></div></div><form className="user-form" onSubmit={createProject}><label>Project title<input required value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} placeholder="e.g. Customer portal" /></label><label>Address<input required value={form.address} onChange={(event) => setForm({ ...form, address: event.target.value })} placeholder="https://portal.example.com" /><small>URL, hostname, repository, or other identifier.</small></label><label>Description <span className="optional">optional</span><textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="What does this project contain?" /></label><div className="form-columns"><label>Max backup age <span className="optional">hours</span><input type="number" min="1" max="8760" value={form.max_backup_age_hours} onChange={(event) => setForm({ ...form, max_backup_age_hours: event.target.value })} /><small>Marked stale after this long without a new backup.</small></label><label>Retention <span className="optional">days, optional</span><input type="number" min="1" max="3650" value={form.retention_days} onChange={(event) => setForm({ ...form, retention_days: event.target.value })} placeholder="Keep forever" /><small>Older backups are permanently deleted on sync.</small></label></div><button className="primary-button" type="submit" disabled={submitting}>{submitting ? 'Creating project…' : <><Plus size={17} /> Create project</>}</button></form></article><article className="users-card"><div className="users-card-header"><div><h2>Registered projects</h2>{!loading && <p>{projects.length} project{projects.length === 1 ? '' : 's'} registered</p>}</div><button className="icon-button refresh-button" title="Refresh projects" onClick={loadProjects}><RefreshCw size={17} /></button></div><div className="project-list">{loading ? <LoadingState className="empty-state">Loading projects</LoadingState> : projects.length === 0 ? <p className="empty-state">No projects have been registered yet.</p> : projects.map((project) => <div className="project-item" key={project.id}><div className="project-icon"><BriefcaseBusiness size={18} /></div><div><strong>{project.title}</strong><span>{project.address}</span>{project.description && <small>{project.description}</small>}<small>Stale after {project.max_backup_age_hours}h{project.retention_days ? ` · Retention ${project.retention_days}d` : ' · Keeps backups forever'}</small>{isAdmin && <div className="bucket-actions"><button className="text-button" onClick={() => setEditingPolicy({ id: project.id, max_backup_age_hours: String(project.max_backup_age_hours), retention_days: project.retention_days ? String(project.retention_days) : '' })}>Edit policy</button></div>}</div></div>)}</div></article></section>
    {editingPolicy && <div className="modal-backdrop" role="presentation"><section className="confirm-modal bucket-connection-modal" role="dialog" aria-modal="true" aria-labelledby="project-policy-title"><button className="icon-button modal-close" onClick={() => setEditingPolicy(null)}><X size={17} /></button><p className="eyebrow">BACKUP POLICY</p><h2 id="project-policy-title">Edit backup policy</h2><form className="user-form" onSubmit={savePolicy}><label>Max backup age <span className="optional">hours</span><input required type="number" min="1" max="8760" value={editingPolicy.max_backup_age_hours} onChange={(event) => setEditingPolicy({ ...editingPolicy, max_backup_age_hours: event.target.value })} /></label><label>Retention <span className="optional">days, optional</span><input type="number" min="1" max="3650" value={editingPolicy.retention_days} onChange={(event) => setEditingPolicy({ ...editingPolicy, retention_days: event.target.value })} placeholder="Keep forever" /><small>Leave empty to keep backups indefinitely. Expired backups are deleted from S3 permanently on the next sync.</small></label><div className="modal-actions"><button className="secondary-button" type="button" onClick={() => setEditingPolicy(null)}>Cancel</button><button className="primary-button" disabled={savingPolicy} type="submit">{savingPolicy ? 'Saving…' : 'Save policy'}</button></div></form></section></div>}
  </>
}

function ServersOverview({ onSessionExpired, setPage }) {
  const [data, setData] = useState(null)
  const setError = createErrorToastSetter()

  async function loadSummary() {
    setError('')
    const response = await fetch('/api/v1/servers/dashboard/summary')
    const payload = await response.json().catch(() => ({}))
    if (response.status === 401) { onSessionExpired(); return }
    if (!response.ok) { setError(payload.detail || 'Unable to load server summary.'); return }
    setData(payload)
  }

  useEffect(() => { loadSummary() }, [])
  const servers = data?.servers || []
  return <div className="server-page-frame"><section className="page-heading"><div><p className="eyebrow">SERVERS OVERVIEW</p><h1>Server landscape</h1><p className="muted">A live view of registered hosts and their SSH connection readiness.</p></div><button className="primary-button compact" onClick={() => setPage('Servers')}><Server size={17} /> Manage servers</button></section><section className="metrics-grid"><Metric icon={Server} title="Registered servers" value={data ? data.total_servers : '—'} detail="In the server inventory" /><Metric icon={ShieldCheck} title="Active servers" value={data ? data.active_servers : '—'} detail="Available for monitoring" trend={data?.active_servers > 0} /><Metric icon={KeyRound} title="SSH reachable" value={data ? `${data.ssh_reachable}/${data.total_servers}` : '—'} detail="Latest successful SSH checks" trend={data?.ssh_reachable > 0} /><Metric icon={Database} title="SSH keys ready" value={data ? `${data.ssh_configured}/${data.total_servers}` : '—'} detail="Credentials securely configured" /></section><section className="section-heading"><div><h2>Server inventory</h2><p className="muted">Connection metadata only; private keys are never shown.</p></div><button className="text-button" onClick={loadSummary}>Refresh →</button></section><section className="table-card"><div className="table-wrap"><table><thead><tr><th>Server</th><th>Address</th><th>SSH connection</th><th>Last check</th><th>State</th></tr></thead><tbody>{servers.length === 0 ? <tr><td colSpan="5" className="empty-table">No servers have been registered yet.</td></tr> : servers.map((server) => <tr key={server.id}><td><strong>{server.name}</strong>{server.description && <><br /><small>{server.description}</small></>}</td><td>{server.address}</td><td>{server.ssh_username}@{server.address}:{server.ssh_port}<br /><small>Every {server.ssh_check_interval_minutes} min</small></td><td>{formatCheckDate(server.last_ssh_checked_at)}<br /><small>{server.last_ssh_status}{server.last_ssh_latency_ms !== null && ` · ${server.last_ssh_latency_ms} ms`}</small></td><td><span className={`badge ${server.is_stale ? 'stale' : server.last_ssh_status === 'success' ? 'healthy' : 'missing'}`}><i />{server.is_stale ? 'stale' : server.last_ssh_status}</span></td></tr>)}</tbody></table></div></section></div>
}

function ServerOperationsMenu({ server, isAdmin, checking, onDetails, onEdit, onCheck, onConfigureSsh, onToggle, onArchive, onRestore }) {
  function run(event, action) {
    event.currentTarget.closest('details').open = false
    action()
  }

  return <details className="server-operations">
    <summary className="server-operations-trigger">Operations <ChevronDown size={14} /></summary>
    <div className="server-operations-menu">
      <button type="button" onClick={(event) => run(event, onDetails)}>Details</button>
      {isAdmin && !server.is_archived && <>
        <button type="button" onClick={(event) => run(event, onEdit)}>Edit details</button>
        <button type="button" disabled={checking} onClick={(event) => run(event, onCheck)}>{checking ? 'Checking…' : 'Check now'}</button>
        <button type="button" onClick={(event) => run(event, onConfigureSsh)}>Configure SSH</button>
        <button type="button" onClick={(event) => run(event, onToggle)}>{server.is_active ? 'Deactivate' : 'Activate'}</button>
        <button type="button" onClick={(event) => run(event, onArchive)}>Archive</button>
      </>}
      {isAdmin && server.is_archived && <button type="button" onClick={(event) => run(event, onRestore)}>Restore</button>}
    </div>
  </details>
}

function ServersPage({ isAdmin, onSessionExpired }) {
  const [servers, setServers] = useState([])
  const [serverGroups, setServerGroups] = useState([])
  const [loading, setLoading] = useState(true)
  const setError = createErrorToastSetter()
  const [submitting, setSubmitting] = useState(false)
  const [savingServer, setSavingServer] = useState(false)
  const [showArchived, setShowArchived] = useState(false)
  const [search, setSearch] = useState('')
  const [environmentFilter, setEnvironmentFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [pendingServer, setPendingServer] = useState(null)
  const [pendingArchive, setPendingArchive] = useState(null)
  const [editingServer, setEditingServer] = useState(null)
  const [selectedServer, setSelectedServer] = useState(null)
  const [editingConnection, setEditingConnection] = useState(null)
  const [savingConnection, setSavingConnection] = useState(false)
  const [testingConnection, setTestingConnection] = useState(false)
  const [connectionTest, setConnectionTest] = useState(null)
  const [showSshKeyHelp, setShowSshKeyHelp] = useState(false)
  const [checkingServerId, setCheckingServerId] = useState(null)
  const [form, setForm] = useState({ name: '', address: '', description: '', environment: '', owner: '', tags: '', group_id: '', ssh_username: 'root', ssh_port: '22', ssh_private_key: '', ssh_check_interval_minutes: '1', is_active: true })

  useEffect(() => { if (editingConnection) setConnectionTest(null) }, [editingConnection?.id])

  async function request(path, options = {}) {
    const response = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...options.headers } })
    const payload = await response.json().catch(() => ({}))
    if (response.status === 401) { onSessionExpired(); throw new Error('Your session has expired. Please sign in again.') }
    if (!response.ok) throw new Error(payload.detail || 'Something went wrong. Please try again.')
    return payload
  }

  async function loadServers() {
    setLoading(true)
    setError('')
    try {
      const serverData = await request(`/api/v1/servers${showArchived ? '?include_archived=true' : ''}`)
      setServers(serverData)
      if (isAdmin) setServerGroups(await request('/api/v1/server-groups'))
    } catch (requestError) { setError(requestError.message) } finally { setLoading(false) }
  }

  useEffect(() => { loadServers() }, [showArchived])

  async function createServer(event) {
    event.preventDefault()
    setSubmitting(true)
    setError('')
    try {
      const payload = { ...form, group_id: form.group_id ? Number(form.group_id) : null, tags: form.tags.split(',').map((tag) => tag.trim()).filter(Boolean) }
      const server = await request('/api/v1/servers', { method: 'POST', body: JSON.stringify(payload) })
      setServers((current) => [server, ...current])
      setForm({ name: '', address: '', description: '', environment: '', owner: '', tags: '', group_id: '', ssh_username: 'root', ssh_port: '22', ssh_private_key: '', ssh_check_interval_minutes: '1', is_active: true })
      setConnectionTest(null)
      toast.success('Server created.')
    } catch (requestError) { setError(''); toast.error(requestError.message) } finally { setSubmitting(false) }
  }

  async function updateServer(server, changes) {
    setSavingServer(true)
    setError('')
    try {
      const updated = await request(`/api/v1/servers/${server.id}`, { method: 'PATCH', body: JSON.stringify(changes) })
      setServers((current) => current.map((item) => item.id === server.id ? updated : item))
      setEditingServer(null)
      setSelectedServer(updated)
      toast.success('Server updated.')
    } catch (requestError) { setError(''); toast.error(requestError.message) } finally { setSavingServer(false) }
  }

  async function toggleServer(server) {
    setError('')
    try {
      const updated = await request(`/api/v1/servers/${server.id}`, { method: 'PATCH', body: JSON.stringify({ is_active: !server.is_active }) })
      setServers((current) => current.map((item) => item.id === server.id ? updated : item))
      toast.success(`Server ${updated.is_active ? 'activated' : 'deactivated'}.`)
    } catch (requestError) { setError(''); toast.error(requestError.message) }
  }

  async function archiveServer(server, isArchived) {
    setError('')
    try {
      const updated = await request(`/api/v1/servers/${server.id}`, { method: 'PATCH', body: JSON.stringify({ is_archived: isArchived }) })
      setServers((current) => showArchived ? current.map((item) => item.id === server.id ? updated : item).filter((item) => showArchived || !item.is_archived) : current.filter((item) => item.id !== server.id))
      setPendingArchive(null)
      setSelectedServer(null)
      toast.success(isArchived ? 'Server archived.' : 'Server restored.')
    } catch (requestError) { setError(''); toast.error(requestError.message) }
  }

  async function saveConnection(event) {
    event.preventDefault()
    setSavingConnection(true)
    setError('')
    try {
      const updated = await request(`/api/v1/servers/${editingConnection.id}/connection`, { method: 'PATCH', body: JSON.stringify(editingConnection) })
      setServers((current) => current.map((item) => item.id === updated.id ? updated : item))
      setEditingConnection(null)
      toast.success('SSH connection settings saved.')
    } catch (requestError) { setError(''); toast.error(requestError.message) } finally { setSavingConnection(false) }
  }

  async function testConnection(settings) {
    setTestingConnection(true)
    setConnectionTest(null)
    setError('')
    const payload = {
      server_id: settings.id || undefined,
      address: settings.address || undefined,
      group_id: settings.group_id ? Number(settings.group_id) : undefined,
      ssh_username: settings.ssh_username || undefined,
      ssh_port: settings.ssh_port ? Number(settings.ssh_port) : undefined,
      ssh_private_key: settings.ssh_private_key || undefined,
    }
    try {
      const result = await request('/api/v1/servers/test-connection', { method: 'POST', body: JSON.stringify(payload) })
      setConnectionTest(result)
      if (!result.success) toast.error(result.message || 'SSH connection check failed.')
    } catch (requestError) {
      setConnectionTest(null)
      toast.error(requestError.message)
    } finally { setTestingConnection(false) }
  }

  async function checkServer(server) {
    setCheckingServerId(server.id)
    setError('')
    try {
      const result = await request(`/api/v1/servers/${server.id}/check`, { method: 'POST' })
      setServers((current) => current.map((item) => item.id === server.id ? { ...item, last_ssh_status: result.status, last_ssh_error: result.error_message, last_ssh_latency_ms: result.latency_ms, last_ssh_checked_at: result.checked_at, is_stale: false } : item))
      if (result.status === 'failed') setError(`${server.name}: ${result.error_message || 'SSH connection failed.'}`)
    } catch (requestError) { setError(requestError.message) } finally { setCheckingServerId(null) }
  }

  const environments = [...new Set(servers.map((server) => server.environment).filter(Boolean))].sort()
  const visibleServers = servers.filter((server) => {
    const query = search.trim().toLowerCase()
    const matchesSearch = !query || [server.name, server.address, server.owner, server.environment, ...(server.tags || [])].some((value) => value?.toLowerCase().includes(query))
    const matchesEnvironment = !environmentFilter || server.environment === environmentFilter
    const state = server.is_stale ? 'stale' : server.last_ssh_status
    const matchesStatus = !statusFilter || (statusFilter === 'active' ? server.is_active : statusFilter === 'inactive' ? !server.is_active : state === statusFilter)
    return matchesSearch && matchesEnvironment && matchesStatus
  })

  function beginEdit(server) {
    setEditingServer({ ...server, group_id: server.group_id ? String(server.group_id) : '', tags: (server.tags || []).join(', ') })
  }

  return <div className="server-page-frame">
    <section className="page-heading"><div><p className="eyebrow">SERVER INVENTORY</p><h1>Servers</h1><p className="muted">Manage hosts, ownership, and SSH monitoring settings.</p></div><label className="active-control archived-toggle"><span><strong>Show archived</strong></span><input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} /></label></section>

    <section className="users-layout">
      {isAdmin && <article className="create-user-card"><div className="card-heading"><div className="card-icon"><Server size={19} /></div><div><h2>Add a server</h2><p>Register a host and store SSH access securely.</p></div></div><form className="user-form" onSubmit={createServer}>
        <label>Server name<input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="e.g. Production API" /></label>
        <label>Hostname or IP address<input required value={form.address} onChange={(event) => { setForm({ ...form, address: event.target.value }); setConnectionTest(null) }} placeholder="api-01.example.com or 10.0.0.12" /></label>
        <div className="form-columns"><label>Environment<input value={form.environment} onChange={(event) => setForm({ ...form, environment: event.target.value })} placeholder="production" /></label><label>Owner or team<input value={form.owner} onChange={(event) => setForm({ ...form, owner: event.target.value })} placeholder="Platform" /></label></div>
        <label>Tags <span className="optional">comma-separated</span><input value={form.tags} onChange={(event) => setForm({ ...form, tags: event.target.value })} placeholder="api, critical" /></label>
        <label>Server group<CustomSelect value={form.group_id} onChange={(group_id) => { setForm({ ...form, group_id }); setConnectionTest(null) }} options={[{ value: '', label: 'No group · use server credentials' }, ...serverGroups.map((group) => ({ value: String(group.id), label: group.name, detail: group.ssh_credentials_configured ? 'Shared SSH credentials' : 'Role-based access only' }))]} ariaLabel="Assign this server to a team group" /></label>
        <div className="form-columns"><label>SSH username<input required value={form.ssh_username} onChange={(event) => { setForm({ ...form, ssh_username: event.target.value }); setConnectionTest(null) }} /></label><label>SSH port<input required type="number" min="1" max="65535" value={form.ssh_port} onChange={(event) => { setForm({ ...form, ssh_port: event.target.value }); setConnectionTest(null) }} /></label></div>
        <label>SSH and resource interval <span className="optional">minutes</span><input required type="number" min="1" max="10080" value={form.ssh_check_interval_minutes} onChange={(event) => setForm({ ...form, ssh_check_interval_minutes: event.target.value })} /><small>Collects CPU, memory, root disk, and load on each check. Default: 1 minute.</small></label>
        <div className="ssh-key-field"><div className="ssh-key-field-heading"><label htmlFor="new-server-ssh-key">SSH private key</label><button className="ssh-help-button" type="button" aria-label="How to create an SSH key" aria-haspopup="dialog" onClick={() => setShowSshKeyHelp(true)}>i</button></div><textarea id="new-server-ssh-key" required={!serverGroups.find((group) => String(group.id) === form.group_id)?.ssh_credentials_configured} minLength="32" value={form.ssh_private_key} onChange={(event) => { setForm({ ...form, ssh_private_key: event.target.value }); setConnectionTest(null) }} placeholder={serverGroups.find((group) => String(group.id) === form.group_id)?.ssh_credentials_configured ? 'Optional · group SSH key will be used' : '-----BEGIN OPENSSH PRIVATE KEY-----'} /><small>Stored encrypted; group credentials override this key when configured.</small></div>
        <label>Description <span className="optional">optional</span><textarea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} placeholder="Purpose or operational notes" /></label>
        <label className="active-control"><span><strong>Active monitoring target</strong></span><input type="checkbox" checked={form.is_active} onChange={(event) => setForm({ ...form, is_active: event.target.checked })} /></label>
        <div className="ssh-form-actions"><button className="secondary-button" type="button" disabled={testingConnection || !form.address.trim() || !form.ssh_username.trim() || !form.ssh_port || (!form.ssh_private_key && !serverGroups.find((group) => String(group.id) === form.group_id)?.ssh_credentials_configured)} onClick={() => testConnection(form)}>{testingConnection ? 'Testing SSH…' : 'Test SSH connection'}</button><button className="primary-button" type="submit" disabled={submitting}>{submitting ? 'Saving server…' : <><Plus size={17} /> Save server</>}</button></div>
        {connectionTest?.success && <p className="ssh-test-result success" role="status"><strong>✓ Connected</strong> {connectionTest.message}{connectionTest.latency_ms != null && <span> · {connectionTest.latency_ms} ms</span>}</p>}
      </form></article>}
      <article className="users-card"><div className="users-card-header"><div><h2>{showArchived ? 'Server inventory including archives' : 'Registered servers'}</h2><p>{loading ? '' : `${visibleServers.length} of ${servers.length} server${servers.length === 1 ? '' : 's'}`}</p></div><button className="icon-button refresh-button" title="Refresh servers" onClick={loadServers}><RefreshCw size={17} /></button></div>
        <div className="server-filters">
          <label className="server-search-field"><span>Search</span><span className="server-search-control"><Search size={17} aria-hidden="true" /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, address, owner, tag…" aria-label="Search servers by name, address, owner, or tag" />{search && <button type="button" onClick={() => setSearch('')} aria-label="Clear server search"><X size={15} /></button>}</span></label>
          <label><span>Environment</span><CustomSelect value={environmentFilter} onChange={setEnvironmentFilter} ariaLabel="Filter servers by environment" placeholder="All environments" options={[{ value: '', label: 'All environments' }, ...environments.map((environment) => ({ value: environment, label: environment }))]} /></label>
          <label><span>Status</span><CustomSelect value={statusFilter} onChange={setStatusFilter} ariaLabel="Filter servers by status" placeholder="All statuses" options={[{ value: '', label: 'All statuses' }, { value: 'success', label: 'Reachable' }, { value: 'failed', label: 'Failed' }, { value: 'stale', label: 'Stale' }, { value: 'pending', label: 'Not checked' }, { value: 'active', label: 'Active' }, { value: 'inactive', label: 'Inactive' }]} /></label>
        </div>
        <div className="project-list">{loading ? <LoadingState className="empty-state">Loading servers</LoadingState> : visibleServers.length === 0 ? <p className="empty-state">No servers match these filters.</p> : visibleServers.map((server) => {
          const state = server.is_stale ? 'stale' : server.last_ssh_status
          return <div className="project-item" key={server.id}><div className="project-icon"><Server size={18} /></div><div className="server-item-content"><button className="text-button server-name-button" onClick={() => setSelectedServer(server)}><strong>{server.name}</strong></button><span>{server.address}</span><small>{[server.environment, server.owner && `Owner: ${server.owner}`, `${server.ssh_username}@${server.address}:${server.ssh_port}`].filter(Boolean).join(' · ')}</small>{server.tags?.length > 0 && <small className="server-tags">{server.tags.map((tag) => <span className="badge" key={tag}>{tag}</span>)}</small>}<small className={`sync-state ${state}`}>SSH: {formatCheckDate(server.last_ssh_checked_at)} · {state}{server.last_ssh_latency_ms !== null && ` · ${server.last_ssh_latency_ms} ms`}</small>{server.description && <small>{server.description}</small>}<div className="bucket-actions"><ServerOperationsMenu server={server} isAdmin={isAdmin} checking={checkingServerId === server.id} onDetails={() => setSelectedServer(server)} onEdit={() => beginEdit(server)} onCheck={() => checkServer(server)} onConfigureSsh={() => setEditingConnection({ id: server.id, name: server.name, ssh_username: server.ssh_username, ssh_port: String(server.ssh_port), ssh_check_interval_minutes: String(server.ssh_check_interval_minutes), ssh_private_key: '' })} onToggle={() => setPendingServer(server)} onArchive={() => setPendingArchive(server)} onRestore={() => archiveServer(server, false)} /></div></div></div>
        })}</div>
      </article>
    </section>
    {pendingServer && <ConfirmDialog title={`${pendingServer.is_active ? 'Deactivate' : 'Activate'} ${pendingServer.name}?`} description={pendingServer.is_active ? 'This server will be excluded from future monitoring checks.' : 'This server will be available for monitoring configuration.'} confirmLabel={pendingServer.is_active ? 'Deactivate server' : 'Activate server'} destructive={pendingServer.is_active} onCancel={() => setPendingServer(null)} onConfirm={async () => { await toggleServer(pendingServer); setPendingServer(null) }} />}
    {pendingArchive && <ConfirmDialog title={`Archive ${pendingArchive.name}?`} description="The server will leave the active inventory and scheduled checks. You can restore it later." confirmLabel="Archive server" destructive onCancel={() => setPendingArchive(null)} onConfirm={() => archiveServer(pendingArchive, true)} />}
    {editingServer && <div className="modal-backdrop" role="presentation"><section className="confirm-modal bucket-connection-modal" role="dialog" aria-modal="true" aria-labelledby="server-edit-title"><button className="icon-button modal-close" onClick={() => setEditingServer(null)}><X size={17} /></button><p className="eyebrow">SERVER INVENTORY</p><h2 id="server-edit-title">Edit {editingServer.name}</h2><form className="user-form" onSubmit={(event) => { event.preventDefault(); updateServer(editingServer, { name: editingServer.name, address: editingServer.address, description: editingServer.description, environment: editingServer.environment, owner: editingServer.owner, group_id: editingServer.group_id ? Number(editingServer.group_id) : null, tags: editingServer.tags.split(',').map((tag) => tag.trim()).filter(Boolean), ssh_check_interval_minutes: Number(editingServer.ssh_check_interval_minutes) }) }}><label>Name<input required value={editingServer.name} onChange={(event) => setEditingServer({ ...editingServer, name: event.target.value })} /></label><label>Hostname or IP<input required value={editingServer.address} onChange={(event) => setEditingServer({ ...editingServer, address: event.target.value })} /><small>Changing the address clears the pinned SSH host key. Verify the new host key on the next connection.</small></label><div className="form-columns"><label>Environment<input value={editingServer.environment} onChange={(event) => setEditingServer({ ...editingServer, environment: event.target.value })} /></label><label>Owner or team<input value={editingServer.owner} onChange={(event) => setEditingServer({ ...editingServer, owner: event.target.value })} /></label></div><label>Server group<CustomSelect value={editingServer.group_id} onChange={(group_id) => setEditingServer({ ...editingServer, group_id })} options={[{ value: '', label: 'No group · use server credentials' }, ...serverGroups.map((group) => ({ value: String(group.id), label: group.name }))]} ariaLabel="Assign server to a group" /></label><label>Tags <span className="optional">comma-separated</span><input value={editingServer.tags} onChange={(event) => setEditingServer({ ...editingServer, tags: event.target.value })} /></label><label>Description<textarea value={editingServer.description} onChange={(event) => setEditingServer({ ...editingServer, description: event.target.value })} /></label><label>SSH and resource interval <span className="optional">minutes</span><input required type="number" min="1" max="10080" value={editingServer.ssh_check_interval_minutes} onChange={(event) => setEditingServer({ ...editingServer, ssh_check_interval_minutes: event.target.value })} /><small>Each check stores CPU, memory, disk, load, and network rates.</small></label><div className="modal-actions"><button className="secondary-button" type="button" onClick={() => setEditingServer(null)}>Cancel</button><button className="primary-button" disabled={savingServer} type="submit">{savingServer ? 'Saving…' : 'Save changes'}</button></div></form></section></div>}
    {selectedServer && <div className="modal-backdrop" role="presentation"><section className="confirm-modal server-history-modal" role="dialog" aria-modal="true" aria-labelledby="server-details-title"><button className="icon-button modal-close" onClick={() => setSelectedServer(null)} aria-label="Close server details"><X size={17} /></button><p className="eyebrow">SERVER DETAILS</p><h2 id="server-details-title">{selectedServer.name}</h2><dl className="server-details"><dt>Address</dt><dd>{selectedServer.address}:{selectedServer.ssh_port}</dd><dt>Environment</dt><dd>{selectedServer.environment || 'Not set'}</dd><dt>Owner</dt><dd>{selectedServer.owner || 'Not set'}</dd><dt>Tags</dt><dd>{selectedServer.tags?.join(', ') || 'None'}</dd><dt>Description</dt><dd>{selectedServer.description || 'None'}</dd><dt>SSH status</dt><dd>{selectedServer.is_stale ? 'Stale' : selectedServer.last_ssh_status} · {formatCheckDate(selectedServer.last_ssh_checked_at)}{selectedServer.last_ssh_latency_ms !== null && ` · ${selectedServer.last_ssh_latency_ms} ms`}</dd><dt>Monitoring</dt><dd>{selectedServer.is_archived ? 'Archived' : selectedServer.is_active ? 'Active' : 'Inactive'}</dd></dl><ServerHistoryPanel serverId={selectedServer.id} onSessionExpired={onSessionExpired} /><ServerMetricsPanel serverId={selectedServer.id} intervalMinutes={selectedServer.ssh_check_interval_minutes} onSessionExpired={onSessionExpired} /><div className="modal-actions">{isAdmin && !selectedServer.is_archived && <button className="secondary-button" onClick={() => { beginEdit(selectedServer); setSelectedServer(null) }}>Edit</button>}<button className="primary-button" onClick={() => setSelectedServer(null)}>Close</button></div></section></div>}
    {editingConnection && <div className="modal-backdrop" role="presentation"><section className="confirm-modal bucket-connection-modal" role="dialog" aria-modal="true" aria-labelledby="ssh-connection-title"><button className="icon-button modal-close" onClick={() => setEditingConnection(null)}><X size={17} /></button><p className="eyebrow">SSH CONNECTION</p><h2 id="ssh-connection-title">Configure {editingConnection.name}</h2><form className="user-form" onSubmit={saveConnection}><div className="form-columns"><label>SSH username<input required value={editingConnection.ssh_username} onChange={(event) => { setEditingConnection({ ...editingConnection, ssh_username: event.target.value }); setConnectionTest(null) }} /></label><label>SSH port<input required type="number" min="1" max="65535" value={editingConnection.ssh_port} onChange={(event) => { setEditingConnection({ ...editingConnection, ssh_port: event.target.value }); setConnectionTest(null) }} /></label></div><label>SSH and resource interval <span className="optional">minutes</span><input required type="number" min="1" max="10080" value={editingConnection.ssh_check_interval_minutes} onChange={(event) => setEditingConnection({ ...editingConnection, ssh_check_interval_minutes: event.target.value })} /></label><div className="ssh-key-field"><div className="ssh-key-field-heading"><label htmlFor="edit-server-ssh-key">New SSH private key</label><button className="ssh-help-button" type="button" aria-label="How to create an SSH key" aria-haspopup="dialog" onClick={() => setShowSshKeyHelp(true)}>i</button></div><textarea id="edit-server-ssh-key" required minLength="32" value={editingConnection.ssh_private_key} onChange={(event) => { setEditingConnection({ ...editingConnection, ssh_private_key: event.target.value }); setConnectionTest(null) }} placeholder="Paste the private key to replace the stored credential" /></div><div className="ssh-form-actions"><button className="secondary-button" type="button" disabled={testingConnection || editingConnection.ssh_private_key.length < 32} onClick={() => testConnection(editingConnection)}>{testingConnection ? 'Testing SSH…' : 'Test SSH connection'}</button><button className="primary-button" disabled={savingConnection} type="submit">{savingConnection ? 'Saving…' : 'Save SSH connection'}</button></div>{connectionTest?.success && <p className="ssh-test-result success" role="status"><strong>✓ Connected</strong> {connectionTest.message}{connectionTest.latency_ms != null && <span> · {connectionTest.latency_ms} ms</span>}</p>}</form></section></div>}
    {showSshKeyHelp && <SshKeyHelpDialog onClose={() => setShowSshKeyHelp(false)} />}
  </div>
}

function SshKeyHelpDialog({ onClose }) {
  useEffect(() => {
    function closeOnEscape(event) { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [onClose])

  return <div className="modal-backdrop" role="presentation" onClick={(event) => { if (event.target === event.currentTarget) onClose() }}><section className="confirm-modal ssh-key-help-modal" role="dialog" aria-modal="true" aria-labelledby="ssh-key-help-title"><button className="icon-button modal-close" onClick={onClose} aria-label="Close SSH key guide" autoFocus><X size={17} /></button><p className="eyebrow">SSH KEY GUIDE</p><h2 id="ssh-key-help-title">Create an SSH key</h2><p className="ssh-help-intro">Create a key pair on your computer, install the public key on the server, then paste the private key into Observer.</p><ol className="ssh-help-steps"><li><strong>Generate an Ed25519 key pair</strong><p>In Windows PowerShell, run:</p><pre><code>ssh-keygen -t ed25519 -C "observer-server" -f "$env:USERPROFILE\.ssh\observer_server"</code></pre><p>On macOS or Linux, run:</p><pre><code>ssh-keygen -t ed25519 -C "observer-server" -f ~/.ssh/observer_server</code></pre><p>When asked for a passphrase, leave it empty and press Enter twice. Observer cannot unlock passphrase-protected keys.</p></li><li><strong>Add the public key to the server</strong><p>On macOS or Linux, replace <code>USER</code> and <code>SERVER</code> with the SSH account and host:</p><pre><code>ssh-copy-id -i ~/.ssh/observer_server.pub USER@SERVER</code></pre><p>In Windows PowerShell, use:</p><pre><code>Get-Content "$env:USERPROFILE\.ssh\observer_server.pub" | ssh USER@SERVER "mkdir -p ~/.ssh &amp;&amp; chmod 700 ~/.ssh &amp;&amp; cat &gt;&gt; ~/.ssh/authorized_keys &amp;&amp; chmod 600 ~/.ssh/authorized_keys"</code></pre><p>For a non-default SSH port, add <code>-p PORT</code> after <code>ssh</code>.</p></li><li><strong>Paste the private key into Observer</strong><p>Open the file named <code>observer_server</code> (without <code>.pub</code>) in a local text editor and paste its entire contents. The <code>.pub</code> file is the public key; do not paste it here or share your private key.</p></li></ol><div className="ssh-help-note"><strong>Keep your server secure</strong><span>The private key is stored encrypted by Observer. Only install its matching public key on servers you administer.</span></div><div className="modal-actions"><button className="primary-button" onClick={onClose}>Got it</button></div></section></div>
}

function ServerHistoryPanel({ serverId, onSessionExpired }) {
  const [hours, setHours] = useState(168)
  const [history, setHistory] = useState(null)
  const [loading, setLoading] = useState(true)
  const setError = createErrorToastSetter()

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    fetch(`/api/v1/servers/${serverId}/history?hours=${hours}`)
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}))
        if (response.status === 401) { onSessionExpired(); return null }
        if (!response.ok) throw new Error(payload.detail || 'Unable to load SSH check history.')
        return payload
      })
      .then((payload) => { if (active && payload) setHistory(payload) })
      .catch((requestError) => { if (active) setError(requestError.message) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [serverId, hours])

  const timeline = history?.timeline || []
  const latencyValues = timeline.map((bucket) => bucket.average_latency_ms).filter((value) => value !== null)
  const maximumLatency = Math.max(...latencyValues, 1)
  const latencyPoints = timeline.flatMap((bucket, index) => bucket.average_latency_ms === null ? [] : [[
    timeline.length < 2 ? 300 : index / (timeline.length - 1) * 600,
    94 - bucket.average_latency_ms / maximumLatency * 78,
  ]])
  const latencyLine = latencyPoints.map(([x, y]) => `${x},${y}`).join(' ')

  return <section className="server-history" aria-labelledby="server-history-title">
    <div className="server-history-heading"><div><h3 id="server-history-title">SSH availability history</h3><p>Each check is one sample; this is an estimate, not continuous uptime.</p></div><div className="history-ranges" role="group" aria-label="History time range">{[[24, '24h'], [168, '7d'], [720, '30d']].map(([range, label]) => <button key={range} type="button" aria-pressed={hours === range} className={hours === range ? 'active' : ''} onClick={() => setHours(range)}>{label}</button>)}</div></div>

    <div className="history-stats"><div><span>Check success rate</span><strong>{loading && !history ? '—' : history?.availability_percent === null ? '—' : `${history?.availability_percent}%`}</strong></div><div><span>Checks recorded</span><strong>{history?.total_checks ?? '—'}</strong></div><div><span>Average SSH latency</span><strong>{history?.average_latency_ms == null ? '—' : `${history.average_latency_ms} ms`}</strong></div></div>
    {loading && !history ? <LoadingState className="history-message">Loading connection history</LoadingState> : history?.total_checks === 0 ? <p className="history-message">No checks in this period.</p> : <>
      <div className="history-chart-block"><div className="history-chart-title"><strong>Check results</strong><span>{history?.failure_count} failed</span></div><div className="history-timeline" style={{ gridTemplateColumns: `repeat(${timeline.length}, minmax(0, 1fr))` }} role="img" aria-label={`SSH check results over the last ${hours} hours`}>{timeline.map((bucket, index) => <span key={index} className={`history-tick ${bucket.status}`} title={`${new Intl.DateTimeFormat(document.documentElement.lang === 'fa' ? 'fa-IR' : 'en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(bucket.started_at))}: ${bucket.status}${bucket.checks ? ` · ${bucket.successes}/${bucket.checks} successful` : ' · no checks'}`} />)}</div><div className="history-legend"><span><i className="success" /> Reachable</span><span><i className="failed" /> Failed</span><span><i className="unknown" /> No check</span></div></div>
      <div className="history-chart-block latency-chart-block"><div className="history-chart-title"><strong>Average SSH latency</strong><span>{maximumLatency > 1 ? `Scale: 0–${maximumLatency} ms` : 'Milliseconds'}</span></div>{latencyPoints.length ? <svg className="latency-chart" viewBox="0 0 600 110" role="img" aria-label="Average SSH latency over time"><path d="M0 16H600 M0 55H600 M0 94H600" /><polyline points={latencyLine} /></svg> : <p className="history-message compact-message">Latency data is not available for these checks.</p>}</div>
      <div className="history-events"><div className="history-chart-title"><strong>Outage windows</strong><span>{history?.outages?.length || 0} intervals</span></div>{history?.outages?.length ? history.outages.map((outage) => <div className="history-event" key={outage.started_at}><span className={`badge ${outage.ongoing ? 'missing' : 'healthy'}`}><i />{outage.ongoing ? 'Ongoing' : 'Recovered'}</span><time>Started {formatCheckDate(outage.started_at)}</time><span>{outage.resolved_at ? `Ended ${formatCheckDate(outage.resolved_at)}` : 'No recovery check yet'}</span><small>{outage.failed_checks} failed checks · {Math.floor(outage.duration_seconds / 60)} min</small></div>) : <p className="history-message compact-message">No outage intervals were detected in the recorded checks.</p>}</div>
      <div className="history-events"><div className="history-chart-title"><strong>Recent checks</strong><span>{history?.recent_events.length} most recent</span></div>{history?.recent_events.map((event, index) => <div className="history-event" key={`${event.checked_at}-${index}`}><span className={`badge ${event.status === 'success' ? 'healthy' : 'missing'}`}><i />{event.status === 'success' ? 'Reachable' : 'Failed'}</span><time>{formatCheckDate(event.checked_at)}</time><span>{event.latency_ms == null ? '—' : `${event.latency_ms} ms`}</span>{event.error_message && <small>{event.error_message}</small>}</div>)}</div>
    </>}
  </section>
}

function ServerMetricsPanel({ serverId, intervalMinutes, onSessionExpired }) {
  const [hours, setHours] = useState(168)
  const [history, setHistory] = useState(null)
  const [metricKey, setMetricKey] = useState('cpu_percent')
  const [loading, setLoading] = useState(true)
  const setError = createErrorToastSetter()

  useEffect(() => {
    let active = true
    setLoading(true)
    setError('')
    fetch(`/api/v1/servers/${serverId}/metrics?hours=${hours}`)
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}))
        if (response.status === 401) { onSessionExpired(); return null }
        if (!response.ok) throw new Error(payload.detail || 'Unable to load server resource history.')
        return payload
      })
      .then((payload) => { if (active && payload) setHistory(payload) })
      .catch((requestError) => { if (active) setError(requestError.message) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [serverId, hours])

  const metrics = [
    { key: 'cpu_percent', label: 'CPU', unit: '%', max: 100 },
    { key: 'memory_percent', label: 'Memory', unit: '%', max: 100 },
    { key: 'disk_percent', label: 'Root disk', unit: '%', max: 100 },
    { key: 'load_1m', label: 'Load · 1m', unit: '', max: 0 },
    { key: 'network_rx_bytes_per_second', label: 'Network RX', unit: ' B/s', max: 0 },
    { key: 'network_tx_bytes_per_second', label: 'Network TX', unit: ' B/s', max: 0 },
  ]
  const currentMetric = metrics.find((metric) => metric.key === metricKey) || metrics[0]
  const latest = history?.latest_successful_sample
  const timeline = history?.timeline || []
  const values = timeline.map((bucket) => bucket[metricKey]).filter((value) => value !== null)
  const maxValue = currentMetric.max || Math.max(...values, 1)
  const points = timeline.flatMap((bucket, index) => bucket[metricKey] === null ? [] : [[
    timeline.length < 2 ? 300 : index / (timeline.length - 1) * 600,
    94 - Math.min(bucket[metricKey] / maxValue, 1) * 78,
  ]])
  const line = points.map(([x, y]) => `${x},${y}`).join(' ')

  function metricDisplay(metric) {
    if (!latest) return { value: '—', detail: 'Waiting for first sample' }
    if (metric.key === 'cpu_percent') return { value: `${latest.cpu_percent.toFixed(1)}%`, detail: 'Processor usage' }
    if (metric.key === 'memory_percent') return { value: `${latest.memory_percent.toFixed(1)}%`, detail: `${formatBytes(latest.memory_used_bytes)} of ${formatBytes(latest.memory_total_bytes)}` }
    if (metric.key === 'disk_percent') return { value: `${latest.disk_percent.toFixed(1)}%`, detail: `${formatBytes(latest.disk_used_bytes)} of ${formatBytes(latest.disk_total_bytes)} · /` }
    if (metric.key === 'load_1m') return { value: latest.load_1m.toFixed(2), detail: `5m ${latest.load_5m.toFixed(2)} · 15m ${latest.load_15m.toFixed(2)}` }
    return { value: `${formatBytes(latest[metric.key] || 0)}/s`, detail: 'Measured since the previous network sample' }
  }

  return <section className="server-metrics" aria-labelledby="server-metrics-title">
    <div className="server-history-heading"><div><h3 id="server-metrics-title">Resource monitoring</h3><p>Linux host metrics · sampling every {history?.interval_minutes ?? intervalMinutes} minutes</p></div><div className="history-ranges" role="group" aria-label="Resource chart time range">{[[24, '24h'], [168, '7d'], [720, '30d']].map(([range, label]) => <button key={range} type="button" aria-pressed={hours === range} className={hours === range ? 'active' : ''} onClick={() => setHours(range)}>{label}</button>)}</div></div>

    {history?.latest_sample?.status === 'failed' && <p className="metrics-warning" role="status">Latest collection failed at {formatCheckDate(history.latest_sample.collected_at)}: {history.latest_sample.error_message}</p>}
    <div className="resource-metric-tiles">{metrics.map((metric) => { const display = metricDisplay(metric); return <button key={metric.key} type="button" className={`resource-metric-tile ${metricKey === metric.key ? 'active' : ''}`} aria-pressed={metricKey === metric.key} onClick={() => setMetricKey(metric.key)}><span>{metric.label}</span><strong>{display.value}</strong><small>{display.detail}</small></button> })}</div>
    {loading && !history ? <LoadingState className="history-message">Loading resource samples</LoadingState> : history?.total_samples === 0 ? <p className="history-message">No samples in this period.</p> : <>
      {latest && <p className="metrics-last-sample">Latest successful sample: {formatCheckDate(latest.collected_at)}{history?.latest_sample?.status === 'failed' && ' · values shown are from the previous successful sample'}</p>}
      <div className="history-chart-block resource-chart-block"><div className="history-chart-title"><strong>{currentMetric.label} trend</strong><span>{currentMetric.max ? `0–100${currentMetric.unit}` : `0–${maxValue.toFixed(2)}`}</span></div>{points.length ? <svg className="latency-chart resource-chart" viewBox="0 0 600 110" role="img" aria-label={`${currentMetric.label} usage over the last ${hours} hours`}><path d="M0 16H600 M0 55H600 M0 94H600" /><polyline points={line} /></svg> : <p className="history-message compact-message">No successful {currentMetric.label.toLowerCase()} samples in this period.</p>}</div>
      <div className="resource-chart-footer"><span>{history?.total_samples} samples</span><span>{history?.failed_samples} failed collections</span></div>
    </>}
  </section>
}

function BucketsPage({ onSessionExpired }) {
  const [buckets, setBuckets] = useState([])
  const [accounts, setAccounts] = useState([])
  const [projects, setProjects] = useState([])
  const [loading, setLoading] = useState(true)
  const setError = createErrorToastSetter()
  const [submitting, setSubmitting] = useState(false)
  const [form, setForm] = useState({ s3_account_id: '', project_id: '', name: '', endpoint_url: '', region: '', use_path_style: false, prefix: '' })
  const [assignment, setAssignment] = useState({})
  const [editingBucket, setEditingBucket] = useState(null)
  const [savingConnection, setSavingConnection] = useState(false)
  async function request(path, options = {}) {
    const response = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...options.headers } })
    const payload = await response.json().catch(() => ({}))
    if (response.status === 401) { onSessionExpired(); throw new Error('Your session has expired. Please sign in again.') }
    if (!response.ok) throw new Error(payload.detail || 'Something went wrong. Please try again.')
    return payload
  }
  async function loadData() {
    setLoading(true); setError('')
    try { const [bucketData, accountData, projectData] = await Promise.all([request('/api/v1/buckets'), request('/api/v1/s3-accounts'), request('/api/v1/projects')]); setBuckets(bucketData); setAccounts(accountData.filter((account) => account.is_active)); setProjects(projectData.filter((project) => !project.storage_bucket_id)) } catch (requestError) { setError(requestError.message) } finally { setLoading(false) }
  }
  useEffect(() => { loadData() }, [])
  async function createBucket(event) {
    event.preventDefault(); setSubmitting(true); setError('')
    try { const bucket = await request('/api/v1/buckets', { method: 'POST', body: JSON.stringify({ ...form, s3_account_id: Number(form.s3_account_id), project_id: Number(form.project_id) }) }); setBuckets((current) => [bucket, ...current]); setProjects((current) => current.filter((project) => project.id !== bucket.project_id)); setForm({ s3_account_id: '', project_id: '', name: '', endpoint_url: '', region: '', use_path_style: false, prefix: '' }); toast.success('Bucket created.') } catch (requestError) { setError(''); toast.error(requestError.message) } finally { setSubmitting(false) }
  }
  async function assignBucket(bucket) {
    const projectId = assignment[bucket.id]
    if (!projectId) { setError(''); toast.error('Select a project before assigning this bucket.'); return }
    setError('')
    try {
      const updated = await request(`/api/v1/buckets/${bucket.id}/project`, { method: 'PATCH', body: JSON.stringify({ project_id: Number(projectId) }) })
      setBuckets((current) => current.map((item) => item.id === bucket.id ? updated : item))
      setProjects((current) => current.filter((project) => project.id !== updated.project_id))
      toast.success('Bucket assigned to project.')
    } catch (requestError) { setError(''); toast.error(requestError.message) }
  }
  async function saveConnection(event) {
    event.preventDefault()
    setSavingConnection(true)
    setError('')
    try {
      const updated = await request(`/api/v1/buckets/${editingBucket.id}/connection`, { method: 'PATCH', body: JSON.stringify(editingBucket) })
      setBuckets((current) => current.map((item) => item.id === updated.id ? updated : item))
      setEditingBucket(null)
      toast.success('Bucket connection settings saved.')
    } catch (requestError) { setError(''); toast.error(requestError.message) } finally { setSavingConnection(false) }
  }
  const projectOptions = projects.map((project) => ({ value: String(project.id), label: project.title, detail: project.address }))
  return <>
    <section className="page-heading"><div><p className="eyebrow">STORAGE</p><h1>Buckets</h1><p className="muted">Assign one dedicated bucket and its connection settings to each project.</p></div></section>
    <section className="users-layout">
      <article className="create-user-card"><div className="card-heading"><div className="card-icon"><Folder size={19} /></div><div><h2>Add a bucket</h2><p>Connection settings belong to this bucket, not the S3 account.</p></div></div>
        <form className="user-form" onSubmit={createBucket}>
          <label>Project<CustomSelect value={form.project_id} placeholder="Select a project" options={projectOptions} onChange={(project_id) => setForm({ ...form, project_id })} />{projects.length === 0 && !loading && <small>Every project already has a bucket, or create a project first.</small>}</label>
          <label>S3 account<CustomSelect value={form.s3_account_id} placeholder="Select an active S3 account" options={accounts.map((account) => ({ value: String(account.id), label: account.name, detail: account.provider }))} onChange={(s3_account_id) => setForm({ ...form, s3_account_id })} />{accounts.length === 0 && !loading && <small>Create and activate an S3 account first.</small>}</label>
          <label>Bucket name<input required minLength="3" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="e.g. production-backups" /></label>
          <label>Endpoint URL<input type="url" required value={form.endpoint_url} onChange={(event) => setForm({ ...form, endpoint_url: event.target.value })} placeholder="https://s3.example.com" /><small>Provider endpoint or this bucket’s virtual-host URL.</small></label>
          <label>Region <span className="optional">optional</span><input value={form.region} onChange={(event) => setForm({ ...form, region: event.target.value })} placeholder="e.g. ir-thr-at1" /></label>
          <label className="active-control"><span><strong>Use path-style requests</strong><small>Enable only when this bucket’s provider requires bucket paths.</small></span><input type="checkbox" checked={form.use_path_style} onChange={(event) => setForm({ ...form, use_path_style: event.target.checked })} /></label>
          <label>Prefix <span className="optional">optional</span><input value={form.prefix} onChange={(event) => setForm({ ...form, prefix: event.target.value })} placeholder="e.g. daily/postgres" /><small>Only use this when backups are stored under a path in the bucket.</small></label>
          <button className="primary-button" type="submit" disabled={submitting || accounts.length === 0 || projects.length === 0}>{submitting ? 'Saving bucket…' : <><Plus size={17} /> Save bucket</>}</button>
        </form>
      </article>
      <article className="users-card"><div className="users-card-header"><div><h2>Defined buckets</h2>{!loading && <p>{buckets.length} bucket{buckets.length === 1 ? '' : 's'} defined</p>}</div><button className="icon-button refresh-button" title="Refresh buckets" onClick={loadData}><RefreshCw size={17} /></button></div><div className="project-list">{loading ? <LoadingState className="empty-state">Loading buckets</LoadingState> : buckets.length === 0 ? <p className="empty-state">No buckets have been defined yet.</p> : buckets.map((bucket) => <div className="project-item" key={bucket.id}><div className="project-icon"><Folder size={18} /></div><div><strong>{bucket.name}</strong><span>{bucket.project_title} · {bucket.s3_account_name}</span><small>{endpointHost(bucket.endpoint_url)}{bucket.region && ` · ${bucket.region}`}{bucket.use_path_style && ' · Path-style'}</small><small>{bucket.prefix ? `/${bucket.prefix}` : 'Entire bucket'}</small><small className={`sync-state ${bucket.last_sync_status || 'pending'}`}>Last sync: {bucket.last_sync_at ? formatDate(bucket.last_sync_at) : 'Never'}{bucket.last_sync_status && ` · ${bucket.last_sync_status}`}</small><div className="bucket-actions"><button className="text-button" onClick={() => setEditingBucket({ ...bucket })}>Edit connection</button>{!bucket.project_id && <div className="bucket-assignment"><CustomSelect value={assignment[bucket.id] || ''} placeholder="Assign to a project" options={projectOptions} onChange={(projectId) => setAssignment({ ...assignment, [bucket.id]: projectId })} /><button className="secondary-button" onClick={() => assignBucket(bucket)}>Assign</button></div>}</div></div></div>)}</div></article>
    </section>
    {editingBucket && <div className="modal-backdrop" role="presentation"><section className="confirm-modal bucket-connection-modal" role="dialog" aria-modal="true" aria-labelledby="bucket-connection-title"><button className="icon-button modal-close" onClick={() => setEditingBucket(null)}><X size={17} /></button><p className="eyebrow">BUCKET CONNECTION</p><h2 id="bucket-connection-title">Configure {editingBucket.name}</h2><form className="user-form" onSubmit={saveConnection}><label>Bucket name<input required minLength="3" value={editingBucket.name} onChange={(event) => setEditingBucket({ ...editingBucket, name: event.target.value })} /><small>Must exactly match the bucket name in your storage provider.</small></label><label>Endpoint URL<input type="url" required value={editingBucket.endpoint_url} onChange={(event) => setEditingBucket({ ...editingBucket, endpoint_url: event.target.value })} /><small>Provider endpoint or this bucket’s virtual-host URL.</small></label><label>Region <span className="optional">optional</span><input value={editingBucket.region} onChange={(event) => setEditingBucket({ ...editingBucket, region: event.target.value })} /></label><label className="active-control"><span><strong>Use path-style requests</strong><small>Only enable when this bucket requires bucket paths.</small></span><input type="checkbox" checked={editingBucket.use_path_style} onChange={(event) => setEditingBucket({ ...editingBucket, use_path_style: event.target.checked })} /></label><div className="modal-actions"><button className="secondary-button" type="button" onClick={() => setEditingBucket(null)}>Cancel</button><button className="primary-button" disabled={savingConnection} type="submit">{savingConnection ? 'Saving…' : 'Save connection'}</button></div></form></section></div>}
  </>
}

function BackupsPage({ isAdmin, onSessionExpired }) {
  const [backups, setBackups] = useState([])
  const [projects, setProjects] = useState([])
  const [buckets, setBuckets] = useState([])
  const [filters, setFilters] = useState({ project_id: '', bucket_id: '' })
  const [loading, setLoading] = useState(true)
  const setError = createErrorToastSetter()
  const [syncing, setSyncing] = useState(false)
  const [pendingDelete, setPendingDelete] = useState(null)

  async function request(path, options = {}) {
    const response = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...options.headers } })
    const payload = await response.json().catch(() => ({}))
    if (response.status === 401) { onSessionExpired(); throw new Error('Your session has expired. Please sign in again.') }
    if (!response.ok) throw new Error(payload.detail || 'Something went wrong. Please try again.')
    return payload
  }
  async function loadData(nextFilters = filters) {
    setLoading(true); setError('')
    const params = new URLSearchParams()
    if (nextFilters.project_id) params.set('project_id', nextFilters.project_id)
    if (nextFilters.bucket_id) params.set('bucket_id', nextFilters.bucket_id)
    try {
      const [backupData, projectData, bucketData] = await Promise.all([request(`/api/v1/backups?${params}`), request('/api/v1/projects'), request('/api/v1/buckets')])
      setBackups(backupData); setProjects(projectData); setBuckets(bucketData)
    } catch (requestError) { setError(requestError.message) } finally { setLoading(false) }
  }
  useEffect(() => { loadData() }, [])
  function setFilter(key, value) { const next = { ...filters, [key]: value, ...(key === 'project_id' ? { bucket_id: '' } : {}) }; setFilters(next); loadData(next) }
  async function syncSelectedBucket() {
    if (!filters.bucket_id) { setError(''); toast.error('Select a bucket before starting a sync.'); return }
    setSyncing(true); setError('')
    try {
      const run = await request(`/api/v1/backups/sync/${filters.bucket_id}`, { method: 'POST' })
      if (run.status === 'failed') {
        setError('')
        toast.error(run.error_message || 'Backup sync failed.')
        return
      }
      await loadData()
      toast.success('Backup sync completed.')
    } catch (requestError) { setError(''); toast.error(requestError.message) } finally { setSyncing(false) }
  }
  async function downloadBackup(backup) {
    try { const payload = await request(`/api/v1/backups/object/${backup.id}/download`); window.open(payload.url, '_blank', 'noopener,noreferrer') } catch (requestError) { setError(requestError.message) }
  }
  async function deleteBackup(backup) {
    try { await request(`/api/v1/backups/object/${backup.id}`, { method: 'DELETE' }); setBackups((current) => current.filter((item) => item.id !== backup.id)); toast.success('Backup deleted.') } catch (requestError) { setError(''); toast.error(requestError.message) }
  }
  const projectOptions = projects.map((project) => ({ value: String(project.id), label: project.title, detail: project.address }))
  const bucketOptions = buckets.filter((bucket) => !filters.project_id || String(bucket.project_id) === filters.project_id).map((bucket) => ({ value: String(bucket.id), label: bucket.name, detail: bucket.project_title }))
  return <><section className="page-heading"><div><p className="eyebrow">BACKUP INVENTORY</p><h1>Backups</h1><p className="muted">Sync object metadata, download a backup, or permanently delete it from S3.</p></div><button className="primary-button compact" disabled={syncing} onClick={syncSelectedBucket}><RefreshCw size={16} /> {syncing ? 'Syncing…' : 'Sync selected bucket'}</button></section><section className="table-card backup-inventory"><div className="table-toolbar custom-filter-bar"><CustomSelect value={filters.project_id} placeholder="All projects" options={projectOptions} onChange={(project_id) => setFilter('project_id', project_id)} /><CustomSelect value={filters.bucket_id} placeholder="Select a bucket" options={bucketOptions} onChange={(bucket_id) => setFilter('bucket_id', bucket_id)} /><button className="secondary-button" onClick={() => { const next = { project_id: '', bucket_id: '' }; setFilters(next); loadData(next) }}>Clear filters</button></div><div className="table-wrap"><table><thead><tr><th>Backup object</th><th>Project</th><th>Bucket</th><th>Size</th><th>Last modified</th><th /></tr></thead><tbody>{loading ? <tr><td colSpan="6" className="empty-table"><LoadingState className="table-loading-state">Loading backups</LoadingState></td></tr> : backups.length === 0 ? <tr><td colSpan="6" className="empty-table">No backup objects found. Choose a bucket and run a sync.</td></tr> : backups.map((backup) => <tr key={backup.id}><td><strong>{backup.object_key}</strong></td><td>{backup.project_title}</td><td>{backup.bucket_name}</td><td>{formatBytes(backup.size_bytes)}</td><td>{formatDate(backup.last_modified)}</td><td><div className="backup-actions"><button className="icon-button" title="Download backup" onClick={() => downloadBackup(backup)}><Download size={17} /></button>{isAdmin && <button className="icon-button danger-icon" title="Delete backup" onClick={() => setPendingDelete(backup)}><Trash2 size={17} /></button>}</div></td></tr>)}</tbody></table></div></section>{pendingDelete && <ConfirmDialog title={`Delete ${pendingDelete.object_key}?`} description="This permanently deletes the object from the S3 bucket. This cannot be undone." confirmLabel="Delete backup" destructive onCancel={() => setPendingDelete(null)} onConfirm={async () => { await deleteBackup(pendingDelete); setPendingDelete(null) }} />}</>
}

function endpointHost(url) {
  try { return new URL(url).host } catch { return url }
}

const s3Providers = [
  { name: 'AWS', detail: 'Amazon S3' },
  { name: 'ArvanCloud', detail: 'S3-compatible object storage' },
  { name: 'Liara', detail: 'S3-compatible object storage' },
  { name: 'ParsPack', detail: 'S3-compatible cloud storage' },
  { name: 'Other S3-compatible', detail: 'Custom endpoint' },
]


function S3AccountsPage({ isAdmin, onSessionExpired }) {
  const [accounts, setAccounts] = useState([])
  const [loading, setLoading] = useState(true)
  const setError = createErrorToastSetter()
  const [submitting, setSubmitting] = useState(false)
  const [form, setForm] = useState({ name: '', provider: 'AWS', access_key_id: '', secret_access_key: '', is_active: true })

  async function request(path, options = {}) {
    const response = await fetch(path, { ...options, headers: { 'Content-Type': 'application/json', ...options.headers } })
    const payload = await response.json().catch(() => ({}))
    if (response.status === 401) { onSessionExpired(); throw new Error('Your session has expired. Please sign in again.') }
    if (!response.ok) throw new Error(payload.detail || 'Something went wrong. Please try again.')
    return payload
  }

  async function loadAccounts() {
    setLoading(true)
    setError('')
    try { setAccounts(await request('/api/v1/s3-accounts')) } catch (requestError) { setError(requestError.message) } finally { setLoading(false) }
  }

  useEffect(() => { loadAccounts() }, [])

  async function createAccount(event) {
    event.preventDefault()
    setSubmitting(true)
    setError('')
    try {
      const account = await request('/api/v1/s3-accounts', { method: 'POST', body: JSON.stringify(form) })
      setAccounts((current) => [account, ...current])
      setForm({ name: '', provider: 'AWS', access_key_id: '', secret_access_key: '', is_active: true })
      toast.success('S3 account created.')
    } catch (requestError) { setError(''); toast.error(requestError.message) } finally { setSubmitting(false) }
  }

  async function toggleAccount(account) {
    setError('')
    try {
      const updated = await request(`/api/v1/s3-accounts/${account.id}`, { method: 'PATCH', body: JSON.stringify({ is_active: !account.is_active }) })
      setAccounts((current) => current.map((item) => item.id === account.id ? updated : item))
      toast.success(`S3 account ${updated.is_active ? 'activated' : 'deactivated'}.`)
    } catch (requestError) { setError(''); toast.error(requestError.message) }
  }

  return <>
    <section className="page-heading"><div><p className="eyebrow">STORAGE CONNECTIONS</p><h1>S3 accounts</h1><p className="muted">Store provider credentials once; each bucket owns its endpoint and connection settings.</p></div></section>
    <section className="s3-layout">
      {isAdmin && <article className="create-user-card"><div className="card-heading"><div className="card-icon"><Server size={19} /></div><div><h2>Add S3 account</h2><p>Credentials are encrypted before storage and reused by its buckets.</p></div></div><form className="user-form" onSubmit={createAccount}><div className="form-columns"><label>Account name<input required value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="e.g. ParsPack production" /></label><label>Provider<CustomSelect value={form.provider} options={s3Providers.map((provider) => ({ value: provider.name, label: provider.name, detail: provider.detail }))} onChange={(provider) => setForm({ ...form, provider })} /></label></div><label>Access key ID <span className="optional">private key</span><input type="password" required value={form.access_key_id} onChange={(event) => setForm({ ...form, access_key_id: event.target.value })} placeholder="Your access key ID" /></label><label>Secret access key<input type="password" required value={form.secret_access_key} onChange={(event) => setForm({ ...form, secret_access_key: event.target.value })} placeholder="Your secret access key" /></label><label className="active-control"><span><strong>Active connection</strong><small>Keep this account available for its configured buckets.</small></span><input type="checkbox" checked={form.is_active} onChange={(event) => setForm({ ...form, is_active: event.target.checked })} /></label><button className="primary-button" type="submit" disabled={submitting}>{submitting ? 'Saving account…' : <><Plus size={17} /> Save S3 account</>}</button></form></article>}
      <article className="users-card"><div className="users-card-header"><div><h2>Configured accounts</h2><p>{loading ? '' : `${accounts.length} storage account${accounts.length === 1 ? '' : 's'} configured`}</p></div><button className="icon-button refresh-button" title="Refresh accounts" onClick={loadAccounts}><RefreshCw size={17} /></button></div><div className="account-list">{loading ? <LoadingState className="empty-state">Loading S3 accounts</LoadingState> : accounts.length === 0 ? <p className="empty-state">No S3 accounts have been configured yet.</p> : accounts.map((account) => <div className="storage-account" key={account.id}><div className="account-icon"><Cloud size={18} /></div><div className="account-info"><strong>{account.name}</strong><span><Globe2 size={12} /> {account.provider}</span><small>{account.credentials_ready ? 'Credentials ready' : 'Credentials need to be entered again'}</small></div><div className="credential-state"><LockKeyhole size={13} /> {account.has_access_key && account.has_secret_key ? 'Keys stored' : 'Keys missing'}</div><button className={`status-toggle ${account.is_active ? 'enabled' : ''}`} onClick={() => toggleAccount(account)} aria-label={`Set ${account.name} ${account.is_active ? 'inactive' : 'active'}`}><i />{account.is_active ? 'Active' : 'Inactive'}</button></div>)}</div></article>
    </section>
  </>
}

export default function App() {
  const [user, setUser] = useState(null)
  const [checkingSession, setCheckingSession] = useState(true)
  const [page, setPage] = useState('Dashboard')

  useEffect(() => {
    let active = true
    // The session lives in an httpOnly cookie set by the API; the browser never
    // exposes the token to this script, so confirm the session by asking the API.
    fetch('/api/v1/auth/me')
      .then((response) => (response.ok ? response.json() : null))
      .then((currentUser) => { if (active) setUser(currentUser) })
      .catch(() => { if (active) setUser(null) })
      .finally(() => { if (active) setCheckingSession(false) })
    return () => { active = false }
  }, [])

  async function login(credentials) {
    const response = await fetch('/api/v1/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(credentials),
    })
    const payload = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(payload.detail || 'Unable to sign in. Please try again.')
    setPage('Dashboard')
    setUser(payload.user)
  }

  async function logout() {
    try { await fetch('/api/v1/auth/logout', { method: 'POST' }) } catch { /* the cookie is short-lived even if this fails */ }
    setUser(null)
  }

  return <>
    <Toaster
      position="top-center"
      gutter={6}
      containerStyle={{ top: 16 }}
      toastOptions={{
        duration: 2600,
        icon: <Check size={16} strokeWidth={2.5} color="#2563eb" aria-hidden="true" />,
        style: { display: 'flex', flexDirection: 'row', alignItems: 'center', gap: '8px', textAlign: 'left', background: '#fff', color: '#252522', border: '1px solid #e4e3de', borderRadius: '8px', fontSize: '13px', minHeight: '40px', padding: '9px 13px', boxShadow: '0 8px 24px rgb(20 20 18 / 16%)' },
        success: { icon: <Check size={16} strokeWidth={2.5} color="#2563eb" aria-hidden="true" /> },
        error: { icon: <X size={16} strokeWidth={2.5} color="#dc2626" aria-hidden="true" /> },
      }}
    />
    {checkingSession ? null : user ? <Dashboard page={page} setPage={setPage} onLogout={logout} user={user} /> : <Login onLogin={login} />}
  </>
}
