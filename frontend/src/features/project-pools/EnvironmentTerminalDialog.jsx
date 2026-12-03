import { useEffect, useRef, useState } from 'react'
import { Terminal as TerminalIcon, X } from 'lucide-react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import toast from 'react-hot-toast'

export default function EnvironmentTerminalDialog({ environment, onClose, onSessionExpired, theme = 'light' }) {
  const hostRef = useRef(null)
  const [connection, setConnection] = useState('connecting')

  useEffect(() => {
    const host = hostRef.current
    if (!host) return undefined
    let active = true
    let reportedError = false
    const terminal = new Terminal({
      cursorBlink: true,
      convertEol: true,
      fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
      fontSize: 14,
      scrollback: 4000,
      theme: theme === 'dark'
        ? { background: '#06090d', foreground: '#e6edf3', cursor: '#22d3ee', selectionBackground: '#164e63' }
        : { background: '#171a18', foreground: '#e6e8e6', cursor: '#9ec5a7', selectionBackground: '#375849' },
    })
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.open(host)
    fit.fit()
    const socketUrl = new URL(`/api/v1/project-pools/environments/${environment.id}/terminal`, window.location.href)
    socketUrl.protocol = socketUrl.protocol === 'https:' ? 'wss:' : 'ws:'
    const socket = new WebSocket(socketUrl)
    const resize = () => {
      if (!host.clientWidth || !host.clientHeight) return
      fit.fit()
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'resize', cols: terminal.cols, rows: terminal.rows }))
    }
    const observer = new ResizeObserver(resize)
    observer.observe(host)
    window.addEventListener('resize', resize)
    socket.onopen = resize
    socket.onmessage = ({ data }) => {
      if (!active) return
      let event
      try { event = JSON.parse(data) } catch { terminal.write(String(data)); return }
      if (event.type === 'ready') {
        setConnection('connected')
        terminal.focus()
      } else if (event.type === 'output') terminal.write(event.data || '')
      else if (event.type === 'error') {
        reportedError = true
        setConnection('disconnected')
        toast.error(event.message || 'Could not open the environment shell.')
        terminal.writeln(`\r\n[Observer] ${event.message || 'Could not open the environment shell.'}`)
      } else if (event.type === 'ended') {
        setConnection('disconnected')
        if (event.message) terminal.writeln(`\r\n[Observer] ${event.message}`)
      }
    }
    socket.onerror = () => {
      if (!active) return
      reportedError = true
      setConnection('disconnected')
      toast.error('The environment terminal connection could not be opened.')
    }
    socket.onclose = (event) => {
      if (!active) return
      setConnection('disconnected')
      if (event.code === 4401) {
        onSessionExpired?.()
        toast.error('Your Observer session expired. Sign in again.')
      } else if (event.code === 4403) toast.error('Your account is not allowed to access this environment.')
      else if (event.code === 4404) toast.error('This environment is no longer ready.')
      else if (event.code === 4409) toast.error('A terminal session is already open for this environment.')
      else if (event.code !== 1000 && !reportedError) toast.error('The environment terminal disconnected unexpectedly.')
    }
    const input = terminal.onData((data) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'input', data }))
    })
    host.addEventListener('pointerdown', () => terminal.focus())
    return () => {
      active = false
      observer.disconnect()
      window.removeEventListener('resize', resize)
      input.dispose()
      if (socket.readyState < WebSocket.CLOSING) socket.close(1000, 'Environment terminal closed')
      terminal.dispose()
    }
  }, [environment.id, onSessionExpired, theme])

  return <div className="project-pool-project-modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}>
    <section className="project-pool-profile-modal project-pool-environment-terminal-dialog" role="dialog" aria-modal="true" aria-labelledby="environment-terminal-title">
      <button className="icon-button project-pool-project-modal-close" type="button" onClick={onClose} aria-label="Close environment terminal"><X size={17} /></button>
      <div className="project-pool-terminal-title"><TerminalIcon size={18} aria-hidden="true" /><div><h2 id="environment-terminal-title">Environment terminal</h2><p>{environment.project_title} · {environment.branch} · {environment.domain}</p></div><span className={'project-pool-terminal-connection is-' + connection}>{connection}</span></div>
      <div className="project-pool-terminal-screen" ref={hostRef} aria-label="Interactive environment shell" />
      <p className="project-pool-terminal-note">Shell access runs inside this temporary environment. Terminal contents are not stored.</p>
    </section>
  </div>
}
