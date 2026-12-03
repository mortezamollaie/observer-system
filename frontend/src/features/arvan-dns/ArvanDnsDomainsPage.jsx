import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, ChevronLeft, ChevronRight, CircleAlert, Globe2, KeyRound, RefreshCw } from 'lucide-react'
import toast from 'react-hot-toast'
import { LoadingSpinner, LoadingState } from '../../components/ui/LoadingSpinner.jsx'
import { arvanDnsRequest } from './api.js'
import './ArvanDnsPage.css'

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

function domainKey(domain) { return `${domain.account_id}:${domain.domain}` }
function domainPath(domain) { return `/dns/domains/${domain.account_id}/${encodeURIComponent(domain.domain)}` }

export default function ArvanDnsDomainsPage({ onNavigate, onSessionExpired }) {
  const [domains, setDomains] = useState([])
  const [accounts, setAccounts] = useState([])
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)

  async function loadDomains() {
    setLoading(true)
    setLoadFailed(false)
    try {
      const result = await arvanDnsRequest('/api/v1/arvan-dns/domains', {}, onSessionExpired)
      setDomains(result.domains || [])
      setAccounts(result.accounts || [])
    } catch (error) {
      setLoadFailed(true)
      toast.error(error.message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { loadDomains() }, [])

  const filteredDomains = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    return query ? domains.filter((item) => `${item.domain} ${item.account_name}`.toLocaleLowerCase().includes(query)) : domains
  }, [domains, search])
  const pageCount = Math.max(1, Math.ceil(filteredDomains.length / PAGE_SIZE))
  const currentPage = Math.min(page, pageCount)
  const firstDomainIndex = (currentPage - 1) * PAGE_SIZE
  const pageDomains = filteredDomains.slice(firstDomainIndex, firstDomainIndex + PAGE_SIZE)
  const pageItems = getPageItems(currentPage, pageCount)
  const accountErrors = accounts.filter((account) => account.error)
  const activeAccounts = accounts.filter((account) => account.is_active).length

  function updateSearch(value) {
    setSearch(value)
    setPage(1)
  }

  return <section className="arvan-dns-page">
    <header className="arvan-dns-page-heading">
      <h1>Domains</h1>
      <button className="server-secondary-button" type="button" onClick={loadDomains} disabled={loading}>
        {loading ? <LoadingSpinner size={13} /> : <RefreshCw size={14} />} Refresh domains
      </button>
    </header>

    {accountErrors.length > 0 && <div className="arvan-dns-alert" role="status"><AlertTriangle size={16} aria-hidden="true" /><div><strong>{accountErrors.length} account{accountErrors.length === 1 ? '' : 's'} could not be reached</strong><span>{accountErrors.map((account) => `${account.name}: ${account.error}`).join(' · ')}</span></div></div>}

    <section className="arvan-dns-panel arvan-dns-domains-panel" aria-labelledby="arvan-dns-domains-title">
      <div className="arvan-dns-panel-heading arvan-dns-list-heading">
        <span className="arvan-dns-panel-icon"><Globe2 size={16} /></span>
        <div><h2 id="arvan-dns-domains-title">All domains</h2><p>{domains.length} domain{domains.length === 1 ? '' : 's'} across {activeAccounts} active account{activeAccounts === 1 ? '' : 's'}</p></div>
        <label className="arvan-dns-search"><span>Search domains</span><input type="search" value={search} onChange={(event) => updateSearch(event.target.value)} placeholder="Domain or account" /></label>
      </div>
      {loading ? <div className="arvan-dns-loading"><LoadingState spinnerSize={16}>Loading domains from connected accounts</LoadingState></div>
        : loadFailed ? <div className="arvan-dns-empty"><CircleAlert size={20} /><strong>Domain list could not be loaded</strong><button className="server-secondary-button" type="button" onClick={loadDomains}>Try again</button></div>
          : accounts.length === 0 ? <div className="arvan-dns-empty"><KeyRound size={20} /><strong>No ArvanCloud accounts connected</strong><span>Add machine-user connections before loading domains.</span><button className="server-primary-button" type="button" onClick={() => onNavigate('/dns/accounts')}>Open Machine Users</button></div>
            : domains.length === 0 && accountErrors.length === 0 ? <div className="arvan-dns-empty"><Globe2 size={20} /><strong>No domains were returned</strong><span>Check that the connected machine users have domain access in ArvanCloud.</span></div>
              : filteredDomains.length === 0 ? <div className="arvan-dns-empty"><Globe2 size={20} /><strong>No matching domains</strong><span>Try another domain or account name.</span></div>
                : <>
                  <div className="server-table-scroll arvan-dns-table-wrap"><table className="server-table arvan-dns-table"><thead><tr><th scope="col">Domain</th><th scope="col">ArvanCloud account</th><th scope="col">Status</th><th scope="col"><span className="server-visually-hidden">Open domain settings</span></th></tr></thead><tbody>
                    {pageDomains.map((domain) => {
                      const key = domainKey(domain)
                      const statusLabel = typeof domain.status === 'string' ? domain.status : domain.is_active ? 'Active' : 'Connected'
                      return <tr key={key}>
                        <td><button className="arvan-dns-domain-link" type="button" onClick={() => onNavigate(domainPath(domain))}>{domain.domain}</button></td>
                        <td><span className="arvan-dns-account-tag">{domain.account_name}</span></td>
                        <td><span className="arvan-dns-domain-status"><i aria-hidden="true" />{statusLabel}</span></td>
                        <td><button className="arvan-dns-open-button" type="button" aria-label={`Manage DNS records for ${domain.domain}`} onClick={() => onNavigate(domainPath(domain))}><ChevronRight size={15} /></button></td>
                      </tr>
                    })}
                  </tbody></table></div>
                  {pageCount > 1 && <nav className="command-pagination arvan-dns-pagination" aria-label="Domain pages">
                    <span className="command-pagination-summary">Showing {firstDomainIndex + 1}–{Math.min(firstDomainIndex + PAGE_SIZE, filteredDomains.length)} of {filteredDomains.length} domains</span>
                    <div className="command-pagination-controls">
                      <button className="command-pagination-arrow" type="button" aria-label="Previous page" disabled={currentPage <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}><ChevronLeft size={16} /></button>
                      {pageItems.map((item) => typeof item === 'number'
                        ? <button className={`command-pagination-page ${item === currentPage ? 'active' : ''}`} type="button" key={item} onClick={() => setPage(item)} aria-label={`Page ${item}`} aria-current={item === currentPage ? 'page' : undefined}>{item}</button>
                        : <span className="command-pagination-gap" key={item} aria-hidden="true">…</span>)}
                      <button className="command-pagination-arrow" type="button" aria-label="Next page" disabled={currentPage >= pageCount} onClick={() => setPage((current) => Math.min(pageCount, current + 1))}><ChevronRight size={16} /></button>
                    </div>
                  </nav>}
                </>}
    </section>
  </section>
}
