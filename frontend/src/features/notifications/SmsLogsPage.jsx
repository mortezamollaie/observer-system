import { useCallback, useEffect, useState } from 'react'
import { ChevronLeft, ChevronRight, LoaderCircle, MessageSquare, RefreshCw, X } from 'lucide-react'
import toast from 'react-hot-toast'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'

const PAGE_SIZE = 20

function detailFrom(payload, fallback) {
  if (typeof payload?.detail === 'string') return payload.detail
  if (Array.isArray(payload?.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return fallback
}

function formatDate(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
}

function formatPercent(value) {
  return value === null || value === undefined ? '—' : `${Number(value).toFixed(1)}%`
}

export default function SmsLogsPage({ onSessionExpired }) {
  const [page, setPage] = useState(1)
  const [refreshKey, setRefreshKey] = useState(0)
  const [result, setResult] = useState({ items: [], total: 0, total_pages: 1 })
  const [loading, setLoading] = useState(true)
  const [selectedLog, setSelectedLog] = useState(null)
  const [responseLoading, setResponseLoading] = useState(false)

  const loadLogs = useCallback(async (signal) => {
    setLoading(true)
    try {
      const response = await fetch(`/api/v1/sms-logs?page=${page}&page_size=${PAGE_SIZE}`, {
        credentials: 'include',
        cache: 'no-store',
        signal,
      })
      const payload = await response.json().catch(() => ({}))
      if (response.status === 401) {
        onSessionExpired()
        throw new Error('Your session has ended. Sign in again to continue.')
      }
      if (!response.ok) throw new Error(detailFrom(payload, 'Observer could not load SMS logs. Try again.'))
      setResult(payload)
    } catch (requestError) {
      if (requestError.name !== 'AbortError') toast.error(requestError.message || 'Observer could not load SMS logs. Try again.')
    } finally {
      if (!signal.aborted) setLoading(false)
    }
  }, [onSessionExpired, page])

  useEffect(() => {
    const controller = new AbortController()
    loadLogs(controller.signal)
    return () => controller.abort()
  }, [loadLogs, refreshKey])

  useEffect(() => {
    if (!selectedLog) return undefined
    function closeOnEscape(event) {
      if (event.key === 'Escape') setSelectedLog(null)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [selectedLog])

  async function openResponse(entry) {
    setSelectedLog(entry)
    setResponseLoading(true)
    try {
      const response = await fetch(`/api/v1/sms-logs/${entry.id}`, {
        credentials: 'include',
        cache: 'no-store',
      })
      const payload = await response.json().catch(() => ({}))
      if (response.status === 401) {
        onSessionExpired()
        throw new Error('Your session has ended. Sign in again to continue.')
      }
      if (!response.ok) throw new Error(detailFrom(payload, 'Observer could not load the SMS response. Try again.'))
      setSelectedLog((current) => current?.id === entry.id ? { ...current, ...payload } : current)
    } catch (requestError) {
      toast.error(requestError.message || 'Observer could not load the SMS response. Try again.')
    } finally {
      setResponseLoading(false)
    }
  }

  const totalPages = Math.max(1, result.total_pages || 1)

  return (
    <div className="servers-page report-page sms-logs-page">
      <header className="servers-page-heading report-page-heading">
        <div>
          <h1 id="sms-logs-page-title">SMS Logs</h1>
        </div>
        <button className="server-secondary-button" type="button" onClick={() => setRefreshKey((current) => current + 1)} disabled={loading}>
          {loading ? <LoaderCircle className="server-spin" size={15} /> : <RefreshCw size={15} />}
          Refresh
        </button>
      </header>

      <section className="sms-logs-section" aria-labelledby="sms-logs-page-title">
        {loading ? (
          <LoadingState className="report-table-loading" spinnerSize={17}>Loading SMS logs</LoadingState>
        ) : result.items.length === 0 ? (
          <div className="report-table-empty"><MessageSquare size={20} />No SMS attempts have been logged.</div>
        ) : (
          <>
            <div className="report-table-scroll">
              <table className="report-table sms-logs-table">
                <thead><tr>
                  <th scope="col">Time</th>
                  <th scope="col">Server</th>
                  <th scope="col">Event</th>
                  <th scope="col">Current / threshold</th>
                  <th scope="col">Recipient</th>
                  <th scope="col">Result</th>
                  <th scope="col">Details</th>
                </tr></thead>
                <tbody>
                  {result.items.map((entry) => (
                    <tr key={entry.id}>
                      <td>{formatDate(entry.created_at)}</td>
                      <td>{entry.server_name || '—'}</td>
                      <td>{entry.message_type === 'test' ? 'Test message' : `Threshold · ${entry.metric || 'Resource'}`}</td>
                      <td>{entry.message_type === 'test' ? '—' : `${formatPercent(entry.current_value)} / ${formatPercent(entry.threshold_value)}`}</td>
                      <td>{entry.recipient}</td>
                      <td><span className={`server-status server-status-${entry.status === 'accepted' ? 'success' : 'failed'}`}><i aria-hidden="true" />{entry.status === 'accepted' ? 'Accepted' : 'Failed'}</span></td>
                      <td className="sms-log-detail"><button className="sms-log-detail-button" type="button" onClick={() => openResponse(entry)} disabled={responseLoading} title="View the response from SMS.ir"><span title={entry.detail}>{entry.detail || 'No response details'}</span><b>View</b></button></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <nav className="report-pagination" aria-label="SMS log pages">
              <span>Page {page} of {totalPages}</span>
              <div>
                <button type="button" className="server-page-button" aria-label="Previous SMS logs" onClick={() => setPage((current) => Math.max(1, current - 1))} disabled={page <= 1 || loading}><ChevronLeft size={16} /></button>
                <button type="button" className="server-page-button" aria-label="Next SMS logs" onClick={() => setPage((current) => Math.min(totalPages, current + 1))} disabled={page >= totalPages || loading}><ChevronRight size={16} /></button>
              </div>
            </nav>
          </>
        )}
      </section>

      {selectedLog && (
        <div className="server-edit-backdrop sms-response-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setSelectedLog(null) }}>
          <section className="server-edit-dialog sms-response-dialog" role="dialog" aria-modal="true" aria-labelledby="sms-response-title" onMouseDown={(event) => event.stopPropagation()}>
            <header className="server-edit-heading">
              <div><p className="eyebrow">SMS.IR RESPONSE</p><h2 id="sms-response-title">{selectedLog.server_name || 'SMS.ir test'}</h2><small>{formatDate(selectedLog.created_at)} · {selectedLog.status === 'accepted' ? 'Accepted' : 'Failed'}</small></div>
              <button className="server-page-button" type="button" aria-label="Close SMS response" onClick={() => setSelectedLog(null)}><X size={16} /></button>
            </header>
            <div className="sms-response-context"><span>{selectedLog.message_type === 'test' ? 'Test message' : `Threshold · ${selectedLog.metric || 'Resource'}`}</span><span>{selectedLog.recipient}</span></div>
            <h3>Provider response</h3>
            {responseLoading ? (
              <LoadingState className="sms-response-loading" spinnerSize={16}>Loading SMS response</LoadingState>
            ) : (
              <pre className="sms-provider-response">{selectedLog.provider_response || 'No provider response was recorded for this attempt.'}</pre>
            )}
            {selectedLog.detail && <p className="sms-response-detail">{selectedLog.detail}</p>}
          </section>
        </div>
      )}
    </div>
  )
}
