import { X } from 'lucide-react'
import TelegramChatsTable from './TelegramChatsTable.jsx'

export default function TelegramAllowedUsersDialog({
  bot,
  candidates,
  busy,
  onClose,
  onToggleApproval,
  onTest,
  onRemove,
  onAdd,
}) {
  if (!bot) return null

  return (
    <div
      className="telegram-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="telegram-modal telegram-allowed-users-modal" role="dialog" aria-modal="true" aria-labelledby="telegram-allowed-users-title">
        <header>
          <div><h2 id="telegram-allowed-users-title">Allowed Users</h2></div>
          <button className="telegram-icon-button" type="button" onClick={onClose} aria-label="Close">
            <X size={17} />
          </button>
        </header>
        <div className="telegram-allowed-users-content">
          <section className="telegram-allowed-users-section">
            {bot.chats.length === 0
              ? <div className="telegram-inline-empty">No users found</div>
              : (
                <TelegramChatsTable
                  bot={bot}
                  chats={bot.chats}
                  busy={busy}
                  onToggleApproval={onToggleApproval}
                  onTest={onTest}
                  onRemove={onRemove}
                />
              )}
          </section>
          {candidates.length > 0 && (
            <section className="telegram-allowed-users-section">
              <TelegramChatsTable bot={bot} chats={candidates} candidates busy={busy} onAdd={onAdd} />
            </section>
          )}
        </div>
      </section>
    </div>
  )
}
