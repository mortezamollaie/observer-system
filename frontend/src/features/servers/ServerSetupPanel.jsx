import {
  CircleAlert,
  CircleCheck,
  Copy,
  KeyRound,
  LoaderCircle,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react'

function HelpButton() {
  return (
    <details className="server-help">
      <summary aria-label="SSH setup instructions" title="SSH setup instructions">i</summary>
      <div className="server-help-popover">
        <strong>Connect with an Observer SSH key</strong>
        <ol>
          <li>Compare the host fingerprint with your provider console. Confirm it only if the values match.</li>
          <li>Add the Observer public key to the SSH user’s <code>~/.ssh/authorized_keys</code> file.</li>
          <li>Keep <code>~/.ssh</code> at permission <code>700</code> and <code>authorized_keys</code> at <code>600</code>.</li>
          <li>Allow inbound SSH from the Observer host, then run the connection check.</li>
        </ol>
        <p>The host fingerprint identifies the server. The Observer public key grants Observer access to it.</p>
      </div>
    </details>
  )
}

export default function ServerSetupPanel({
  setup,
  onDismiss,
  onConfirmFingerprint,
  onCheck,
  checking,
  onCopy,
}) {
  const hasFingerprint = Boolean(setup.connectionCheck?.host_key_fingerprint)
  const hostTrusted = Boolean(setup.connectionCheck?.host_key_trusted)
  const connected = setup.connectionCheck?.status === 'success'

  return (
    <section className="server-setup-panel" aria-labelledby="server-setup-title">
      <div className="server-setup-heading">
        <div className="server-setup-icon"><KeyRound size={17} aria-hidden="true" /></div>
        <div>
          <h2 id="server-setup-title">SSH setup for {setup.name}</h2>
          <p>{setup.address}:{setup.port} · {setup.username}</p>
        </div>
        {onDismiss && (
          <button className="server-icon-button" type="button" onClick={onDismiss} aria-label="Close SSH setup" title="Close SSH setup">
            <X size={17} />
          </button>
        )}
      </div>

      <div className={`server-setup-result${connected ? ' server-setup-result-success' : ''}`} role="status" aria-live="polite">
        {connected ? <CircleCheck size={17} /> : hasFingerprint && !hostTrusted ? <ShieldCheck size={17} /> : <CircleAlert size={17} />}
        <div>
          <strong>{connected ? 'SSH connection verified' : hasFingerprint && !hostTrusted ? 'Verify the server identity' : setup.connectionCheck?.status === 'failed' ? 'Connection not ready' : 'Connection not checked'}</strong>
          <span>
            {connected
              ? 'Connected successfully.'
              : hasFingerprint && !hostTrusted
                ? 'Review and confirm the fingerprint before trusting this server.'
                : 'Install the Observer public key on the server, then check the connection again.'}
          </span>
        </div>
      </div>

      {hasFingerprint && (
        <div className="server-fingerprint-block">
          <div className="server-setup-label-row">
            <span className="server-setup-label">SSH host fingerprint</span>
            <HelpButton />
          </div>
          <code className="server-fingerprint">{setup.connectionCheck.host_key_fingerprint}</code>
          <p className="server-fingerprint-note">This fingerprint identifies the server. Compare it with your provider console before confirming.</p>
          {!hostTrusted && (
            <button className="server-secondary-button" type="button" onClick={onConfirmFingerprint} disabled={checking}>
              {checking ? <LoaderCircle className="server-spin" size={15} /> : <ShieldCheck size={15} />}
              Confirm fingerprint and retry
            </button>
          )}
        </div>
      )}

      <div className="server-public-key-block">
        <div className="server-setup-label-row">
          <label className="server-setup-label" htmlFor="observer-public-key">Observer public key</label>
          <HelpButton />
        </div>
        <textarea id="observer-public-key" className="server-public-key" value={setup.publicKey} readOnly rows={2} spellCheck="false" />
        <div className="server-public-key-actions">
          <button className="server-secondary-button" type="button" onClick={onCopy}>
            <Copy size={15} />
            Copy public key
          </button>
          <button className="server-secondary-button" type="button" onClick={onCheck} disabled={checking}>
            {checking ? <LoaderCircle className="server-spin" size={15} /> : <RefreshCw size={15} />}
            Check connection
          </button>
        </div>
        <p className="server-key-footnote">Add this public key to <code>~/.ssh/authorized_keys</code> for the selected SSH user. This is the key that grants Observer access; the host fingerprint above only verifies server identity.</p>
      </div>
    </section>
  )
}
