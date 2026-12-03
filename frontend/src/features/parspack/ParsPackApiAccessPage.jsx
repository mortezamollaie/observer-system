import { useEffect, useState } from 'react'
import { Check, CircleAlert, ExternalLink, KeyRound, LoaderCircle, Power, RefreshCw, ShieldCheck, Trash2 } from 'lucide-react'
import toast from 'react-hot-toast'
import { LoadingSpinner, LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import { parsPackDnsRequest } from './api.js'
import './ParsPackDnsPage.css'

const API_GUIDE_URL = 'https://docs.parspack.com/reference/api/instructions/'

export default function ParsPackApiAccessPage({ onSessionExpired }) {
  const [accounts, setAccounts] = useState([])
  const [form, setForm] = useState({ name: '', api_token: '' })
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [testingId, setTestingId] = useState(null)
  const [changingId, setChangingId] = useState(null)

  async function loadAccounts() {
    setLoading(true)
    setLoadFailed(false)
    try {
      setAccounts(await parsPackDnsRequest('/api/v1/parspack-dns/accounts', {}, onSessionExpired))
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
      const account = await parsPackDnsRequest('/api/v1/parspack-dns/accounts', {
        method: 'POST', body: JSON.stringify(form),
      }, onSessionExpired)
      setAccounts((current) => [account, ...current])
      setForm({ name: '', api_token: '' })
      toast.success('ParsPack API connection added.')
    } catch (error) {
      toast.error(error.message)
    } finally {
      setSaving(false)
    }
  }

  async function testAccount(account) {
    setTestingId(account.id)
    try {
      const result = await parsPackDnsRequest(`/api/v1/parspack-dns/accounts/${account.id}/test`, { method: 'POST' }, onSessionExpired)
      toast.success(`Connected to ${account.name}. ${result.zone_count} DNS zone${result.zone_count === 1 ? '' : 's'} found.`)
    } catch (error) {
      toast.error(error.message)
    } finally {
      setTestingId(null)
    }
  }

  async function toggleAccount(account) {
    setChangingId(account.id)
    try {
      const updated = await parsPackDnsRequest(`/api/v1/parspack-dns/accounts/${account.id}`, {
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
    if (!window.confirm(`Remove ${account.name} from Observer? This will not change anything in ParsPack.`)) return
    setChangingId(account.id)
    try {
      await parsPackDnsRequest(`/api/v1/parspack-dns/accounts/${account.id}`, { method: 'DELETE' }, onSessionExpired)
      setAccounts((current) => current.filter((item) => item.id !== account.id))
      toast.success('ParsPack connection removed from Observer.')
    } catch (error) {
      toast.error(error.message)
    } finally {
      setChangingId(null)
    }
  }

  return (
    <section className="parspack-dns-page">
      <header className="parspack-dns-heading">
        <div><span className="parspack-dns-eyebrow">ParsPack services</span><h1>API Access</h1><p>Connect ParsPack accounts with an API token to load CDN DNS zones.</p></div>
        <button className="server-secondary-button" type="button" onClick={loadAccounts} disabled={loading}>{loading ? <LoadingSpinner size={13} /> : <RefreshCw size={14} />} Refresh</button>
      </header>

      <div className="parspack-dns-access-grid">
        <section className="parspack-dns-card" aria-labelledby="parspack-dns-add-title">
          <div className="parspack-dns-card-heading"><span className="parspack-dns-card-icon"><KeyRound size={16} aria-hidden="true" /></span><div><h2 id="parspack-dns-add-title">Add a ParsPack account</h2><p>Create a separate connection for each account.</p></div></div>
          <form className="parspack-dns-form" onSubmit={addAccount}>
            <label>Connection name<input required maxLength={120} value={form.name} onChange={(event) => setForm((current) => ({ ...current, name: event.target.value }))} placeholder="Production account" /></label>
            <label>Bearer API token<input required type="password" autoComplete="new-password" maxLength={1800} value={form.api_token} onChange={(event) => setForm((current) => ({ ...current, api_token: event.target.value }))} placeholder="Paste the ParsPack API token" /></label>
            <p className="parspack-dns-security-note"><ShieldCheck size={14} aria-hidden="true" /> The token is encrypted in Observer and verified against ParsPack before it is saved.</p>
            <button className="server-primary-button" type="submit" disabled={saving || !form.name.trim() || !form.api_token.trim()}>{saving ? <><LoadingSpinner size={14} /> Verifying token…</> : <><Check size={14} /> Verify and add</>}</button>
          </form>
          <div className="parspack-dns-token-help"><strong>Where to create a token</strong><p>In the ParsPack panel, open <b>Cloud Server → API</b>. Copy the token when it is created; ParsPack does not show it again later.</p><a href={API_GUIDE_URL} target="_blank" rel="noreferrer">Read the official API guide <ExternalLink size={12} aria-hidden="true" /></a></div>
        </section>

        <section className="parspack-dns-card" aria-labelledby="parspack-dns-connections-title">
          <div className="parspack-dns-card-heading"><span className="parspack-dns-card-icon"><KeyRound size={16} aria-hidden="true" /></span><div><h2 id="parspack-dns-connections-title">Connected accounts</h2><p>{accounts.length} ParsPack API connection{accounts.length === 1 ? '' : 's'}</p></div></div>
          {loading ? <div className="parspack-dns-loading"><LoadingState spinnerSize={16}>Loading ParsPack connections</LoadingState></div>
            : loadFailed ? <div className="parspack-dns-empty"><CircleAlert size={20} /><strong>Connections could not be loaded</strong><button className="server-secondary-button" type="button" onClick={loadAccounts}>Try again</button></div>
              : accounts.length === 0 ? <div className="parspack-dns-empty"><KeyRound size={20} /><strong>No ParsPack API connections</strong><span>Add an API token to start loading DNS zones.</span></div>
                : <div className="parspack-dns-account-list">{accounts.map((account) => <article className="parspack-dns-account-row" key={account.id}>
                  <div className="parspack-dns-account-identity"><span className={`parspack-dns-status-dot${account.is_active ? ' is-active' : ''}`} aria-hidden="true" /><div><strong title={account.name}>{account.name}</strong><span>{account.is_active ? 'Active · API token stored securely' : 'Paused · excluded from DNS list'}</span></div></div>
                  <div className="parspack-dns-account-actions">
                    <button className="server-secondary-button" type="button" onClick={() => testAccount(account)} disabled={testingId === account.id || changingId === account.id}>{testingId === account.id ? <><LoadingSpinner size={13} /> Testing…</> : 'Test'}</button>
                    <button className={`parspack-dns-toggle${account.is_active ? ' is-active' : ''}`} type="button" onClick={() => toggleAccount(account)} disabled={changingId === account.id || testingId === account.id} aria-pressed={account.is_active} title={account.is_active ? 'Pause connection' : 'Activate connection'}>{changingId === account.id ? <LoaderCircle size={13} className="parspack-dns-spin" /> : <Power size={13} />}{account.is_active ? 'Active' : 'Paused'}</button>
                    <button className="parspack-dns-icon-button" type="button" onClick={() => removeAccount(account)} disabled={changingId === account.id || testingId === account.id} aria-label={`Remove ${account.name}`} title="Remove connection"><Trash2 size={14} /></button>
                  </div>
                </article>)}</div>}
        </section>
      </div>
    </section>
  )
}
