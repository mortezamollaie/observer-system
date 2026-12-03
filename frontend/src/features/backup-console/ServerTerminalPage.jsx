import { useEffect, useRef, useState } from 'react'
import { Terminal as TerminalIcon, Unplug } from 'lucide-react'
import toast from 'react-hot-toast'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import '@xterm/xterm/css/xterm.css'
import CustomSelect from '../../components/ui/CustomSelect.jsx'
import { LoadingSpinner } from '../../components/ui/LoadingSpinner.jsx'

export default function ServerTerminalPage({ onSessionExpired }) {
  const [servers, setServers] = useState([])
  const [serverId, setServerId] = useState('')
  const [connection, setConnection] = useState('disconnected')
  const [connectKey, setConnectKey] = useState(0)
  const terminalHost = useRef(null)

  useEffect(() => {
    let active = true
    fetch('/api/v1/servers').then(async (response) => {
      if (response.status === 401) { onSessionExpired(); return [] }
      const payload = await response.json().catch(() => [])
      if (!response.ok) throw new Error(payload.detail || 'Unable to load servers.')
      return payload
    }).then((items) => { if (active) { setServers(items); if (items.length && !serverId) setServerId(String(items[0].id)) } })
      .catch((loadError) => { if (active) toast.error(loadError.message) })
    return () => { active = false }
  }, [])

  useEffect(() => {
    if (!connectKey || !serverId || !terminalHost.current) return undefined
    let socket
    let disposed = false
    let connectionErrorReported = false
    const reportError = (message) => {
      connectionErrorReported = true
      toast.error(message, { id: 'ssh-terminal-connection-error' })
    }
    const terminal = new Terminal({
      cursorBlink: true,
      convertEol: true,
      fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
      fontSize: 14,
      theme: { background: '#171b1d', foreground: '#e6ecee', cursor: '#83c9a4', selectionBackground: '#375849' },
      scrollback: 5000,
    })
    const fit = new FitAddon()
    terminal.loadAddon(fit)
    terminal.open(terminalHost.current)
    fit.fit()
    terminal.focus()
    const address = new URL('/api/v1/servers/' + serverId + '/terminal', window.location.href)
    address.protocol = address.protocol === 'https:' ? 'wss:' : 'ws:'
    setConnection('connecting')
    socket = new WebSocket(address)
    socket.onopen = () => {
      if (!disposed) socket.send(JSON.stringify({ type: 'resize', cols: terminal.cols, rows: terminal.rows }))
    }
    socket.onmessage = (message) => {
      if (!disposed) {
        try {
          const event = JSON.parse(message.data)
          if (event.type === 'ready') {
            setConnection('connected')
            terminal.writeln('Observer secure SSH session · 30 minute limit')
            terminal.focus()
            return
          }
          if (event.type === 'error') {
            reportError(event.message || 'SSH terminal authentication failed. Check the server credentials.')
            return
          }
        } catch {}
        terminal.write(String(message.data))
      }
    }
    socket.onerror = () => { if (!disposed) reportError('The SSH terminal could not connect. Check the server credentials and try again.') }
    socket.onclose = (event) => {
      if (!disposed) {
        setConnection('disconnected')
        if (event.code === 4401) { onSessionExpired(); reportError('Your session expired. Sign in again.') }
        else if (event.code === 4403) reportError('Terminal access requires the Maintainer role for this server group.')
        else if (event.code === 4408) reportError('The terminal request origin did not match this Observer site. Reload the page and try again.')
        else if (event.code === 4409) reportError('This server already has an active terminal session.')
        else if (event.code !== 1000 && !connectionErrorReported) reportError('The SSH terminal disconnected before the server was ready. Check the server credentials and try again.')
      }
    }
    const input = terminal.onData((data) => {
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'input', data }))
    })
    const resize = () => {
      fit.fit()
      if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify({ type: 'resize', cols: terminal.cols, rows: terminal.rows }))
    }
    window.addEventListener('resize', resize)
    return () => {
      disposed = true
      window.removeEventListener('resize', resize)
      input.dispose()
      if (socket && socket.readyState < WebSocket.CLOSING) socket.close(1000, 'Closed by user')
      terminal.dispose()
    }
  }, [connectKey, serverId])

  const options = servers.map((server) => ({ value: String(server.id), label: server.name, detail: server.address + ':' + server.ssh_port }))
  function disconnect() {
    setConnectKey(0)
    setConnection('disconnected')
    if (terminalHost.current) terminalHost.current.replaceChildren()
  }

  return <div className="server-page-frame">
    <section className="page-heading"><div><h1>SSH terminal</h1><p className="muted">Open an audited interactive shell using the selected server or group credential.</p></div></section>
    <aside className="command-security-note"><TerminalIcon size={18} /><p><strong>Privileged interactive access.</strong> Terminal sessions require the group Maintainer role, are limited to 30 minutes, and record the user, server, source address, and session outcome. Terminal contents are not stored because they may contain secrets.</p></aside>
    <section className="terminal-workspace">
      <div className="terminal-toolbar"><label>Server<CustomSelect value={serverId} onChange={setServerId} options={options} placeholder="Choose a server" ariaLabel="Choose SSH terminal server" /></label>
        {connection === 'connected' ? <button className="secondary-button" type="button" onClick={disconnect}><Unplug size={16} /> Disconnect</button> : <button className="primary-button compact" type="button" disabled={!serverId || connection === 'connecting'} onClick={() => setConnectKey((value) => value + 1)}><TerminalIcon size={16} />Connect</button>}
        <span className={'terminal-connection-state ' + connection} role="status" aria-label={connection === 'connecting' ? 'Connecting' : connection}><i />{connection === 'connecting' ? <LoadingSpinner size={14} /> : connection}</span>
      </div>
      <div className="terminal-screen" ref={terminalHost} aria-label="Interactive SSH terminal" />
      <p className="terminal-footnote">Use Ctrl+C to interrupt the current process. Close the session when you finish.</p>
    </section>
  </div>
}
