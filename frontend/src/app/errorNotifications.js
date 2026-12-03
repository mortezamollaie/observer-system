import toast from 'react-hot-toast'

const NETWORK_FAILURE = /failed to fetch|networkerror|network request failed|load failed/i

export function appErrorMessage(error, fallback = 'Observer could not complete the request. Try again.') {
  if (error?.name === 'AbortError') return ''
  const message = typeof error === 'string' ? error : error?.message
  if (message && NETWORK_FAILURE.test(message)) {
    return 'Observer could not reach the service. Check your connection and try again.'
  }
  return message || fallback
}

export function toastAppError(error, fallback, options) {
  const message = appErrorMessage(error, fallback)
  if (message) toast.error(message, options)
}

export function reportUnexpectedError() {
  toast.error('Something went wrong. Please try again.', { id: 'observer-unexpected-error' })
}
