import { useEffect, useState } from 'react'
import { Check, CircleAlert, KeyRound, LoaderCircle, Power, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { LoadingSpinner, LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import { arvanDnsRequest } from './api.js'
import './ArvanDnsPage.css'

export default function ArvanDnsAccountsPage({ onSessionExpired }) {
  const [accounts, setAccounts] = useState([])
  const [form, setForm] = useState({ name: '', api_key: '' })
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testingId, setTestingId] = useState(null)
  const [changingId, setChangingId] = useState(null)

  async function loadAccounts() {
    setLoading(true)
    setLoadFailed(false)
    try {
      setAccounts(await arvanDnsRequest('/api/v1/arvan-dns/accounts', {}, onSessionExpired))
    } catch (error) {
      setLoadFailed(true)
      toast.error(error.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { loadAccounts() }, [])

  async function addAccount(event) {
    event.preventDefault()
    setSaving(true)
    try {
      const account = await arvanDnsRequest('/api/v1/arvan-dns/accounts', {
        method: 'POST', body: JSON.stringify(form),
      }, onSessionExpired)
      setAccounts((current) => [account, ...current])
      setForm({ name: '', api_key: '' })
      toast.success('Machine-user connection added.')
    } catch (error) {
      toast.error(error.message)
    } finally {
      setSaving(false)
    }
  }

  async function testAccount(account) {
    setTestingId(account.id)
    try {
      const result = await arvanDnsRequest(`/api/v1/arvan-dns/accounts/${account.id}/test`, { method: 'POST' }, onSessionExpired)
      toast.success(`Connected to ${account.name}. ${result.domain_count} domain${result.domain_count === 1 ? '' : 's'} found.`)
    } catch (error) {
      toast.error(error.message)
    } finally {
      setTestingId(null)
    }
  }

  async function toggleAccount(account) {
    setChangingId(account.id)
    try {
      const updated = await arvanDnsRequest(`/api/v1/arvan-dns/accounts/${account.id}`, {
        method: 'PATCH', body: JSON.stringify({ is_active: !account.is_active }),
      }, onSessionExpired)
      setAccounts((current) => current.map((item) => item.id === updated.id ? updated : item))
    } catch (error) {
      toast.error(error.message)
    } finally {
      setChangingId(null)
    }
  }

  async function removeAccount(account) {
    if (!window.confirm(`Remove ${account.name} from Observer? This will not change anything in ArvanCloud.`)) return
    setChangingId(account.id)
    try {
      await arvanDnsRequest(`/api/v1/arvan-dns/accounts/${account.id}`, { method: 'DELETE' }, onSessionExpired)
      setAccounts((current) => current.filter((item) => item.id !== account.id))
      toast.success('Connection removed from Observer.')
    } catch (error) {
      toast.error(error.message)
    } finally {
      setChangingId(null)
    }
  }

  return <section className="arvan-dns-page">
    <header className="arvan-dns-page-heading">
      <h1>Machine Users</h1>
      <button className="server-secondary-button" type="button" onClick={loadAccounts} disabled={loading}>
        {loading ? <LoadingSpinner size={13} /> : <RefreshCw size={14} />} Refresh
      </button>
    </header>

    <div className="arvan-dns-layout">
      <section className="arvan-dns-panel arvan-dns-connection-panel" aria-labelledby="arvan-dns-add-title">
        <div className="arvan-dns-panel-heading">
          <span className="arvan-dns-panel-icon"><KeyRound size={16} /></span>
          <div><h2 id="arvan-dns-add-title">Add a machine user</h2><p>Create one connection for each ArvanCloud account.</p></div>
        </div>
        <form className="arvan-dns-form" onSubmit={addAccount}>
          <label>Connection name<input required maxLength={120} value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} placeholder="Production account" /></label>
          <label>Machine-user API key<input required type="password" autoComplete="new-password" maxLength={512} value={form.api_key} onChange={(event) => setForm((current) => ({ ...current, api_key: event.target.value }))} placeholder="Apikey …" /></label>
          <p className="arvan-dns-security-note"><ShieldCheck size={14} aria-hidden="true" /> The key is encrypted in Observer and checked before it is saved. Its ArvanCloud permissions control which domains appear.</p>
          <button className="server-primary-button" type="submit" disabled={saving || !form.name.trim() || !form.api_key.trim()}>
            {saving ? <><LoadingSpinner size={14} /> Checking key…</> : <><Check size={14} /> Verify and add</>}
          </button>
        </form>
      </section>

      <section className="arvan-dns-panel" aria-labelledby="arvan-dns-connections-title">
        <div className="arvan-dns-panel-heading arvan-dns-list-heading">
          <span className="arvan-dns-panel-icon"><KeyRound size={16} /></span>
          <div><h2 id="arvan-dns-connections-title">Connected accounts</h2><p>{accounts.length} machine-user connection{accounts.length === 1 ? '' : 's'}</p></div>
        </div>
        {loading ? <div className="arvan-dns-loading"><LoadingState spinnerSize={16}>Loading machine users</LoadingState></div>
          : loadFailed ? <div className="arvan-dns-empty"><CircleAlert size={20} /><strong>Connections could not be loaded</strong><button className="server-secondary-button" type="button" onClick={loadAccounts}>Try again</button></div>
            : accounts.length === 0 ? <div className="arvan-dns-empty"><KeyRound size={20} /><strong>No machine users connected</strong><span>Add a connection for each ArvanCloud account you want to manage here.</span></div>
              : <div className="arvan-dns-account-list">{accounts.map((account) => <article className="arvan-dns-account-row" key={account.id}>
                <div className="arvan-dns-account-identity">
                  <span className={`arvan-dns-status-dot${account.is_active ? ' is-active' : ''}`} aria-hidden="true" />
                  <div><strong title={account.name}>{account.name}</strong><span>{account.is_active ? 'Active · API key stored securely' : 'Paused · excluded from domain list'}</span></div>
                </div>
                <div className="arvan-dns-account-actions">
                  <button className="server-secondary-button" type="button" onClick={() => testAccount(account)} disabled={testingId === account.id || changingId === account.id}>
                    {testingId === account.id ? <><LoadingSpinner size={13} /> Testing…</> : 'Test'}
                  </button>
                  <button className={`arvan-dns-toggle${account.is_active ? ' is-active' : ''}`} type="button" onClick={() => toggleAccount(account)} disabled={changingId === account.id || testingId === account.id} aria-pressed={account.is_active} title={account.is_active ? 'Pause connection' : 'Activate connection'}>
                    {changingId === account.id ? <LoaderCircle size={13} className="arvan-dns-spin" /> : <Power size={13} />}{account.is_active ? 'Active' : 'Paused'}
                  </button>
                  <button className="arvan-dns-icon-button" type="button" onClick={() => removeAccount(account)} disabled={changingId === account.id || testingId === account.id} aria-label={`Remove ${account.name}`} title="Remove connection"><Trash2 size={14} /></button>
                </div>
              </article>)}</div>}
      </section>
    </div>
  </section>
}
