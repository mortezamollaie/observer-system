import { Check, LoaderCircle, X } from 'lucide-react'

export default function ServerEditDialog({ server, busy, onClose, onChange, onSubmit }) {
  if (!server) return null

  return (
    <div className="server-edit-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
      <section className="server-edit-dialog" role="dialog" aria-modal="true" aria-labelledby="server-edit-title">
        <header className="server-edit-heading">
          <div><p className="eyebrow">SERVER DETAILS</p><h2 id="server-edit-title">Edit server</h2></div>
          <button className="server-icon-button" type="button" onClick={onClose} disabled={busy} aria-label="Close editor"><X size={17} /></button>
        </header>
        <form className="server-edit-form" onSubmit={onSubmit}>
          <label htmlFor="edit-server-name">Name<input id="edit-server-name" maxLength="160" value={server.name} onChange={(event) => onChange((current) => ({ ...current, name: event.target.value }))} required /></label>
          <label htmlFor="edit-server-address">IP address<input id="edit-server-address" maxLength="45" value={server.address} onChange={(event) => onChange((current) => ({ ...current, address: event.target.value }))} required /><small>Changing the address clears the saved host fingerprint. You’ll be asked to verify the new fingerprint.</small></label>
          <label htmlFor="edit-server-environment">Environment<input id="edit-server-environment" maxLength="80" value={server.environment} onChange={(event) => onChange((current) => ({ ...current, environment: event.target.value }))} /></label>
          <label htmlFor="edit-server-owner">Owner or team<input id="edit-server-owner" maxLength="120" value={server.owner} onChange={(event) => onChange((current) => ({ ...current, owner: event.target.value }))} /></label>
          <label htmlFor="edit-server-tags">Tags<input id="edit-server-tags" maxLength="800" value={server.tags} onChange={(event) => onChange((current) => ({ ...current, tags: event.target.value }))} /><small>Separate tags with commas.</small></label>
          <label htmlFor="edit-server-description">Description<textarea id="edit-server-description" maxLength="2000" value={server.description} onChange={(event) => onChange((current) => ({ ...current, description: event.target.value }))} /></label>
          <footer className="server-edit-actions">
            <button className="server-secondary-button" type="button" onClick={onClose} disabled={busy}>Cancel</button>
            <button className="server-primary-button" type="submit" disabled={busy || !server.name.trim() || !server.address.trim()}>{busy ? <LoaderCircle className="server-spin" size={15} /> : <Check size={15} />}{busy ? 'Saving…' : 'Save changes'}</button>
          </footer>
        </form>
      </section>
    </div>
  )
}
