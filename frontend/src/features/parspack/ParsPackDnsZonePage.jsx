import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, CircleAlert, ExternalLink, Globe2, RefreshCw, Search } from 'lucide-react'
import toast from 'react-hot-toast'
import { LoadingSpinner, LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import { parsPackDnsRequest } from './api.js'
import './ParsPackDnsPage.css'

const PARSPACK_PANEL_URL = 'https://my.parspack.com/'

function contentText(value) {
  if (value === null || value === undefined) return '—'
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

function flattenRecords(records) {
  return records.flatMap((group) => {
    if (!group || typeof group !== 'object') return [{ host: '—', type: '—', content: contentText(group) }]
    const groupRecords = Array.isArray(group.records)
      ? group.records
      : Array.isArray(group.record) ? group.record : [group.record || group]
    return groupRecords.map((record) => {
      const value = record && typeof record === 'object'
        ? record.content ?? record.value ?? record.ip ?? record.data ?? record
        : record
      return {
        host: group.host ?? group.name ?? record?.host ?? '—',
        type: String(group.type ?? record?.type ?? '—').toUpperCase(),
        content: contentText(value),
        ttl: group.ttl ?? record?.ttl ?? null,
        proxy: group.proxy ?? record?.proxy ?? null,
      }
    })
  })
}

export default function ParsPackDnsZonePage({ accountId, zoneUuid, onNavigate, onSessionExpired }) {
  const [domain, setDomain] = useState(zoneUuid)
  const [accountName, setAccountName] = useState('')
  const [records, setRecords] = useState([])
  const [search, setSearch] = useState('')
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)

  async function loadRecords() {
    setLoading(true)
    setLoadFailed(false)
    try {
      const [recordResult, zoneResult] = await Promise.all([
        parsPackDnsRequest(`/api/v1/parspack-dns/zones/${accountId}/${encodeURIComponent(zoneUuid)}/records`, {}, onSessionExpired),
        parsPackDnsRequest('/api/v1/parspack-dns/zones', {}, onSessionExpired),
      ])
      const zone = (zoneResult.zones || []).find((item) => Number(item.account_id) === Number(accountId) && String(item.zone_uuid) === String(zoneUuid))
      setDomain(zone?.domain || zoneUuid)
      setAccountName(zone?.account_name || '')
      setRecords(flattenRecords(Array.isArray(recordResult) ? recordResult : []))
    } catch (error) {
      setLoadFailed(true)
      toast.error(error.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { loadRecords() }, [accountId, zoneUuid])

  const query = search.trim().toLocaleLowerCase()
  const filteredRecords = useMemo(() => query
    ? records.filter((record) => `${record.host} ${record.type} ${record.content} ${record.proxy || ''}`.toLocaleLowerCase().includes(query))
    : records, [records, query])

  return (
    <section className="parspack-dns-page">
      <button className="parspack-dns-back-button" type="button" onClick={() => onNavigate('/parspack/dns')}><ArrowLeft size={14} aria-hidden="true" /> Back to DNS zones</button>
      <header className="parspack-dns-heading parspack-dns-detail-heading">
        <div className="parspack-dns-detail-title">
          <span className="parspack-dns-domain-avatar"><Globe2 size={18} aria-hidden="true" /></span>
          <div><span className="parspack-dns-eyebrow">{accountName || 'ParsPack DNS'}</span><h1>{domain}</h1><p>{records.length} DNS record{records.length === 1 ? '' : 's'}</p></div>
        </div>
        <div className="parspack-dns-heading-actions">
          <button className="server-secondary-button" type="button" onClick={loadRecords} disabled={loading}>{loading ? <LoadingSpinner size={13} /> : <RefreshCw size={14} />} Refresh</button>
          <a className="server-secondary-button" href={PARSPACK_PANEL_URL} target="_blank" rel="noreferrer">ParsPack panel <ExternalLink size={13} aria-hidden="true" /></a>
        </div>
      </header>

      <section className="parspack-dns-card" aria-labelledby="parspack-dns-records-title">
        <div className="parspack-dns-card-heading">
          <span className="parspack-dns-card-icon"><Globe2 size={16} aria-hidden="true" /></span>
          <div><h2 id="parspack-dns-records-title">DNS records</h2><p>{filteredRecords.length} record{filteredRecords.length === 1 ? '' : 's'}</p></div>
          <label className="parspack-dns-search"><Search size={13} aria-hidden="true" /><span className="server-visually-hidden">Search DNS records</span><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search records" /></label>
        </div>
        {loading ? <div className="parspack-dns-loading"><LoadingState spinnerSize={16}>Loading DNS records</LoadingState></div>
          : loadFailed ? <div className="parspack-dns-empty"><CircleAlert size={20} /><strong>DNS records could not be loaded</strong><button className="server-secondary-button" type="button" onClick={loadRecords}>Try again</button></div>
            : records.length === 0 ? <div className="parspack-dns-empty"><Globe2 size={20} /><strong>No DNS records returned</strong><span>This zone does not currently have records in ParsPack.</span></div>
              : filteredRecords.length === 0 ? <div className="parspack-dns-empty"><Globe2 size={20} /><strong>No matching DNS records</strong><span>Try another host, type, or record value.</span></div>
                : <div className="parspack-dns-table-wrap"><table className="parspack-dns-table parspack-dns-record-table"><thead><tr><th scope="col">Host</th><th scope="col">Type</th><th scope="col">Content</th><th scope="col">TTL</th><th scope="col">Proxy</th></tr></thead><tbody>
                  {filteredRecords.map((record, index) => <tr key={`${record.host}:${record.type}:${record.content}:${index}`}>
                    <td><strong>{record.host}</strong></td><td><span className="parspack-dns-type-tag">{record.type}</span></td><td><span className="parspack-dns-record-value" title={record.content}>{record.content}</span></td><td>{record.ttl ?? '—'}</td><td>{record.proxy || '—'}</td>
                  </tr>)}
                </tbody></table></div>}
      </section>
    </section>
  )
}
