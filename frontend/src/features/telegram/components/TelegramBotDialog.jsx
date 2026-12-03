import { LoaderCircle, Plus, X } from 'lucide-react'

export default function TelegramBotDialog({
  open,
  saving,
  name,
  token,
  onNameChange,
  onTokenChange,
  onClose,
  onSubmit,
}) {
  if (!open) return null

  return (
    <div
      className="telegram-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="telegram-modal" role="dialog" aria-modal="true" aria-labelledby="telegram-bot-modal-title">
        <header>
          <h2 id="telegram-bot-modal-title">Connect Telegram bot</h2>
          <button className="telegram-icon-button" type="button" disabled={saving} onClick={onClose} aria-label="Close">
            <X size={17} />
          </button>
        </header>
        <form onSubmit={onSubmit}>
          <label>
            <span>Bot name</span>
            <input required maxLength={120} value={name} onChange={(event) => onNameChange(event.target.value)} autoFocus />
          </label>
          <label>
            <span>Bot token</span>
            <input required type="password" autoComplete="new-password" maxLength={512} value={token} onChange={(event) => onTokenChange(event.target.value)} />
          </label>
          <div className="telegram-modal-actions">
            <button className="server-secondary-button" type="button" disabled={saving} onClick={onClose}>Cancel</button>
            <button className="server-primary-button" type="submit" disabled={saving}>
              {saving ? <LoaderCircle size={14} className="telegram-spinning" /> : <Plus size={14} />}
              Connect bot
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}
