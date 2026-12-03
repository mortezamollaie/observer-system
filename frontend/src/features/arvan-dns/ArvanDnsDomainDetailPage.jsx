import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Check, ChevronLeft, ChevronRight, CircleAlert, Globe2, Plus, RefreshCw, Search, ShieldCheck, Trash2, X } from 'lucide-react'
import toast from 'react-hot-toast'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import { LoadingSpinner, LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import { arvanDnsRequest } from './api.js'
import './ArvanDnsPage.css'

const EMPTY_FORM = { type: 'A', name: '@', ip: '', value: '{}', ttl: '120', cloud: false }
const RECORD_TYPES = ['A', 'AAAA', 'CNAME', 'MX', 'TXT', 'NS', 'SRV', 'CAA', 'ANAME', 'PTR', 'SPF', 'DKIM', 'TLSA']
const PAGE_SIZE = 10

function getPageItems(currentPage, pageCount) {
  const pages = [...new Set([1, pageCount, currentPage - 1, currentPage, currentPage + 1])]
    .filter((page) => page >= 1 && page <= pageCount)
    .sort((first, second) => first - second)

  return pages.flatMap((page, index) => {
    const previousPage = pages[index - 1]
    return [...(previousPage && page - previousPage > 1 ? [`gap-${previousPage}-${page}`] : []), page]
  })
}

function recordValue(record) {
  const value = record.value ?? record.content ?? ''
  return typeof value === 'string' ? value : JSON.stringify(value)
}

function aRecordItems(record) {
  const value = record?.value ?? record?.content
  if (typeof value === 'string') {
    try { return aRecordItems({ value: JSON.parse(value) }) } catch { return value ? [{ ip: value }] : [] }
  }
  if (Array.isArray(value)) return value.filter((item) => item && typeof item === 'object')
  return value && typeof value === 'object' ? [value] : []
}

function recordIp(record) {
  return aRecordItems(record).map((item) => item.ip).filter(Boolean).join(', ')
}

function displayRecordValue(record) {
  if (String(record.type || '').toUpperCase() === 'A') return recordIp(record) || recordValue(record)
  return recordValue(record)
}

function isValidIpv4(ip) {
  const parts = ip.split('.')
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255)
}

function recordEndpoint(accountId, domain) {
  return `/api/v1/arvan-dns/domains/${accountId}/${encodeURIComponent(domain)}/records`
}

