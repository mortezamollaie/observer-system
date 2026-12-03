import { X } from 'lucide-react'

export default function ConfirmDialog({ title, description, confirmLabel, cancelLabel = 'Cancel', destructive, busy = false, onCancel, onConfirm }) {
  return <div className="modal-backdrop" role="presentation"><section className="confirm-modal" role="dialog" aria-modal="true" aria-labelledby="confirm-title" aria-busy={busy}><button className="icon-button modal-close" type="button" onClick={onCancel} aria-label="Close confirmation dialog" disabled={busy}><X size={17} /></button><p className="eyebrow">CONFIRM CHANGE</p><h2 id="confirm-title">{title}</h2><p>{description}</p><div><button className="secondary-button" type="button" onClick={onCancel} disabled={busy}>{cancelLabel}</button><button className={`primary-button ${destructive ? 'danger-button' : ''}`} type="button" onClick={onConfirm} disabled={busy}>{confirmLabel}</button></div></section></div>
}
