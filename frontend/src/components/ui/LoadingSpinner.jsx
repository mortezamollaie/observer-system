export function LoadingSpinner({ size = 18, className = '' }) {
  return (
    <span
      className={`loading-spinner${className ? ` ${className}` : ''}`}
      data-size={size}
      aria-hidden="true"
    />
  )
}

export function LoadingState({ children, className = '', spinnerSize = 18 }) {
  return (
    <div className={`loading-state${className ? ` ${className}` : ''}`} role="status" aria-live="polite" aria-busy="true">
      <LoadingSpinner size={spinnerSize} />
      <span className="server-visually-hidden">{children || 'Loading'}</span>
    </div>
  )
}
