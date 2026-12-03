import { CircleCheck, LoaderCircle, Plus, RefreshCw, Send, Trash2, Users } from 'lucide-react'
import TelegramRetryState from './TelegramRetryState.jsx'

function EmptyBots({ loadFailed, onRetry, onAddBot }) {
  if (loadFailed) {
    return <div className="command-empty-state"><TelegramRetryState onRetry={onRetry} /></div>
  }

  return (
    <div className="command-empty-state">
      <h2>No Telegram bots connected</h2>
      <button className="server-primary-button" type="button" onClick={onAddBot}>
        <Plus size={15} /> Add bot
      </button>
    </div>
  )
}

function BotCard({ bot, busy, onOpenAllowedUsers, onDiscoverChats, onVerify, onDelete }) {
  return (
    <article className="telegram-bot-card">
      <header className="telegram-bot-card-heading">
        <div className="telegram-bot-identity">
          <span className="telegram-bot-icon"><Send size={17} aria-hidden="true" /></span>
          <div>
            <h2>{bot.name}</h2>
            <span>{bot.username ? `@${bot.username}` : bot.first_name}</span>
          </div>
        </div>
        <div className="telegram-bot-actions">
          <span className="telegram-connected"><CircleCheck size={14} aria-hidden="true" /> Connected</span>
          <button className="server-secondary-button telegram-small-button" type="button" onClick={() => onOpenAllowedUsers(bot.id)}>
            <Users size={13} /> Allowed Users
          </button>
          <button
            className="server-secondary-button telegram-small-button"
            type="button"
            disabled={busy[`discover:${bot.id}`]}
            onClick={() => onDiscoverChats(bot)}
          >
            {busy[`discover:${bot.id}`]
              ? <LoaderCircle size={13} className="telegram-spinning" />
              : <RefreshCw size={13} />}
            Sync chats
          </button>
          <button
            className="server-secondary-button telegram-small-button"
            type="button"
            disabled={busy[`bot:${bot.id}`]}
            onClick={() => onVerify(bot)}
          >
            <RefreshCw size={13} /> Verify
          </button>
          <button
            className="telegram-icon-button is-danger"
            type="button"
            disabled={busy[`bot:${bot.id}`]}
            onClick={() => onDelete(bot)}
            aria-label={`Delete ${bot.name}`}
            title="Delete bot"
          >
            <Trash2 size={14} />
          </button>
        </div>
      </header>
    </article>
  )
}

export default function TelegramBotsPanel({
  bots,
  busy,
  loadFailed,
  onRetry,
  onAddBot,
  onOpenAllowedUsers,
  onDiscoverChats,
  onVerify,
  onDelete,
}) {
  return (
    <section className="telegram-bot-list" aria-label="Telegram bots">
      {bots.length === 0
        ? <EmptyBots loadFailed={loadFailed} onRetry={onRetry} onAddBot={onAddBot} />
        : bots.map((bot) => (
          <BotCard
            key={bot.id}
            bot={bot}
            busy={busy}
            onOpenAllowedUsers={onOpenAllowedUsers}
            onDiscoverChats={onDiscoverChats}
            onVerify={onVerify}
            onDelete={onDelete}
          />
        ))}
    </section>
  )
}
