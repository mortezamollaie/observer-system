import { Info } from 'lucide-react'
import TelegramStatus from './TelegramStatus.jsx'
import TelegramRetryState from './TelegramRetryState.jsx'
import { DELIVERY_PAGE_SIZE, formatDate } from '../telegramUtils.js'

function DeliveryRow({ delivery, onShowInfo }) {
  return (
    <tr className="telegram-history-row">
      <td><TelegramStatus status={delivery.status} /></td>
      <td><strong>{delivery.source_name || delivery.source_type}</strong><small>{delivery.source_type}</small></td>
      <td><strong>{delivery.chat_name || delivery.chat_id || '—'}</strong><small>{delivery.chat_id}</small></td>
      <td>{delivery.bot_name || '—'}</td>
      <td>{formatDate(delivery.created_at)}</td>
      <td>
        <button
          className="server-secondary-button telegram-small-button telegram-info-button"
          type="button"
          onClick={() => onShowInfo(delivery.id)}
        >
          <Info size={13} /> Info
        </button>
      </td>
    </tr>
  )
}

function DeliveryPagination({
  deliveryPage,
  pageCount,
  pageItems,
  firstItem,
  total,
  onPreviousPage,
  onNextPage,
  onSelectPage,
}) {
  return (
    <nav className="command-pagination telegram-pagination" aria-label="Telegram message pages">
      <span className="command-pagination-summary">
        Showing {firstItem + 1}–{Math.min(firstItem + DELIVERY_PAGE_SIZE, total)} of {total} messages
      </span>
      <div className="command-pagination-controls">
        <button
          className="command-pagination-arrow"
          type="button"
          onClick={onPreviousPage}
          disabled={deliveryPage <= 1}
          aria-label="Previous page"
        >
          ‹
        </button>
        {pageItems.map((item) => typeof item === 'number'
          ? (
            <button
              className={`command-pagination-page ${item === deliveryPage ? 'active' : ''}`}
              type="button"
              key={item}
              onClick={() => onSelectPage(item)}
              aria-label={`Page ${item}`}
              aria-current={item === deliveryPage ? 'page' : undefined}
            >
              {item}
            </button>
          )
          : <span className="command-pagination-gap" key={item} aria-hidden="true">…</span>)}
        <button
          className="command-pagination-arrow"
          type="button"
          onClick={onNextPage}
          disabled={deliveryPage >= pageCount}
          aria-label="Next page"
        >
          ›
        </button>
      </div>
    </nav>
  )
}

export default function TelegramHistoryPanel({
  deliveries,
  loadFailed,
  pageCount,
  pageItems,
  deliveryPage,
  firstItem,
  total,
  onRetry,
  onPreviousPage,
  onNextPage,
  onSelectPage,
  onShowInfo,
}) {
  if (deliveries.length === 0) {
    return (
      <section className="telegram-history-section" aria-label="Telegram message history">
        <div className="command-empty-state">
          {loadFailed
            ? <TelegramRetryState onRetry={onRetry} />
            : <h2>No Telegram messages yet</h2>}
        </div>
      </section>
    )
  }

  return (
    <section className="telegram-history-section" aria-label="Telegram message history">
      <div className="telegram-history-table-wrap">
        <table className="telegram-history-table">
          <thead>
            <tr><th>Status</th><th>Event</th><th>Chat</th><th>Bot</th><th>Time</th><th>Actions</th></tr>
          </thead>
          <tbody>
            {deliveries.map((delivery) => (
              <DeliveryRow key={delivery.id} delivery={delivery} onShowInfo={onShowInfo} />
            ))}
          </tbody>
        </table>
      </div>
      <DeliveryPagination
        deliveryPage={deliveryPage}
        pageCount={pageCount}
        pageItems={pageItems}
        firstItem={firstItem}
        total={total}
        onPreviousPage={onPreviousPage}
        onNextPage={onNextPage}
        onSelectPage={onSelectPage}
      />
    </section>
  )
}
