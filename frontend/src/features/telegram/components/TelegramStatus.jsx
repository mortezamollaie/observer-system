export default function TelegramStatus({ status }) {
  const label = status === 'sent'
    ? 'Sent'
    : status === 'sending'
      ? 'Sending'
      : status === 'queued'
        ? 'Queued'
        : 'Failed'

  return <span className={`telegram-status is-${status}`}><i aria-hidden="true" />{label}</span>
}
