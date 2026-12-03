import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ChevronRight, CircleAlert, ExternalLink, Globe2, KeyRound, RefreshCw, Search } from 'lucide-react'
import toast from 'react-hot-toast'
import { LoadingSpinner, LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import { parsPackDnsRequest } from './api.js'
import './ParsPackDnsPage.css'

const PARSPACK_PANEL_URL = 'https://my.parspack.com/'

function zonePath(zone) {
  return `/parspack/dns/${zone.account_id}/${encodeURIComponent(zone.zone_uuid)}`
}

export default function ParsPackDnsPage({ onNavigate, onSessionExpired }) {
  const [zones, setZones] = useState([])
  const [accounts, setAccounts] = useState([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)

  async function loadZones() {
    setLoading(true)
    setLoadFailed(false)
    try {
      const result = await parsPackDnsRequest('/api/v1/parspack-dns/zones', {}, onSessionExpired)
      setZones(result.zones || [])
      setAccounts(result.accounts || [])
    } catch (error) {
      setLoadFailed(true)
      toast.error(error.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { loadZones() }, [])

  const query = search.trim().toLocaleLowerCase()
  const filteredZones = useMemo(() => query
    ? zones.filter((zone) => `${zone.domain} ${zone.account_name} ${zone.status || ''}`.toLocaleLowerCase().includes(query))
    : zones, [zones, query])
  const accountErrors = accounts.filter((account) => account.error)
  const activeAccounts = accounts.filter((account) => account.is_active).length

  return (
    <section className="parspack-dns-page">
      <header className="parspack-dns-heading">
        <div>
          <span className="parspack-dns-eyebrow">ParsPack services</span>
          <h1>DNS</h1>
          <p>DNS zones and records from your ParsPack CDN accounts.</p>
        </div>
        <div className="parspack-dns-heading-actions">
          <button className="server-secondary-button" type="button" onClick={loadZones} disabled={loading}>
            {loading ? <LoadingSpinner size={13} /> : <RefreshCw size={14} />} Refresh
          </button>
          <a className="server-secondary-button" href={PARSPACK_PANEL_URL} target="_blank" rel="noreferrer">ParsPack panel <ExternalLink size={13} aria-hidden="true" /></a>
        </div>
      </header>

      {accountErrors.length > 0 && <div className="parspack-dns-alert" role="status"><AlertTriangle size={16} aria-hidden="true" /><div><strong>{accountErrors.length} account{accountErrors.length === 1 ? '' : 's'} could not be reached</strong><span>{accountErrors.map((account) => `${account.name}: ${account.error}`).join(' · ')}</span></div></div>}

      <section className="parspack-dns-card" aria-labelledby="parspack-dns-zones-title">
        <div className="parspack-dns-card-heading">
          <span className="parspack-dns-card-icon"><Globe2 size={16} aria-hidden="true" /></span>
          <div><h2 id="parspack-dns-zones-title">DNS zones</h2><p>{zones.length} zone{zones.length === 1 ? '' : 's'} across {activeAccounts} active account{activeAccounts === 1 ? '' : 's'}</p></div>
          <label className="parspack-dns-search"><Search size={13} aria-hidden="true" /><span className="server-visually-hidden">Search domains and accounts</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search domains or accounts" /></label>
        </div>

        {loading ? <div className="parspack-dns-loading"><LoadingState spinnerSize={16}>Loading DNS zones from ParsPack</LoadingState></div>
          : loadFailed ? <div className="parspack-dns-empty"><CircleAlert size={20} /><strong>DNS zones could not be loaded</strong><button className="server-secondary-button" type="button" onClick={loadZones}>Try again</button></div>
            : accounts.length === 0 ? <div className="parspack-dns-empty"><KeyRound size={20} /><strong>No ParsPack API connections</strong><span>Add a ParsPack API token to load zones and DNS records.</span><button className="server-primary-button" type="button" onClick={() => onNavigate('/parspack/access')}>Open API Access</button></div>
              : zones.length === 0 && accountErrors.length === 0 ? <div className="parspack-dns-empty"><Globe2 size={20} /><strong>No DNS zones returned</strong><span>Check that your ParsPack account has CDN DNS zones.</span></div>
                : filteredZones.length === 0 ? <div className="parspack-dns-empty"><Globe2 size={20} /><strong>No matching DNS zones</strong><span>Try another domain or account name.</span></div>
                  : <div className="parspack-dns-table-wrap"><table className="parspack-dns-table"><thead><tr><th scope="col">Domain</th><th scope="col">ParsPack account</th><th scope="col">Status</th><th scope="col"><span className="server-visually-hidden">Open DNS records</span></th></tr></thead><tbody>
                    {filteredZones.map((zone) => <tr key={`${zone.account_id}:${zone.zone_uuid}`}>
                      <td><button className="parspack-dns-domain-link" type="button" onClick={() => onNavigate(zonePath(zone))}>{zone.domain}</button></td>
                      <td><span className="parspack-dns-account-tag">{zone.account_name}</span></td>
                      <td><span className="parspack-dns-status"><i aria-hidden="true" />{typeof zone.status === 'string' ? zone.status : 'Active'}</span></td>
                      <td><button className="parspack-dns-open-button" type="button" aria-label={`Open DNS records for ${zone.domain}`} onClick={() => onNavigate(zonePath(zone))}><ChevronRight size={15} /></button></td>
                    </tr>)}
                  </tbody></table></div>}
      </section>
    </section>
  )
}
