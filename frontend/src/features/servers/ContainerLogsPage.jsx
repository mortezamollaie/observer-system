import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, RotateCw, ScrollText, Server } from 'lucide-react'
import toast from 'react-hot-toast'
import { LoadingSpinner, LoadingState } from '../../components/ui/LoadingSpinner.jsx'

const MAX_LOG_LINES = 5000
const MAX_LOG_CHARACTERS = 1_500_000

function responseError(payload) {
  if (typeof payload?.detail === 'string') return payload.detail
  return 'Observer could not load this container. Try again.'
}

export default function ContainerLogsPage({ serverId, containerId, onNavigate, onSessionExpired }) {
  const [container, setContainer] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [metadataAttempt, setMetadataAttempt] = useState(0)
  const [connection, setConnection] = useState('connecting')
  const [logs, setLogs] = useState('')
  const [connectionAttempt, setConnectionAttempt] = useState(0)
  const logViewport = useRef(null)
  const followOutput = useRef(true)

  useEffect(() => {
    const controller = new AbortController()
    let active = true
    setLoading(true)
    setLoadError('')
    setContainer(null)
    fetch(`/api/v1/containers/servers/${serverId}/containers/${encodeURIComponent(containerId)}`, {
      credentials: 'include',
      cache: 'no-store',
      signal: controller.signal,
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => ({}))
        if (response.status === 401) {
          onSessionExpired()
          throw new Error('Your session expired. Sign in again.')
        }
        if (!response.ok) throw new Error(responseError(payload))
        return payload
      })
      .then((payload) => { if (active) setContainer(payload) })
      .catch((error) => {
        if (active && error.name !== 'AbortError') {
          setConnection('disconnected')
          setLoadError(error.message || 'Observer could not load this container.')
          toast.error(error.message || 'Observer could not load this container.')
        }
      })
      .finally(() => { if (active) setLoading(false) })
    return () => {
      active = false
      controller.abort()
    }
  }, [containerId, metadataAttempt, onSessionExpired, serverId])

  useEffect(() => {
    if (!container) return undefined
    let active = true
    let serverReportedError = false
    setConnection('connecting')
    setLogs('')
    followOutput.current = true

    const address = new URL(`/api/v1/servers/${serverId}/containers/${encodeURIComponent(containerId)}/logs`, window.location.href)
    address.protocol = address.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(address)

    function appendOutput(value) {
      setLogs((current) => {
        const joined = current + value
        const combined = joined.length > MAX_LOG_CHARACTERS ? joined.slice(-MAX_LOG_CHARACTERS) : joined
        const lines = combined.split(/\r?\n/)
        return lines.length > MAX_LOG_LINES ? lines.slice(-MAX_LOG_LINES).join('\n') : combined
      })
    }

    socket.onmessage = (message) => {
      if (!active) return
      let event
      try {
        event = JSON.parse(message.data)
      } catch {
        appendOutput(String(message.data))
        return
      }
      if (event.type === 'ready') {
        setConnection('connected')
      } else if (event.type === 'log') {
        appendOutput(event.data || '')
      } else if (event.type === 'error') {
        serverReportedError = true
        setConnection('disconnected')
        toast.error(event.message || 'Could not read container logs.', { id: 'container-log-stream-error' })
        socket.close(1011, 'Log stream failed')
      } else if (event.type === 'ended') {
        setConnection('disconnected')
        if (event.message) toast.error(event.message, { id: 'container-log-stream-error' })
      }
    }
    socket.onerror = () => {
      if (!active) return
      serverReportedError = true
      setConnection('disconnected')
      toast.error('The live log connection could not be opened. Check WebSocket support in the HTTPS reverse proxy, then check server SSH and Docker access.', { id: 'container-log-stream-error' })
    }
    socket.onclose = (event) => {
      if (!active) return
      setConnection('disconnected')
      if (event.code === 4401) {
        onSessionExpired()
        toast.error('Your session expired. Sign in again.', { id: 'container-log-stream-error' })
      } else if (event.code === 4403) {
        toast.error('Viewing container logs requires the Maintainer role for this server group.', { id: 'container-log-stream-error' })
      } else if (event.code === 4404) {
        toast.error('This container is no longer in the latest server inventory.', { id: 'container-log-stream-error' })
      } else if (event.code === 4408) {
        toast.error('The log request origin did not match this Observer site. Reload the page and try again.', { id: 'container-log-stream-error' })
      } else if (event.code !== 1000 && !serverReportedError) {
        toast.error('The live log connection closed unexpectedly. Try reconnecting.', { id: 'container-log-stream-error' })
      }
    }

    return () => {
      active = false
      if (socket.readyState < WebSocket.CLOSING) socket.close(1000, 'Container log page closed')
    }
  }, [connectionAttempt, container, containerId, onSessionExpired, serverId])

  useEffect(() => {
    const viewport = logViewport.current
    if (viewport && followOutput.current) viewport.scrollTop = viewport.scrollHeight
  }, [logs])

  const connectionLabel = connection === 'connected' ? 'Connected' : connection === 'connecting' ? 'Connecting' : 'Disconnected'

  return <div className="container-logs-page containers-page command-center">
    <section className="page-heading container-logs-heading">
      <div className="container-logs-title">
        <button className="container-logs-back" type="button" onClick={() => onNavigate?.('/containers')}><ArrowLeft size={14} aria-hidden="true" />Containers</button>
        <p className="eyebrow">CONTAINER LOGS</p>
        <h1>{loading ? 'Container logs' : container?.name || 'Container logs'}</h1>
        {container && <div className="container-logs-metadata"><span><Server size={13} aria-hidden="true" />{container.server_name}</span><span>{container.server_address}</span><code title={container.container_id}>{container.container_id.slice(0, 12)}</code></div>}
      </div>
      <div className="container-logs-actions">
        <span className={'container-logs-connection is-' + connection} role="status" aria-label={connectionLabel} aria-busy={connection === 'connecting'}>{connection === 'connecting' ? <><LoadingSpinner size={14} /><span className="server-visually-hidden">Connecting</span></> : <><i aria-hidden="true" />{connectionLabel}</>}</span>
        {connection === 'disconnected' && !loading && !loadError && <button className="secondary-button compact" type="button" onClick={() => setConnectionAttempt((current) => current + 1)}><RotateCw size={14} aria-hidden="true" />Reconnect</button>}
      </div>
    </section>

    {loadError && <button className="text-button" type="button" onClick={() => setMetadataAttempt((current) => current + 1)}>Retry loading container logs</button>}

    {loading ? <LoadingState className="containers-empty-state" spinnerSize={22}>Loading container logs</LoadingState> : loadError ? <div className="containers-empty-state"><ScrollText size={22} aria-hidden="true" /><strong>No container data available</strong></div> : <section className="container-logs-panel" aria-label="Container log stream">
      <header className="container-logs-panel-heading"><strong>Live output</strong><span>Last 200 lines and new logs</span></header>
      <div className="container-logs-output" ref={logViewport} role="region" aria-label="Live container logs" aria-live="off" tabIndex={0} onScroll={(event) => {
        const viewport = event.currentTarget
        followOutput.current = viewport.scrollHeight - viewport.scrollTop - viewport.clientHeight < 80
      }}>
        <pre>{logs || (connection === 'connecting' ? 'Connecting to Docker logs…' : connection === 'connected' ? 'Waiting for container output…' : 'No container log output.')}</pre>
      </div>
    </section>}
  </div>
}
