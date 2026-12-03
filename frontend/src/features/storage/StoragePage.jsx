import { useEffect, useState } from 'react'
import { Check, ChevronLeft, ChevronRight, Cloud, Database, LockKeyhole, Plus, RefreshCw, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { LoadingSpinner, LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import './StoragePage.css'

const providerOptions = ['ArvanCloud', 'AWS', 'Liara', 'ParsPack', 'Other S3-compatible']
const PAGE_SIZE = 8
const arvanRegions = {
  'ir-central1': { label: 'Iran Central 1', endpoint: 'https://s3.ir-central1.arvanstorage.ir' },
  'ir-northwest1': { label: 'Iran Northwest 1', endpoint: 'https://s3.ir-northwest1.arvanstorage.ir' },
  'ir-thr-at1': { label: 'Tehran · Simin', endpoint: 'https://s3.ir-thr-at1.arvanstorage.ir' },
  'ir-tbz-sh1': { label: 'Tabriz · Shahriar', endpoint: 'https://s3.ir-tbz-sh1.arvanstorage.ir' },
}

function getPageItems(currentPage, pageCount) {
  const pages = [...new Set([1, pageCount, currentPage - 1, currentPage, currentPage + 1])]
    .filter((page) => page >= 1 && page <= pageCount)
    .sort((first, second) => first - second)

  return pages.flatMap((page, index) => {
    const previousPage = pages[index - 1]
    return [...(previousPage && page - previousPage > 1 ? [`gap-${previousPage}-${page}`] : []), page]
  })
}

async function readResponse(response) {
  const payload = await response.json().catch(() => ({}))
  if (response.status === 401) throw Object.assign(new Error('Your session has expired. Sign in again.'), { status: 401 })
  if (!response.ok) throw new Error(payload.detail || 'The storage request could not be completed.')
  return payload
}

export default function StoragePage({ user, onSessionExpired }) {
  const isAdmin = !!user?.is_admin
  const [tab, setTab] = useState('buckets')
  const [accounts, setAccounts] = useState([])
  const [buckets, setBuckets] = useState([])
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [form, setForm] = useState({ name: '', provider: 'ArvanCloud', access_key_id: '', secret_access_key: '', is_active: true })
  const [discoveryAccount, setDiscoveryAccount] = useState(null)
  const [connection, setConnection] = useState({ region: 'ir-central1', endpoint_url: arvanRegions['ir-central1'].endpoint, use_path_style: true })
  const [remoteBuckets, setRemoteBuckets] = useState(null)
  const [discovering, setDiscovering] = useState(false)
  const [addingName, setAddingName] = useState('')
  const [testingId, setTestingId] = useState(null)

  async function request(path, options = {}) {
    try {
      const response = await fetch(path, {
        credentials: 'include',
        ...options,
        headers: { 'Content-Type': 'application/json', ...options.headers },
      })
      return await readResponse(response)
    } catch (requestError) {
      if (requestError.status === 401) onSessionExpired()
      throw requestError
    }
  }

  async function loadStorage() {
    setLoading(true)
    setLoadFailed(false)
    try {
      const [accountList, bucketList] = await Promise.all([
        request('/api/v1/s3-accounts'),
        request('/api/v1/buckets'),
      ])
      setAccounts(accountList)
      setBuckets(bucketList)
    } catch (requestError) {
      setLoadFailed(true)
      toast.error(requestError.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { loadStorage() }, [])

  async function createAccount(event) {
    event.preventDefault()
    setSaving(true)
    try {
      const account = await request('/api/v1/s3-accounts', { method: 'POST', body: JSON.stringify(form) })
      setAccounts((current) => [account, ...current])
      setForm({ name: '', provider: 'ArvanCloud', access_key_id: '', secret_access_key: '', is_active: true })
      toast.success('Storage credentials saved.')
    } catch (requestError) {
      toast.error(requestError.message)
    } finally {
      setSaving(false)
    }
  }

  async function toggleAccount(account) {
    try {
      const updated = await request(`/api/v1/s3-accounts/${account.id}`, {
        method: 'PATCH', body: JSON.stringify({ is_active: !account.is_active }),
      })
      setAccounts((current) => current.map((item) => item.id === updated.id ? updated : item))
    } catch (requestError) { toast.error(requestError.message) }
  }

  function openBrowser(account) {
    const firstRegion = account.provider === 'ArvanCloud' ? 'ir-central1' : ''
    setDiscoveryAccount(account)
    setConnection({ region: firstRegion, endpoint_url: arvanRegions[firstRegion]?.endpoint || '', use_path_style: true })
    setRemoteBuckets(null)
  }

  async function discoverBuckets(event) {
    event.preventDefault()
    setDiscovering(true)
    try {
      const result = await request(`/api/v1/s3-accounts/${discoveryAccount.id}/discover-buckets`, {
        method: 'POST', body: JSON.stringify(connection),
      })
      setRemoteBuckets(result)
    } catch (requestError) {
      toast.error(requestError.message)
    } finally {
      setDiscovering(false)
    }
  }

  async function addBucket(bucket) {
    setAddingName(bucket.name)
    try {
      const configured = await request('/api/v1/buckets', {
        method: 'POST',
        body: JSON.stringify({
          s3_account_id: discoveryAccount.id,
          project_id: null,
          name: bucket.name,
          endpoint_url: connection.endpoint_url,
          region: connection.region,
          use_path_style: connection.use_path_style,
          prefix: '',
        }),
      })
      setBuckets((current) => [configured, ...current])
      setPage(1)
      setRemoteBuckets((current) => current.map((item) => item.name === bucket.name ? { ...item, configured: true } : item))
      toast.success(`${bucket.name} added to Observer.`)
    } catch (requestError) { toast.error(requestError.message) } finally { setAddingName('') }
  }

  async function testBucket(bucket) {
    setTestingId(bucket.id)
    try {
      const result = await request(`/api/v1/buckets/${bucket.id}/test-connection`, { method: 'POST' })
      toast.success(result.can_list_objects ? `Connected to ${result.bucket_name}; object listing is available.` : `Connected to ${result.bucket_name}.`)
    } catch (requestError) { toast.error(requestError.message) } finally { setTestingId(null) }
  }

  const configuredNames = new Set(buckets.map((bucket) => `${bucket.s3_account_id}:${bucket.name}`))
  const pageCount = Math.max(1, Math.ceil(buckets.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const pageItems = getPageItems(currentPage, pageCount)
  const visibleBuckets = buckets.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  const firstBucketIndex = buckets.length ? (currentPage - 1) * PAGE_SIZE : 0

  return <div className="storage-page">
    <header className="storage-page-heading">
      <h1>Storage</h1>
    </header>

    <nav className="storage-tabs" aria-label="Storage sections">
      <button type="button" className={tab === 'buckets' ? 'active' : ''} aria-current={tab === 'buckets' ? 'page' : undefined} onClick={() => setTab('buckets')}><Database size={15} /> Buckets</button>
      <button type="button" className={tab === 'connections' ? 'active' : ''} aria-current={tab === 'connections' ? 'page' : undefined} onClick={() => setTab('connections')}><Cloud size={15} /> Connections</button>
    </nav>

    {loading ? <LoadingState className="storage-loading" spinnerSize={21}>Loading storage</LoadingState> : loadFailed ? <div className="storage-empty"><button className="server-secondary-button" type="button" onClick={loadStorage}><RefreshCw size={15} />Retry loading storage</button></div> : tab === 'connections' ? <section className="storage-content-grid">
      {isAdmin && <article className="storage-panel">
        <div className="storage-panel-heading"><span className="storage-panel-icon"><LockKeyhole size={17} /></span><div><h2>Add connection</h2><p>Use the S3 access key and secret key from your provider.</p></div></div>
        <form className="storage-form" onSubmit={createAccount}>
          <label>Connection name<input required maxLength={120} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="e.g. Arvan production" /></label>
          <label>Provider<select value={form.provider} onChange={(event) => setForm({ ...form, provider: event.target.value })}>{providerOptions.map((provider) => <option key={provider}>{provider}</option>)}</select></label>
          <label>Access key ID<input type="password" autoComplete="off" required value={form.access_key_id} onChange={(event) => setForm({ ...form, access_key_id: event.target.value })} /></label>
          <label>Secret access key<input type="password" autoComplete="new-password" required value={form.secret_access_key} onChange={(event) => setForm({ ...form, secret_access_key: event.target.value })} /></label>
          <p className="storage-security-note"><LockKeyhole size={14} /> Encrypted before storage and never returned to the browser.</p>
          <button className="server-primary-button" type="submit" disabled={saving}>{saving ? <><LoadingSpinner size={14} /> Saving…</> : <><Plus size={15} /> Save connection</>}</button>
        </form>
      </article>}
      <article className="storage-panel">
        <div className="storage-panel-heading storage-list-heading"><span className="storage-panel-icon"><Cloud size={17} /></span><div><h2>Connections</h2><p>{accounts.length} saved credential {accounts.length === 1 ? 'profile' : 'profiles'}</p></div></div>
        {accounts.length === 0 ? <div className="storage-empty"><Cloud size={20} /><strong>No storage connections</strong><span>Add an S3 account to browse its buckets.</span></div> : <div className="storage-account-list">{accounts.map((account) => <article className="storage-account-card" key={account.id}>
          <div className="storage-account-identity"><span className="storage-account-icon"><Cloud size={16} /></span><div><strong>{account.name}</strong><span>{account.provider} · {account.credentials_ready ? 'Keys stored' : 'Keys need to be entered again'}</span></div></div>
          <div className="storage-account-actions">{isAdmin && <button className="server-secondary-button" type="button" disabled={!account.is_active || !account.credentials_ready} onClick={() => openBrowser(account)}>Browse buckets</button>}{isAdmin && <button className={`storage-status-toggle${account.is_active ? ' active' : ''}`} type="button" onClick={() => toggleAccount(account)}><i />{account.is_active ? 'Active' : 'Inactive'}</button>}</div>
        </article>)}</div>}
      </article>
    </section> : <section className="storage-panel storage-bucket-panel">
      <div className="storage-panel-heading storage-list-heading"><h2>Buckets</h2>{isAdmin && <button className="server-secondary-button" type="button" onClick={() => setTab('connections')}><Plus size={15} /> Add connection</button>}</div>
      {buckets.length === 0 ? <div className="storage-empty"><Database size={20} /><strong>No buckets configured</strong>{isAdmin && <button className="server-primary-button" type="button" onClick={() => setTab('connections')}>Set up storage</button>}</div> : <>
        <div className="storage-table-wrap"><table className="storage-table"><thead><tr><th scope="col">Bucket</th><th scope="col">Connection</th><th scope="col">Region</th><th scope="col">Endpoint</th><th scope="col">Prefix</th><th scope="col">Project</th><th scope="col">Access</th></tr></thead><tbody>{visibleBuckets.map((bucket) => <tr key={bucket.id}>
          <td><strong title={bucket.name}>{bucket.name}</strong></td>
          <td>{bucket.s3_account_name || '—'}</td>
          <td>{bucket.region || '—'}</td>
          <td><span className="storage-endpoint" title={bucket.endpoint_url}>{bucket.endpoint_url || '—'}</span></td>
          <td>{bucket.prefix ? `/${bucket.prefix}` : '—'}</td>
          <td>{bucket.project_title || 'Unassigned'}</td>
          <td>{isAdmin ? <button className="server-secondary-button" type="button" disabled={testingId === bucket.id} onClick={() => testBucket(bucket)}>{testingId === bucket.id ? <><LoadingSpinner size={13} /> Testing…</> : 'Test connection'}</button> : '—'}</td>
        </tr>)}</tbody></table></div>
        <nav className="command-pagination storage-pagination" aria-label="Storage bucket pages">
          <span className="command-pagination-summary">Showing {firstBucketIndex + 1}–{Math.min(firstBucketIndex + PAGE_SIZE, buckets.length)} of {buckets.length} buckets</span>
          <div className="command-pagination-controls">
            <button className="command-pagination-arrow" type="button" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={currentPage <= 1} aria-label="Previous page" title="Previous page"><ChevronLeft size={16} /></button>
            {pageItems.map((item) => typeof item === 'number'
              ? <button className={`command-pagination-page ${item === currentPage ? 'active' : ''}`} type="button" key={item} onClick={() => setPage(item)} aria-label={`Page ${item}`} aria-current={item === currentPage ? 'page' : undefined}>{item}</button>
              : <span className="command-pagination-gap" key={item} aria-hidden="true">…</span>)}
            <button className="command-pagination-arrow" type="button" onClick={() => setPage((current) => Math.min(pageCount, current + 1))} disabled={currentPage >= pageCount} aria-label="Next page" title="Next page"><ChevronRight size={16} /></button>
          </div>
        </nav>
      </>}
    </section>}

    {discoveryAccount && <div className="storage-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !discovering && !addingName) setDiscoveryAccount(null) }}><section className="storage-modal" role="dialog" aria-modal="true" aria-labelledby="storage-browser-title">
      <button className="storage-modal-close" type="button" aria-label="Close bucket browser" onClick={() => setDiscoveryAccount(null)}><X size={17} /></button>
      <span className="storage-eyebrow">S3 BUCKET DISCOVERY</span><h2 id="storage-browser-title">Browse {discoveryAccount.name}</h2><p className="storage-modal-description">Read the remote bucket list, then add a bucket to Observer. This does not change storage contents.</p>
      <form className="storage-discovery-form" onSubmit={discoverBuckets}>
        {discoveryAccount.provider === 'ArvanCloud' && <label>Region<select value={connection.region} onChange={(event) => { const region = event.target.value; setConnection((current) => ({ ...current, region, endpoint_url: arvanRegions[region]?.endpoint || '' })) }}>{Object.entries(arvanRegions).map(([region, details]) => <option value={region} key={region}>{details.label} ({region})</option>)}</select></label>}
        <label>Endpoint URL<input type="url" required value={connection.endpoint_url} onChange={(event) => setConnection({ ...connection, endpoint_url: event.target.value })} placeholder="https://s3.region.example" /></label>
        {discoveryAccount.provider !== 'ArvanCloud' && <label>Region <span>Optional</span><input value={connection.region} onChange={(event) => setConnection({ ...connection, region: event.target.value })} placeholder="Provider region" /></label>}
        <label className="storage-checkbox"><input type="checkbox" checked={connection.use_path_style} onChange={(event) => setConnection({ ...connection, use_path_style: event.target.checked })} /> Use path-style requests</label>
        <button className="server-primary-button" type="submit" disabled={discovering}>{discovering ? <><LoadingSpinner size={14} /> Reading…</> : <><RefreshCw size={14} /> Load bucket list</>}</button>
      </form>
      <div className="storage-remote-list" aria-live="polite">{remoteBuckets === null ? discovering ? <LoadingState spinnerSize={16}>Reading bucket list</LoadingState> : <div className="storage-remote-empty">Load the bucket list to continue.</div> : remoteBuckets.length === 0 ? <div className="storage-remote-empty">No buckets were returned for this connection.</div> : remoteBuckets.map((bucket) => {
        const alreadyConfigured = bucket.configured || configuredNames.has(`${discoveryAccount.id}:${bucket.name}`)
        return <div className="storage-remote-row" key={bucket.name}><div><strong>{bucket.name}</strong><small>{bucket.created_at ? `Created ${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(bucket.created_at))}` : 'Creation date unavailable'}</small></div>{alreadyConfigured ? <span className="storage-configured"><Check size={13} /> Added</span> : <button className="server-secondary-button" type="button" disabled={!!addingName} onClick={() => addBucket(bucket)}>{addingName === bucket.name ? <><LoadingSpinner size={13} /> Adding…</> : 'Add to Observer'}</button>}</div>
      })}</div>
    </section></div>}
  </div>
}
