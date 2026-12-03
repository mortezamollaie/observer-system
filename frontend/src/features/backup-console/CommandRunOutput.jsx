import { useEffect, useRef } from 'react'
import { Check, Circle, CircleX, LoaderCircle, Square } from 'lucide-react'

function formatDate(value) {
  return value ? new Intl.DateTimeFormat(document.documentElement.lang === 'fa' ? 'fa-IR' : 'en', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(value)) : '—'
}

function RunOutputText({ stdout, stderr, live }) {
  const outputRef = useRef(null)
  const followOutputRef = useRef(true)
  const output = [stdout && `stdout:\n${stdout}`, stderr && `stderr:\n${stderr}`].filter(Boolean).join('\n\n')

  useEffect(() => {
    const element = outputRef.current
    if (live && element && followOutputRef.current) element.scrollTop = element.scrollHeight
  }, [live, output])

  return <pre ref={outputRef} onScroll={(event) => {
    const { scrollHeight, scrollTop, clientHeight } = event.currentTarget
    followOutputRef.current = scrollHeight - scrollTop - clientHeight <= 28
  }}>{output}</pre>
}

export default function CommandRunOutput({ run, live = false, onStop, stopPending = false }) {
  if (!run) return null
  const active = ['queued', 'running', 'stopping'].includes(run.status)
  const badgeTone = run.status === 'success' ? 'healthy' : active ? 'warning' : run.status === 'cancelled' ? 'neutral' : 'missing'
  const canStop = ['queued', 'running'].includes(run.status) && onStop
  return <div className="command-run-output">
    <div className="command-run-heading"><strong>{run.scope === 'project' ? 'Project run' : 'Command run'} · {formatDate(run.started_at)} · {run.server_name} · {run.working_directory}</strong><div className="command-run-heading-actions"><span className={`badge ${badgeTone}`} role="status" aria-live="polite"><i />{run.status}</span>{canStop && <button className="secondary-button compact command-run-stop-button" type="button" onClick={onStop} disabled={stopPending} aria-label="Stop this run" title="Stop this run">{stopPending ? <><LoaderCircle className="server-spin" size={14} />Stopping…</> : <><Square size={13} />Stop</>}</button>}{run.status === 'stopping' && <button className="secondary-button compact command-run-stop-button" type="button" disabled aria-label="Stopping this run"><LoaderCircle className="server-spin" size={14} />Stopping…</button>}</div></div>
    {(run.command_results || []).map((result, index) => {
      const StepIcon = result.status === 'success' ? Check : ['failed', 'cancelled'].includes(result.status) ? CircleX : result.status === 'running' ? LoaderCircle : Circle
      return <article className="command-result" key={`${run.id}-${result.command_id || index}`}>
        <div className="command-result-heading"><strong>{result.name || 'Execution'}</strong><span className={`command-step-status ${result.status}`}><StepIcon size={15} aria-hidden="true" className={result.status === 'running' ? 'server-spin' : undefined} />{result.status}{result.exit_code !== null && result.exit_code !== undefined ? ` · exit ${result.exit_code}` : ''}</span></div>
        {run.project_type === 'MSC' && result.server_name && <small className="command-result-target">{result.server_name} · {result.working_directory}</small>}
        {result.command_text && <code className="command-code">{result.command_text}</code>}
        {result.error_message && <p className={['cancelled', 'skipped'].includes(result.status) ? 'command-result-note' : 'form-error'}>{result.error_message}</p>}
        {(result.stdout || result.stderr) && <RunOutputText stdout={result.stdout} stderr={result.stderr} live={live} />}
        {result.truncated && <small className="muted">Output was shortened to keep the execution log bounded.</small>}
      </article>
    })}
  </div>
}
