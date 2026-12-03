import { Check, LoaderCircle, Plus, Send, Trash2 } from 'lucide-react'

function SavedChatActions({ chat, bot, busy, onToggleApproval, onTest, onRemove }) {
  const approvalKey = `approval:${chat.id}`
  const testKey = `test:${chat.id}`
  const removeKey = `chat:${chat.id}`
  const buttonLabel = chat.is_allowed ? 'Disallow' : 'Allow'

  return (
    <div className="telegram-row-actions">
      <button
        className="server-secondary-button telegram-small-button telegram-approval-button"
        type="button"
        aria-label={`${buttonLabel} ${chat.label || chat.chat_id}`}
        aria-pressed={chat.is_allowed}
        disabled={busy[approvalKey]}
        onClick={() => onToggleApproval(bot, chat)}
      >
        {busy[approvalKey]
          ? <LoaderCircle size={13} className="telegram-spinning" />
          : chat.is_allowed ? <Check size={13} /> : <Plus size={13} />}
        Allow
      </button>
      <button
        className="server-secondary-button telegram-small-button"
        type="button"
        disabled={!chat.is_allowed || busy[testKey]}
        onClick={() => onTest(chat)}
      >
        {busy[testKey] ? <LoaderCircle size={13} className="telegram-spinning" /> : <Send size={13} />}
        Test
      </button>
      <button
        className="telegram-icon-button is-danger"
        type="button"
        disabled={busy[removeKey]}
        onClick={() => onRemove(bot, chat)}
        aria-label={`Remove ${chat.label || chat.chat_id}`}
        title="Remove user"
      >
        <Trash2 size={14} />
      </button>
    </div>
  )
}

function CandidateChatActions({ chat, bot, busy, onAdd }) {
  const busyKey = `add:${bot.id}:${chat.chat_id}`

  return (
    <div className="telegram-row-actions">
      <button
        className="server-secondary-button telegram-small-button"
        type="button"
        disabled={busy[busyKey]}
        onClick={() => onAdd(bot, chat)}
      >
        {busy[busyKey] ? <LoaderCircle size={13} className="telegram-spinning" /> : <Plus size={13} />}
        Allow
      </button>
    </div>
  )
}

export default function TelegramChatsTable({
  bot,
  chats,
  candidates = false,
  busy,
  onToggleApproval,
  onTest,
  onRemove,
  onAdd,
}) {
  return (
    <div className="telegram-chat-table-wrap">
      <table className="telegram-chat-table">
        <thead>
          <tr><th>User</th><th>Type</th><th>Chat ID</th><th>Allowed</th><th>Actions</th></tr>
        </thead>
        <tbody>
          {chats.map((chat) => (
            <tr key={candidates ? `discovered:${chat.chat_id}` : chat.id}>
              <td><strong>{candidates ? chat.title || chat.chat_id : chat.label || chat.title || chat.chat_id}</strong></td>
              <td><span className="telegram-type-pill">{chat.chat_type}</span></td>
              <td><code>{chat.chat_id}</code></td>
              <td>
                <span className={`telegram-approval-status ${!candidates && chat.is_allowed ? 'is-allowed' : 'is-not-allowed'}`}>
                  {!candidates && chat.is_allowed ? 'Allowed' : 'Not allowed'}
                </span>
              </td>
              <td>
                {candidates
                  ? <CandidateChatActions chat={chat} bot={bot} busy={busy} onAdd={onAdd} />
                  : <SavedChatActions chat={chat} bot={bot} busy={busy} onToggleApproval={onToggleApproval} onTest={onTest} onRemove={onRemove} />}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