export default function ArvanDnsDomainDetailPage({ accountId, domain, onNavigate, onSessionExpired }) {
  const [accountName, setAccountName] = useState('')
  const [records, setRecords] = useState([])
  const [search, setSearch] = useState('')
  const [typeFilter, setTypeFilter] = useState('All types')
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [recordForm, setRecordForm] = useState(EMPTY_FORM)
  const [recordFormOpen, setRecordFormOpen] = useState(false)
  const [editingRecord, setEditingRecord] = useState(null)
  const [savingRecord, setSavingRecord] = useState(false)
  const [deletingId, setDeletingId] = useState(null)

  async function loadPage() {
    setLoading(true)
    setLoadFailed(false)
    const endpoint = recordEndpoint(accountId, domain)
    try {
      const [recordResult, accountResult] = await Promise.all([
        arvanDnsRequest(endpoint, {}, onSessionExpired),
        arvanDnsRequest('/api/v1/arvan-dns/accounts', {}, onSessionExpired),
      ])
      setRecords(recordResult || [])
      setAccountName((accountResult || []).find((item) => Number(item.id) === Number(accountId))?.name || `Connection ${accountId}`)
    } catch (error) {
      setLoadFailed(true)
      toast.error(error.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { loadPage() }, [accountId, domain])

  const availableTypes = useMemo(() => [...new Set(records.map((record) => String(record.type || '').toUpperCase()).filter(Boolean))].sort(), [records])
  const filteredRecords = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    return records.filter((record) => {
      const matchesType = typeFilter === 'All types' || String(record.type || '').toUpperCase() === typeFilter
      const matchesQuery = !query || `${record.type || ''} ${record.name || ''} ${displayRecordValue(record)}`.toLocaleLowerCase().includes(query)
      return matchesType && matchesQuery
    })
  }, [records, search, typeFilter])
  const pageCount = Math.max(1, Math.ceil(filteredRecords.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const firstRecordIndex = (currentPage - 1) * PAGE_SIZE
  const pageRecords = filteredRecords.slice(firstRecordIndex, firstRecordIndex + PAGE_SIZE)
  const pageItems = getPageItems(currentPage, pageCount)
  const proxiedCount = records.filter((record) => record.cloud).length

  function closeRecordForm() {
    setEditingRecord(null)
    setRecordForm(EMPTY_FORM)
    setRecordFormOpen(false)
  }

  async function refreshRecords() {
    setLoading(true)
    setLoadFailed(false)
    try {
      const result = await arvanDnsRequest(recordEndpoint(accountId, domain), {}, onSessionExpired)
      setRecords(result || [])
    } catch (error) {
      setLoadFailed(true)
      toast.error(error.message)
    } finally {
      setLoading(false)
    }
  }

  function startCreate() {
    setEditingRecord(null)
    setRecordForm(EMPTY_FORM)
    setRecordFormOpen(true)
  }

  function startEdit(record) {
    setEditingRecord(record)
    setRecordFormOpen(true)
    const isARecord = String(record.type || '').toUpperCase() === 'A'
    setRecordForm({
      type: String(record.type || 'A').toUpperCase(),
      name: record.name || '@',
      ip: isARecord ? recordIp(record) : '',
      value: isARecord ? '{}' : JSON.stringify(record.value ?? record.content ?? [], null, 2),
      ttl: String(record.ttl ?? 120),
      cloud: Boolean(record.cloud),
    })
  }

  async function saveRecord(event) {
    event.preventDefault()
    let value
    if (recordForm.type === 'A') {
      const ips = [...new Set(recordForm.ip.split(/[\s,]+/).filter(Boolean))]
      if (!ips.length || !ips.every(isValidIpv4)) {
        toast.error('Enter valid IPv4 addresses for an A record, separated by commas.')
        return
      }
      // Arvan replaces the whole list on update, so send every address and keep the
      // existing per-address settings (such as weight or port) of the ones that remain.
      const existingItems = editingRecord ? aRecordItems(editingRecord) : []
      value = ips.map((ip) => existingItems.find((item) => item.ip === ip) || { ip })
    } else {
      try {
        value = JSON.parse(recordForm.value)
      } catch {
        toast.error('Enter the record value as valid JSON.')
        return
      }
    }
    setSavingRecord(true)
    try {
      const recordId = editingRecord?.id ?? editingRecord?.uuid
      const endpoint = recordEndpoint(accountId, domain)
      const path = `${endpoint}${editingRecord ? `/${encodeURIComponent(recordId)}` : ''}`
      await arvanDnsRequest(path, {
        method: editingRecord ? 'PUT' : 'POST',
        body: JSON.stringify({
          type: recordForm.type.toLowerCase(),
          name: recordForm.name.trim(),
          value,
          ttl: Number(recordForm.ttl),
          cloud: recordForm.cloud,
        }),
      }, onSessionExpired)
      toast.success(editingRecord ? 'DNS record updated.' : 'DNS record created.')
      setEditingRecord(null)
      setRecordFormOpen(false)
      await refreshRecords()
    } catch (error) {
      toast.error(error.message)
    } finally {
      setSavingRecord(false)
    }
  }

  async function deleteRecord(record) {
    const id = record.id ?? record.uuid
    if (!id || !window.confirm(`Delete the ${String(record.type || '').toUpperCase()} record “${record.name || '@'}”?`)) return
    setDeletingId(id)
    try {
      await arvanDnsRequest(`${recordEndpoint(accountId, domain)}/${encodeURIComponent(id)}`, { method: 'DELETE' }, onSessionExpired)
      setRecords((current) => current.filter((item) => (item.id ?? item.uuid) !== id))
      toast.success('DNS record deleted.')
    } catch (error) {
      toast.error(error.message)
    } finally {
      setDeletingId(null)
    }
  }

  return <section className="arvan-dns-page arvan-dns-detail-page">
    <button className="arvan-dns-back-button" type="button" onClick={() => onNavigate('/dns/domains')}><ArrowLeft size={15} /> All domains</button>
    <header className="arvan-dns-page-heading arvan-dns-detail-heading">
      <div className="arvan-dns-detail-title">
        <span className="arvan-dns-domain-avatar"><Globe2 size={20} /></span>
        <h1>{domain}</h1>
      </div>
      <button className="server-secondary-button" type="button" onClick={refreshRecords} disabled={loading}>
        {loading ? <LoadingSpinner size={13} /> : <RefreshCw size={14} />} Refresh records
      </button>
    </header>

    <div className="arvan-dns-domain-meta"><span>ArvanCloud account</span><strong>{accountName || `Connection ${accountId}`}</strong><i /><span>Domain</span><strong>{domain}</strong></div>

    <section className="arvan-dns-panel arvan-dns-records-panel" aria-labelledby="arvan-dns-records-title">
      <div className="arvan-dns-panel-heading arvan-dns-list-heading arvan-dns-record-list-heading">
        <span className="arvan-dns-panel-icon"><Globe2 size={16} /></span>
        <div><h2 id="arvan-dns-records-title">DNS records</h2><p>{records.length} record{records.length === 1 ? '' : 's'} · {proxiedCount} proxied through ArvanCloud</p></div>
        <div className="arvan-dns-heading-actions">
          {!editingRecord && <button className="server-primary-button" type="button" onClick={startCreate}><Plus size={14} /> Add record</button>}
        </div>
      </div>

      <div className="arvan-dns-record-toolbar">
        <label className="arvan-dns-record-search"><Search size={15} aria-hidden="true" /><input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setPage(1) }} placeholder="Search records" aria-label="Search DNS records" /></label>
        <label className="arvan-dns-record-type-filter"><span>Type</span><div className="arvan-dns-select arvan-dns-filter-select"><CustomSelect value={typeFilter} onChange={(value) => { setTypeFilter(value); setPage(1) }} ariaLabel="Filter DNS records by type" options={[{ value: 'All types', label: 'All types' }, ...availableTypes.map((type) => ({ value: type, label: type }))]} /></div></label>
        <span className="arvan-dns-record-total">{filteredRecords.length} of {records.length} records</span>
      </div>

      {loading ? <div className="arvan-dns-loading"><LoadingState spinnerSize={16}>Loading DNS records</LoadingState></div>
        : loadFailed ? <div className="arvan-dns-empty"><CircleAlert size={20} /><strong>DNS records could not be loaded</strong><button className="server-secondary-button" type="button" onClick={loadPage}>Try again</button></div>
          : records.length === 0 ? <div className="arvan-dns-empty"><Globe2 size={20} /><strong>No DNS records found</strong><span>Add a record to this domain or check the machine user’s record permissions.</span><button className="server-primary-button" type="button" onClick={startCreate}><Plus size={14} /> Add first record</button></div>
            : filteredRecords.length === 0 ? <div className="arvan-dns-empty"><Globe2 size={20} /><strong>No matching records</strong><span>Try another name, value, or record type.</span></div>
              : <div className="server-table-scroll arvan-dns-table-wrap"><table className="server-table arvan-dns-table arvan-dns-record-table"><thead><tr><th scope="col">Type</th><th scope="col">Name</th><th scope="col">Value</th><th scope="col">TTL</th><th scope="col">Proxy</th><th scope="col">Actions</th></tr></thead><tbody>
                {pageRecords.map((record) => {
                  const id = record.id ?? record.uuid
                  const protectedRecord = Boolean(record.is_protected || record.protected)
                  const recordName = record.name || '@'
                  const fullName = recordName === '@' ? domain : `${recordName}.${domain}`
                  return <tr key={id || `${record.type}:${record.name}:${recordValue(record)}`}>
                    <td><span className="arvan-dns-type-tag">{String(record.type || '—').toUpperCase()}</span></td>
                    <td><strong title={fullName}>{recordName}</strong><small className="arvan-dns-record-fqdn">{fullName}</small>{protectedRecord && <small className="arvan-dns-protected"><ShieldCheck size={11} /> Protected</small>}</td>
                    <td><code className="arvan-dns-record-value" title={displayRecordValue(record)}>{displayRecordValue(record)}</code></td>
                    <td>{record.ttl ?? '—'}</td>
                    <td><span className={`arvan-dns-cloud-state${record.cloud ? ' is-cloud' : ''}`}>{record.cloud ? 'Proxied' : 'DNS only'}</span></td>
                    <td><div className="arvan-dns-record-actions"><button className="server-secondary-button" type="button" disabled={protectedRecord || !id} onClick={() => startEdit(record)}>Edit</button><button className="arvan-dns-icon-button" type="button" aria-label={`Delete ${recordName} record`} title={protectedRecord ? 'This record is protected' : 'Delete record'} disabled={protectedRecord || !id || deletingId === id} onClick={() => deleteRecord(record)}>{deletingId === id ? <LoadingSpinner size={13} /> : <Trash2 size={14} />}</button></div></td>
                  </tr>
                })}
              </tbody></table></div>}

    </section>

    {recordFormOpen && <div className="server-edit-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !savingRecord) closeRecordForm() }}>
      <section className="server-edit-dialog arvan-dns-record-modal" role="dialog" aria-modal="true" aria-labelledby="arvan-dns-record-form-title" aria-busy={savingRecord}>
        <header className="server-edit-heading"><h2 id="arvan-dns-record-form-title">{editingRecord ? 'Edit DNS record' : 'Create DNS record'}</h2><button className="server-icon-button" type="button" aria-label="Close record form" onClick={closeRecordForm} disabled={savingRecord}><X size={16} /></button></header>
        <form className="server-edit-form arvan-dns-modal-form" onSubmit={saveRecord}>
          <label className="arvan-dns-type-field"><span>Type</span><div className="arvan-dns-select arvan-dns-modal-select"><CustomSelect value={recordForm.type} onChange={(type) => setRecordForm((current) => ({ ...current, type }))} ariaLabel="DNS record type" options={RECORD_TYPES.map((type) => ({ value: type, label: type }))} /></div></label>
          <label>Name<input required maxLength={255} value={recordForm.name} onChange={(event) => setRecordForm((current) => ({ ...current, name: event.target.value }))} placeholder="@ or www" /><small>Use @ for the root domain or enter a subdomain such as www.</small></label>
          <label>TTL<input required type="number" min="0" value={recordForm.ttl} onChange={(event) => setRecordForm((current) => ({ ...current, ttl: event.target.value }))} /></label>
          {recordForm.type === 'A'
            ? <label className="arvan-dns-ip-field">IP addresses<input required value={recordForm.ip} onChange={(event) => setRecordForm((current) => ({ ...current, ip: event.target.value }))} placeholder="203.0.113.10, 203.0.113.11" /></label>
            : <label className="arvan-dns-value-field">Value (JSON)<textarea required rows="4" value={recordForm.value} onChange={(event) => setRecordForm((current) => ({ ...current, value: event.target.value }))} spellCheck="false" /></label>}
          <label className="arvan-dns-cloud-checkbox"><input type="checkbox" checked={recordForm.cloud} onChange={(event) => setRecordForm((current) => ({ ...current, cloud: event.target.checked }))} /> Enable ArvanCloud proxy</label>
          <footer className="server-edit-actions arvan-dns-form-actions"><button className="server-secondary-button" type="button" onClick={closeRecordForm} disabled={savingRecord}>Cancel</button><button className="server-primary-button" type="submit" disabled={savingRecord || !recordForm.name.trim() || !recordForm.ttl || (recordForm.type === 'A' && !recordForm.ip.trim())}>{savingRecord ? <><LoadingSpinner size={13} /> Saving…</> : <><Check size={14} /> {editingRecord ? 'Save changes' : 'Create record'}</>}</button></footer>
        </form>
      </section>
    </div>}
  </section>
}
