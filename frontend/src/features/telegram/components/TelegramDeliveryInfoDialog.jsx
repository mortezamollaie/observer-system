import { X } from 'lucide-react'
import { formatDate } from '../telegramUtils.js'

function DeliveryMetadata({ delivery }) {
  const attemptLabel = `${delivery.attempt_count} attempt${delivery.attempt_count === 1 ? '' : 's'}`
  const proxyLabel = delivery.proxy_node_name
    ? `${delivery.proxy_node_name} · ${delivery.proxy_latency_ms ?? '—'} ms`
    : 'No VPN proxy'

  return (
    <div className="telegram-detail-meta">
      <span>Status: {delivery.status}</span>
      <span>Chat: {delivery.chat_name || delivery.chat_id || '—'} · {delivery.chat_id || '—'}</span>
      <span>Bot: {delivery.bot_name || '—'}</span>
      <span>HTTP {delivery.http_status ?? '—'}</span>
      <span>{attemptLabel}</span>
      <span>{proxyLabel}</span>
      <span>Telegram message {delivery.telegram_message_id ?? '—'}</span>
    </div>
  )
}

export default function TelegramDeliveryInfoDialog({ delivery, onClose }) {
  if (!delivery) return null

  return (
    <div
      className="telegram-modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <section className="telegram-modal telegram-info-modal" role="dialog" aria-modal="true" aria-labelledby="telegram-info-modal-title">
        <header>
          <div>
            <h2 id="telegram-info-modal-title">Message information</h2>
            <small>{delivery.source_name || delivery.source_type} · {formatDate(delivery.created_at)}</small>
          </div>
          <button className="telegram-icon-button" type="button" onClick={onClose} aria-label="Close">
            <X size={17} />
          </button>
        </header>
        <div className="telegram-delivery-detail">
          <div>
            <span>Message</span>
            <pre>{delivery.message_text || '—'}</pre>
          </div>
          <DeliveryMetadata delivery={delivery} />
          {delivery.error_message && (
            <div className="telegram-delivery-error">
              <span>Error</span>
              <p>{delivery.error_message}</p>
            </div>
          )}
          {(delivery.attempt_history || []).length > 1 && (
            <div>
              <span>Attempt history</span>
              <pre>{JSON.stringify(delivery.attempt_history, null, 2)}</pre>
            </div>
          )}
          <div>
            <span>Telegram response</span>
            <pre>{delivery.telegram_response ? JSON.stringify(delivery.telegram_response, null, 2) : 'No response'}</pre>
          </div>
        </div>
      </section>
    </div>
  )
}
