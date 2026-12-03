import { Fragment, useEffect, useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, CircleAlert, Globe2, KeyRound, RefreshCw, Search, Server as ServerIcon } from 'lucide-react'
import toast from 'react-hot-toast'
import { LoadingSpinner, LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import { arvanDnsRequest } from './api.js'
import './ArvanCloudServersPage.css'

function firstValue(...values) {
  return values.find((value) => value !== undefined && value !== null && value !== '')
}

function nestedValue(value, ...keys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  return firstValue(...keys.map((key) => value[key]))
}

function displayValue(value) {
  if (value === undefined || value === null || value === '') return '—'
  if (typeof value === 'object') return JSON.stringify(value)
  return String(value)
}

function serverName(server) {
  return firstValue(server.name, server.hostname, server.server_name, server.id, server.uuid, 'Unnamed server')
}

function serverId(server) {
  return firstValue(server.id, server.uuid, server.server_id)
}

function serverStatus(server) {
  return firstValue(server.status, server.power_state, server['OS-EXT-STS:power_state'], 'Unknown')
}

function resourceValues(server) {
  const flavor = server.flavor || server.size || server.specs || {}
  return [
    ['CPU', firstValue(server.vcpus, server.cpu, server.cpus, nestedValue(flavor, 'vcpus', 'cpu', 'cores'))],
    ['RAM', firstValue(server.ram, server.memory, server.memory_mb, nestedValue(flavor, 'ram', 'memory', 'memory_mb'))],
    ['Disk', firstValue(server.disk, server.root_gb, server.disk_gb, nestedValue(flavor, 'disk', 'root_gb', 'disk_gb'))],
  ].filter(([, value]) => value !== undefined && value !== null && value !== '')
}

function imageLabel(server) {
  const image = firstValue(server.image, server.image_name, server.os, server.operating_system)
  if (typeof image === 'object') return firstValue(image.name, image.label, image.id, displayValue(image))
  return image
}

function serverAddresses(server) {
  const found = new Set()
  const addressKeys = new Set(['addr', 'address', 'ip', 'ip_address', 'public_ip', 'private_ip', 'floating_ip'])
  function visit(value) {
    if (Array.isArray(value)) {
      value.forEach(visit)
      return
    }
    if (!value || typeof value !== 'object') return
    for (const [key, child] of Object.entries(value)) {
      if (addressKeys.has(key.toLowerCase()) && typeof child === 'string' && child.trim()) found.add(child.trim())
      else visit(child)
    }
  }
  visit(firstValue(server.addresses, server.ips, server.networks))
  return [...found]
}

function rowKey(server) {
  return `${server.account_id}:${server.region}:${serverId(server) || serverName(server)}`
}

function statusClass(status) {
  const normalized = String(status).toLowerCase()
  if (['active', 'running', 'online', 'up', 'power on'].includes(normalized)) return 'is-good'
  if (['error', 'failed', 'deleted', 'shutoff', 'stopped', 'down'].includes(normalized)) return 'is-muted'
  return ''
}

function ServerDetails({ state }) {
  if (state?.loading) return <div className="arvan-cloud-server-detail-state"><LoadingState spinnerSize={15}>Loading server details from ArvanCloud</LoadingState></div>
  if (state?.error) return <div className="arvan-cloud-server-detail-state is-error"><CircleAlert size={15} />{state.error}</div>
  if (!state?.data) return null

  const entries = Object.entries(state.data)
  return <dl className="arvan-cloud-server-detail-grid">
    {entries.map(([key, value]) => <div className="arvan-cloud-server-detail-item" key={key}>
      <dt>{key.replaceAll('_', ' ')}</dt>
      <dd>{displayValue(value)}</dd>
    </div>)}
  </dl>
}

export default function ArvanCloudServersPage({ onSessionExpired }) {
  const [servers, setServers] = useState([])
  const [accounts, setAccounts] = useState([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [expanded, setExpanded] = useState(null)
  const [details, setDetails] = useState({})

  async function loadServers() {
    setLoading(true)
    setLoadFailed(false)
    try {
      const result = await arvanDnsRequest('/api/v1/arvan-cloud/servers', {}, onSessionExpired)
      setServers(result.servers || [])
      setAccounts(result.accounts || [])
      setExpanded(null)
      setDetails({})
    } catch (error) {
      setLoadFailed(true)
      toast.error(error.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { loadServers() }, [])

  const filteredServers = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    if (!query) return servers
    return servers.filter((server) => [
      serverName(server), server.id, server.uuid, server.region, server.region_name,
      server.account_name, serverStatus(server), imageLabel(server), ...serverAddresses(server),
    ].some((value) => String(value || '').toLocaleLowerCase().includes(query)))
  }, [servers, search])

  const activeAccounts = accounts.filter((account) => account.is_active)
  const regionCount = new Set(servers.map((server) => `${server.account_id}:${server.region}`)).size
  const accountErrors = accounts.flatMap((account) => [
    ...(account.error ? [{ account: account.name, error: account.error }] : []),
    ...(account.region_errors || []).map((item) => ({ account: account.name, region: item.region, error: item.error })),
  ])

  async function toggleDetails(server) {
    const key = rowKey(server)
    if (expanded === key) {
      setExpanded(null)
      return
    }
    setExpanded(key)
    if ((details[key] && !details[key].error) || !serverId(server)) return
    setDetails((current) => ({ ...current, [key]: { loading: true } }))
    try {
      const data = await arvanDnsRequest(
        `/api/v1/arvan-cloud/servers/${server.account_id}/${encodeURIComponent(server.region)}/${encodeURIComponent(serverId(server))}`,
        {},
        onSessionExpired,
      )
      setDetails((current) => ({ ...current, [key]: { data } }))
    } catch (error) {
      setDetails((current) => ({ ...current, [key]: { error: error.message } }))
    }
  }

  return <section className="arvan-dns-page arvan-cloud-servers-page">
    <header className="arvan-dns-page-heading">
      <h1>Cloud Server</h1>
      <button className="server-secondary-button" type="button" onClick={loadServers} disabled={loading}>
        {loading ? <LoadingSpinner size={13} /> : <RefreshCw size={14} />} Refresh servers
      </button>
    </header>

    {accountErrors.length > 0 && <div className="arvan-dns-alert" role="status"><CircleAlert size={16} aria-hidden="true" /><div>
      <strong>{accountErrors.length} account or region request{accountErrors.length === 1 ? '' : 's'} could not be loaded</strong>
      <span>{accountErrors.map((item) => `${item.account}${item.region ? ` · ${item.region}` : ''}: ${item.error}`).join(' · ')}</span>
    </div></div>}

    <div className="arvan-cloud-server-stats">
      <article><span className="arvan-cloud-server-stat-icon"><ServerIcon size={15} /></span><div><strong>{servers.length}</strong><small>Cloud servers</small></div></article>
      <article><span className="arvan-cloud-server-stat-icon"><Globe2 size={15} /></span><div><strong>{regionCount}</strong><small>Regions with servers</small></div></article>
      <article><span className="arvan-cloud-server-stat-icon"><KeyRound size={15} /></span><div><strong>{activeAccounts.length}</strong><small>Active machine users</small></div></article>
    </div>

    <section className="arvan-dns-panel arvan-cloud-server-list-panel" aria-labelledby="arvan-cloud-server-list-title">
      <div className="arvan-dns-panel-heading arvan-dns-list-heading">
        <span className="arvan-dns-panel-icon"><ServerIcon size={16} /></span>
        <div><h2 id="arvan-cloud-server-list-title">All Cloud Servers</h2><p>{servers.length} server{servers.length === 1 ? '' : 's'} across {activeAccounts.length} active account{activeAccounts.length === 1 ? '' : 's'}</p></div>
        <label className="arvan-dns-search"><span>Search servers</span><span className="arvan-cloud-server-search-input"><Search size={13} /><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Name, IP, region or account" /></span></label>
      </div>

      {loading ? <div className="arvan-dns-loading"><LoadingState spinnerSize={16}>Loading Cloud Servers from ArvanCloud</LoadingState></div>
        : loadFailed ? <div className="arvan-dns-empty"><CircleAlert size={20} /><strong>Cloud servers could not be loaded</strong><button className="server-secondary-button" type="button" onClick={loadServers}>Try again</button></div>
          : accounts.length === 0 ? <div className="arvan-dns-empty"><KeyRound size={20} /><strong>No ArvanCloud accounts connected</strong><span>Add a machine-user connection before loading Cloud Servers.</span></div>
            : activeAccounts.length === 0 ? <div className="arvan-dns-empty"><KeyRound size={20} /><strong>No active machine users</strong><span>Activate an ArvanCloud connection to load its Cloud Servers.</span></div>
              : servers.length === 0 ? <div className="arvan-dns-empty"><ServerIcon size={20} /><strong>No Cloud Servers were returned</strong><span>Check that the connected machine users have Cloud Server access in ArvanCloud.</span></div>
                : filteredServers.length === 0 ? <div className="arvan-dns-empty"><Search size={20} /><strong>No matching servers</strong><span>Try another name, IP address, region or account.</span></div>
                  : <div className="server-table-scroll arvan-cloud-server-table-wrap"><table className="server-table arvan-cloud-server-table">
                    <thead><tr><th scope="col">Server</th><th scope="col">Status</th><th scope="col">Region / account</th><th scope="col">Resources</th><th scope="col">Operating system</th><th scope="col">IP addresses</th><th scope="col"><span className="server-visually-hidden">Server details</span></th></tr></thead>
                    <tbody>{filteredServers.map((server) => {
                      const key = rowKey(server)
                      const open = expanded === key
                      const resources = resourceValues(server)
                      const addresses = serverAddresses(server)
                      const status = serverStatus(server)
                      return <Fragment key={key}>
                        <tr className={open ? 'is-expanded' : ''}>
                          <td className="arvan-cloud-server-name-cell"><strong title={displayValue(serverName(server))}>{displayValue(serverName(server))}</strong><small title={String(serverId(server) || '')}>{serverId(server) || 'ID not provided'}</small></td>
                          <td><span className={`arvan-cloud-server-status ${statusClass(status)}`}><i aria-hidden="true" />{displayValue(status)}</span></td>
                          <td><strong className="arvan-cloud-server-region">{displayValue(server.region_name || server.region)}</strong><small className="arvan-cloud-server-account">{server.account_name || 'ArvanCloud account'}</small></td>
                          <td>{resources.length > 0 ? <div className="arvan-cloud-server-resources">{resources.map(([label, value]) => <span key={label}><b>{label}</b>{displayValue(value)}</span>)}</div> : <span className="arvan-cloud-server-unknown">{displayValue(server.flavor || server.size)}</span>}</td>
                          <td><span className="arvan-cloud-server-image">{displayValue(imageLabel(server))}</span></td>
                          <td><span className="arvan-cloud-server-ips" title={addresses.join(', ')}>{addresses.length ? addresses.join(', ') : '—'}</span></td>
                          <td><button className="arvan-dns-open-button" type="button" onClick={() => toggleDetails(server)} aria-label={`${open ? 'Hide' : 'Show'} details for ${serverName(server)}`} aria-expanded={open}>{open ? <ChevronDown size={15} /> : <ChevronRight size={15} />}</button></td>
                        </tr>
                        {open && <tr className="arvan-cloud-server-detail-row"><td colSpan="7"><ServerDetails state={details[key]} /></td></tr>}
                      </Fragment>
                    })}</tbody>
                  </table></div>}
    </section>
  </section>
}
