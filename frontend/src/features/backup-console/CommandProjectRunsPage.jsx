import { useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { ArrowLeft, LoaderCircle, RotateCw } from 'lucide-react'
import CommandRunOutput from './CommandRunOutput.jsx'
import { LoadingState } from '../../components/ui/LoadingSpinner.jsx'

function formatDate(value) {
  return value ? new Intl.DateTimeFormat(document.documentElement.lang === 'fa' ? 'fa-IR' : 'en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—'
}

function badgeTone(status) {
  if (status === 'success') return 'healthy'
  if (['queued', 'running', 'stopping'].includes(status)) return 'warning'
  if (status === 'cancelled') return 'neutral'
  return 'missing'
}

export default function CommandProjectRunsPage({ projectId, onNavigate, onSessionExpired }) {
  const [project, setProject] = useState(null)
  const [runs, setRuns] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [stoppingRuns, setStoppingRuns] = useState({})
  const liveOutputRef = useRef(null)
  const followLiveOutputRef = useRef(true)

  async function request(path, options = {}) {
    const response = await fetch(path, {
      ...options,
      credentials: 'include',
      cache: 'no-store',
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
    })
    const payload = await response.json().catch(() => ({}))
    if (response.status === 401) {
      onSessionExpired()
      throw new Error('Your session expired. Sign in again to continue.')
    }
    if (!response.ok) throw new Error(typeof payload.detail === 'string' ? payload.detail : 'The request could not be completed.')
    return payload
  }

  async function loadPage() {
    setLoading(true)
    setError('')
    try {
      const [projectData, runData] = await Promise.all([
        request('/api/v1/command-projects'),
        request(`/api/v1/command-projects/${projectId}/runs?limit=20`),
      ])
      if (!Array.isArray(projectData) || !Array.isArray(runData)) throw new Error('The execution history response was invalid. Refresh and try again.')
      const currentProject = projectData.find((item) => String(item.id) === String(projectId))
      if (!currentProject) throw new Error('This command project could not be found.')
      setProject(currentProject)
      setRuns(runData)
    } catch (loadError) {
      setError(loadError.message)
      toast.error(loadError.message, { id: 'command-history-load-error' })
    } finally {
      setLoading(false)
    }
  }

  async function stopRun(run) {
    if (!run || !['queued', 'running'].includes(run.status) || stoppingRuns[run.id]) return
    setStoppingRuns((current) => ({ ...current, [run.id]: true }))
    try {
      const stoppedRun = await request(`/api/v1/command-projects/${projectId}/runs/${run.id}/stop`, { method: 'POST' })
      setRuns((current) => current.map((item) => item.id === run.id ? stoppedRun : item))
      toast.success(stoppedRun.status === 'cancelled' ? 'Queued run cancelled.' : 'Stop requested.')
    } catch (stopError) {
      toast.error(stopError.message, { id: `command-run-stop-${run.id}` })
    } finally {
      setStoppingRuns((current) => ({ ...current, [run.id]: false }))
    }
  }

  useEffect(() => { void loadPage() }, [projectId])

  useEffect(() => {
    const controller = new AbortController()
    let requestInFlight = false
    const refreshRecentRuns = async () => {
      if (requestInFlight) return
      requestInFlight = true
      try {
        const recentRuns = await request(`/api/v1/command-projects/${projectId}/runs?limit=10`, { signal: controller.signal })
        if (!Array.isArray(recentRuns) || controller.signal.aborted) return
        setRuns((current) => {
          const byId = new Map(current.map((run) => [run.id, run]))
          for (const run of recentRuns) byId.set(run.id, { ...byId.get(run.id), ...run })
          return [...byId.values()].sort((left, right) => Date.parse(right.started_at) - Date.parse(left.started_at)).slice(0, 20)
        })
      } catch (refreshError) {
        if (!controller.signal.aborted && refreshError.name !== 'AbortError') {
          setError(refreshError.message)
          toast.error(refreshError.message, { id: 'command-history-refresh-error' })
        }
      } finally {
        requestInFlight = false
      }
    }
    const timer = window.setInterval(() => { void refreshRecentRuns() }, 5000)
    return () => { window.clearInterval(timer); controller.abort() }
  }, [projectId])

  const activeRunIds = runs.filter((run) => ['queued', 'running', 'stopping'].includes(run.status)).map((run) => run.id).join(',')
  useEffect(() => {
    if (!activeRunIds) return undefined
    const controller = new AbortController()
    const runIds = activeRunIds.split(',')
    const refreshActiveRuns = async () => {
      const updates = await Promise.allSettled(runIds.map((runId) => request(`/api/v1/command-projects/${projectId}/runs/${runId}`, { signal: controller.signal })))
      if (controller.signal.aborted) return
      const failed = updates.find((update) => update.status === 'rejected' && update.reason?.name !== 'AbortError')
      if (failed) {
        const message = failed.reason?.message || 'Could not refresh the current execution.'
        setError(message)
        toast.error(message, { id: 'command-run-refresh-error' })
      }
      const freshRuns = updates.filter((update) => update.status === 'fulfilled').map((update) => update.value)
      if (freshRuns.length) setRuns((current) => current.map((run) => freshRuns.find((fresh) => fresh.id === run.id) || run))
    }
    void refreshActiveRuns()
    const timer = window.setInterval(() => { void refreshActiveRuns() }, 1200)
    return () => { window.clearInterval(timer); controller.abort() }
  }, [activeRunIds, projectId])

  const activeRuns = runs.filter((run) => ['queued', 'running', 'stopping'].includes(run.status))
  const previousRuns = runs.filter((run) => !['queued', 'running', 'stopping'].includes(run.status))
  const activeRevision = activeRuns.map((run) => `${run.id}:${run.revision}:${run.status}`).join('|')

  useEffect(() => {
    const output = liveOutputRef.current
    if (!output || !followLiveOutputRef.current) return
    output.scrollTop = output.scrollHeight
  }, [activeRevision])

  return <div className="server-page-frame command-center command-execution-history-page">
    <section className="page-heading">
      <div><h1>Execution history</h1><p className="muted">{project?.name || 'Command project'} · {project?.server_name || 'Server'} · {project?.working_directory || ''}</p></div>
      <div className="command-heading-actions"><button className="icon-button" type="button" onClick={() => onNavigate?.('/commands')} aria-label="Back to commands" title="Back to commands"><ArrowLeft size={16} /></button><button className="icon-button" type="button" onClick={() => void loadPage()} disabled={loading} aria-label="Refresh execution history" title="Refresh"><RotateCw size={16} /></button></div>
    </section>

    {loading ? <LoadingState className="command-empty-state" spinnerSize={20}>Loading execution history</LoadingState>
      : error && !project ? <div className="command-empty-state"><button className="secondary-button" type="button" onClick={() => void loadPage()}><RotateCw size={15} />Retry</button></div>
        : <>
          {activeRuns.length > 0 && <section className="command-history-section" aria-label="Current batch output">
            <div className="command-live-output-viewport" ref={liveOutputRef} tabIndex={0} aria-label="Live command batch output" onScroll={(event) => {
              const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
              followLiveOutputRef.current = scrollHeight - scrollTop - clientHeight <= 40
            }}><div className="command-run-history">{activeRuns.map((run) => <CommandRunOutput run={run} live key={run.id} onStop={() => void stopRun(run)} stopPending={Boolean(stoppingRuns[run.id])} />)}</div></div>
          </section>}

          {previousRuns.length > 0 && <section className="command-history-section" aria-label="Previous batches">
            <div className="command-run-history">{previousRuns.map((run) => <details className="command-history-item" key={run.id}>
              <summary><span>Batch #{run.id} · {formatDate(run.started_at)}</span><span className={`badge ${badgeTone(run.status)}`}><i />{run.status}</span></summary>
              <CommandRunOutput run={run} />
            </details>)}</div>
          </section>}
        </>}
  </div>
}
