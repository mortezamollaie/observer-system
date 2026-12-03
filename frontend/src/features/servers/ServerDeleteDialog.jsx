import { LoaderCircle, Trash2, X } from 'lucide-react'

export default function ServerDeleteDialog({ server, busy, cancelButtonRef, onClose, onConfirm }) {
  if (!server) return null

  return (
    <div className="server-delete-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget && !busy) onClose() }}>
      <section className="server-delete-dialog" role="dialog" aria-modal="true" aria-labelledby="server-delete-title" aria-describedby="server-delete-description" aria-busy={busy}>
        <button className="server-icon-button server-delete-close" type="button" onClick={onClose} disabled={busy} aria-label="Close confirmation dialog"><X size={17} /></button>
        <h2 id="server-delete-title">Delete server?</h2>
        <p id="server-delete-description">This permanently deletes <strong>{server.name}</strong>, its saved SSH key, monitoring history, and server-linked settings. This action cannot be undone.</p>
        <div className="server-delete-actions">
          <button ref={cancelButtonRef} className="server-secondary-button" type="button" onClick={onClose} disabled={busy}>Cancel</button>
          <button className="server-primary-button server-danger-button" type="button" onClick={onConfirm} disabled={busy}>
            {busy ? <LoaderCircle className="server-spin" size={15} /> : <Trash2 size={15} />}
            {busy ? 'Deleting…' : 'Delete server'}
          </button>
        </div>
      </section>
    </div>
  )
}
