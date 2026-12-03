function ObserverMark({ className = '' }) {
  return (
    <svg className={className} viewBox="0 0 32 32" fill="none" aria-hidden="true">
      <path d="M16 3.5a12.5 12.5 0 0 0 0 25V3.5Z" fill="currentColor" />
      <path d="M16 5.5a10.5 10.5 0 0 1 0 21" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="16" cy="16" r="2" fill="currentColor" />
    </svg>
  )
}

export default function Brand({ compact = false }) {
  return (
    <div className={`brand-lockup${compact ? ' brand-lockup-compact' : ''}`}>
      <ObserverMark className="brand-mark" />
      <span>Observer</span>
    </div>
  )
}

