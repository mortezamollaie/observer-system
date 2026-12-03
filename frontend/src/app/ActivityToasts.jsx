import { useEffect } from 'react'
import toast from 'react-hot-toast'

export default function ActivityToasts({ user, onSessionExpired }) {
  useEffect(() => {
    if (!user) return undefined

    let active = true
    let timer = null
    let requestController = null
    let cursor = null
    let sessionStartedAt = null
    const seenEvents = new Map()

    async function poll() {
      requestController = new AbortController()
      const timeout = window.setTimeout(() => requestController?.abort(), 12000)
      try {
        const cursorTime = cursor ? Date.parse(cursor) : null
        const after = cursorTime === null || Number.isNaN(cursorTime)
          ? ''
          : `?after=${encodeURIComponent(new Date(Math.max(sessionStartedAt || 0, cursorTime - 5000)).toISOString())}`
        const response = await fetch(`/api/v1/activity/events${after}`, {
          credentials: 'include',
          cache: 'no-store',
          signal: requestController.signal,
        })
        if (response.status === 401) {
          active = false
          onSessionExpired()
          return
        }
        if (!response.ok) throw new Error('Activity events are temporarily unavailable.')
        const payload = await response.json()
        if (!active) return

        if (sessionStartedAt !== null && Array.isArray(payload.events)) {
          const orderedEvents = [...payload.events].sort(
            (left, right) => Date.parse(left.occurred_at) - Date.parse(right.occurred_at),
          )
          for (const event of orderedEvents) {
            const occurredAt = Date.parse(event.occurred_at)
            if (!event.id || !event.message || !Number.isFinite(occurredAt) || occurredAt <= sessionStartedAt) continue
            if (seenEvents.has(event.id)) continue
            seenEvents.set(event.id, Date.now())
            const options = { id: event.id, duration: 3000, position: 'bottom-left' }
            if (event.state === 'failed') toast.error(event.message, options)
            else toast.success(event.message, options)
          }
        }

        if (payload.cursor) {
          cursor = payload.cursor
          if (sessionStartedAt === null) sessionStartedAt = Date.parse(payload.cursor) || Date.now()
        }
        const expiredBefore = Date.now() - 60000
        for (const [eventId, seenAt] of seenEvents) {
          if (seenAt < expiredBefore) seenEvents.delete(eventId)
        }
      } catch (error) {
        if (error.name === 'AbortError' && !active) return
      } finally {
        window.clearTimeout(timeout)
        if (active) timer = window.setTimeout(poll, 3000)
      }
    }

    void poll()
    return () => {
      active = false
      window.clearTimeout(timer)
      requestController?.abort()
    }
  }, [user?.id, onSessionExpired])

  return null
}
