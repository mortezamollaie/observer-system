import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, RotateCw, Server, Terminal as TerminalIcon, Unplug } from 'lucide-react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import toast from 'react-hot-toast'
import { LoadingSpinner, LoadingState } from '../../components/ui/LoadingSpinner.jsx'

function responseError(payload) {
  if (typeof payload?.detail === 'string') return payload.detail
  return 'Observer could not load this container. Try again.'
}

export default function ContainerTerminalPage({ serverId, containerId, onNavigate, onSessionExpired, theme = 'light' }) {
  const [container, setContainer] = useState(null)
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [metadataAttempt, setMetadataAttempt] = useState(0)
  const [connection, setConnection] = useState('connecting')
  const [connectionAttempt, setConnectionAttempt] = useState(0)
  const terminalHost = useRef(null)
  const socketRef = useRef(null)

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
    if (!container || !terminalHost.current) return undefined
    let active = true
    let serverReportedError = false
    const host = terminalHost.current
    host.replaceChildren()

    const terminal = new Terminal({
      disableStdin: false,
      cursorBlink: true,
      convertEol: true,
      fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
      fontSize: 14,
      theme: theme === 'dark'
        ? { background: '#06090d', foreground: '#e6edf3', cursor: '#22d3ee', selectionBackground: '#164e63' }
        : { background: '#171a18', foreground: '#e6e8e6', cursor: '#9ec5a7', selectionBackground: '#375849' },
      scrollback: 5000,
    })
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.open(host)
    fit.fit()
    const focusTerminal = () => terminal.focus()
    host.addEventListener('pointerdown', focusTerminal)

    const address = new URL(`/api/v1/servers/${serverId}/containers/${encodeURIComponent(containerId)}/terminal`, window.location.href)
    address.protocol = address.protocol === 'https:' ? 'wss:' : 'ws:'
    setConnection('connecting')
    const socket = new WebSocket(address)
    socketRef.current = socket

    const resize = () => {
      if (!host.clientWidth || !host.clientHeight) return
      fit.fit()
      if (socket.readyState === WebSocket.OPEN) {
        socket.send(JSON.stringify({ type: 'resize', cols: terminal.cols, rows: terminal.rows }))
      }
    }
    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(host)
    window.addEventListener('resize', resize)

    socket.onopen = () => {
      if (active) resize()
    }
    socket.onmessage = (message) => {
      if (!active) return
      let event
      try {
        event = JSON.parse(message.data)
      } catch {
        terminal.write(String(message.data))
        return
      }
      if (event.type === 'ready') {
        setConnection('connected')
        terminal.focus()
      } else if (event.type === 'output') {
        terminal.write(event.data || '')
      } else if (event.type === 'error') {
        serverReportedError = true
        setConnection('disconnected')
        toast.error(event.message || 'Could not open the container shell.', { id: 'container-terminal-error' })
        terminal.writeln(`\r\n[Observer] ${event.message || 'Could not open the container shell.'}`)
      } else if (event.type === 'ended') {
        setConnection('disconnected')
        if (event.message) {
          toast.error(event.message, { id: 'container-terminal-error' })
          terminal.writeln(`\r\n[Observer] ${event.message}`)
        }
      }
    }
    socket.onerror = () => {
      if (!active) return
      serverReportedError = true
      setConnection('disconnected')
      toast.error('The container terminal connection could not be opened. Check WebSocket support, server SSH, and Docker access.', { id: 'container-terminal-error' })
    }
    socket.onclose = (event) => {
      if (!active) return
      setConnection('disconnected')
      if (event.code === 4401) {
        onSessionExpired()
        toast.error('Your session expired. Sign in again.', { id: 'container-terminal-error' })
      } else if (event.code === 4403) {
        toast.error('Opening a container terminal requires the Maintainer role for this server group.', { id: 'container-terminal-error' })
      } else if (event.code === 4404) {
        toast.error('This container is no longer in the latest server inventory.', { id: 'container-terminal-error' })
      } else if (event.code === 4408) {
        toast.error('The terminal request origin did not match this Observer site. Reload the page and try again.', { id: 'container-terminal-error' })
      } else if (event.code === 4409) {
        toast.error('This container already has an active terminal session.', { id: 'container-terminal-error' })
      } else if (event.code !== 1000 && !serverReportedError) {
        toast.error('The container terminal disconnected unexpectedly. Try reconnecting.', { id: 'container-terminal-error' })
      }
    }

    const input = terminal.onData((data) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'input', data }))
    })

    return () => {
      active = false
      resizeObserver.disconnect()
      window.removeEventListener('resize', resize)
      host.removeEventListener('pointerdown', focusTerminal)
      input.dispose()
      if (socketRef.current === socket) socketRef.current = null
      if (socket.readyState < WebSocket.CLOSING) socket.close(1000, 'Container terminal page closed')
      terminal.dispose()
    }
  }, [connectionAttempt, container, containerId, onSessionExpired, serverId, theme])

  const connectionLabel = connection === 'connected' ? 'Connected' : connection === 'connecting' ? 'Connecting' : 'Disconnected'

  return <div className="container-terminal-page containers-page command-center">
    <section className="page-heading container-logs-heading">
      <div className="container-logs-title">
        <button className="container-logs-back" type="button" onClick={() => onNavigate?.('/containers')}><ArrowLeft size={14} aria-hidden="true" />Containers</button>
        <h1>{loading ? 'Container terminal' : container?.name || 'Container terminal'}</h1>
        {container && <div className="container-logs-metadata"><span><Server size={13} aria-hidden="true" />{container.server_name}</span><span>{container.server_address}</span><code title={container.container_id}>{container.container_id.slice(0, 12)}</code></div>}
      </div>
      <div className="container-logs-actions">
        <span className={'container-logs-connection is-' + connection} role="status" aria-label={connectionLabel} aria-busy={connection === 'connecting'}>{connection === 'connecting' ? <><LoadingSpinner size={14} /><span className="server-visually-hidden">Connecting</span></> : <><i aria-hidden="true" />{connectionLabel}</>}</span>
        {!loading && !loadError && (connection === 'connected' || connection === 'connecting')
          ? <button className="secondary-button compact" type="button" onClick={() => socketRef.current?.close(1000, 'Closed by user')}><Unplug size={14} aria-hidden="true" />Disconnect</button>
          : !loading && !loadError && <button className="secondary-button compact" type="button" onClick={() => setConnectionAttempt((current) => current + 1)}><RotateCw size={14} aria-hidden="true" />Reconnect</button>}
      </div>
    </section>

    <aside className="container-terminal-note"><TerminalIcon size={17} aria-hidden="true" /><p><strong>Interactive container access.</strong> Commands run inside this container. Sessions require the Maintainer role and are audited; terminal contents are not stored.</p></aside>
    {loadError && <button className="text-button" type="button" onClick={() => setMetadataAttempt((current) => current + 1)}>Retry loading container</button>}

    {loading ? <LoadingState className="containers-empty-state" spinnerSize={22}>Loading container terminal</LoadingState> : loadError ? <div className="containers-empty-state"><TerminalIcon size={22} aria-hidden="true" /><strong>No container data available</strong></div> : <section className="container-terminal-panel" aria-label="Interactive container terminal">
      <header className="container-logs-panel-heading"><strong>Container shell</strong><span>{container?.state || 'Unknown state'} · 30 minute session limit</span></header>
      <div className="container-terminal-screen" ref={terminalHost} aria-label="Interactive container shell" />
      <p className="container-terminal-footnote">Use Ctrl+C to interrupt the current process. Disconnect when you finish.</p>
    </section>}
  </div>
}
