import { useCallback, useEffect, useRef, useState } from 'react'
import toast from 'react-hot-toast'
import { toastAppError } from '../../app/errorNotifications.js'

function errorMessage(payload, fallback) {
  if (typeof payload.detail === 'string') return payload.detail
  if (Array.isArray(payload.detail)) return payload.detail.map((item) => item.msg).filter(Boolean).join(' ')
  return fallback
}

export function useStoredInstallerServerId(installerType) {
  const storageKey = `observer.installer.server.${installerType}`
  const [serverId, setServerIdState] = useState(() => window.localStorage.getItem(storageKey) || '')
  const setServerId = useCallback((nextServerId) => {
    setServerIdState(nextServerId)
    if (nextServerId) window.localStorage.setItem(storageKey, nextServerId)
    else window.localStorage.removeItem(storageKey)
  }, [storageKey])
  return [serverId, setServerId]
}

export default function useInstallerTask({ installerType, serverId, onSessionExpired }) {
  const [task, setTask] = useState(null)
  const [isLoadingTask, setIsLoadingTask] = useState(false)
  const [taskLoadError, setTaskLoadError] = useState('')
  const previousStatus = useRef(null)

  const request = useCallback(async (path, options = {}) => {
    const response = await fetch(path, {
      ...options,
      credentials: 'include',
      cache: 'no-store',
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
    })
    const payload = await response.json().catch(() => ({}))
    if (response.status === 401) {
      onSessionExpired?.()
      throw new Error('Your session has ended. Sign in again to continue.')
    }
    if (!response.ok) throw new Error(errorMessage(payload, 'Observer could not complete the request. Try again.'))
    return payload
  }, [onSessionExpired])

  const taskPath = `/api/v1/servers/${serverId}/installer-tasks/${installerType}`

  useEffect(() => {
    if (!serverId) {
      setTask(null)
      setTaskLoadError('')
      setIsLoadingTask(false)
      return undefined
    }
    let active = true
    setTask(null)
    setTaskLoadError('')
    setIsLoadingTask(true)
    request(taskPath)
      .then((items) => {
        if (active) setTask(items.find((item) => item.status === 'queued' || item.status === 'running') || items[0] || null)
      })
      .catch((error) => {
        if (active) {
          setTaskLoadError('failed')
          toastAppError(error, 'Could not load the previous installer task.')
        }
      })
      .finally(() => { if (active) setIsLoadingTask(false) })
    return () => { active = false }
  }, [request, taskPath, serverId])

  useEffect(() => {
    if (!serverId || !task?.id || !['queued', 'running'].includes(task.status)) return undefined
    let active = true
    let timer
    const refresh = async () => {
      try {
        const latest = await request(`${taskPath}/${task.id}`)
        if (active) setTask(latest)
      } catch {
        // Keep polling through transient connection errors; the task is stored by the server.
      }
      if (active) timer = window.setTimeout(refresh, 1500)
    }
    timer = window.setTimeout(refresh, 1000)
    return () => {
      active = false
      window.clearTimeout(timer)
    }
  }, [request, serverId, task?.id, task?.status, taskPath])

  useEffect(() => {
    if (!task) return
    const previous = previousStatus.current
    if (previous?.id === task.id) {
      if (['queued', 'running'].includes(previous.status) && task.status === 'success') {
        toast.success('Installer task completed.')
      } else if (['queued', 'running'].includes(previous.status) && task.status === 'already_installed') {
        toast.success('This installer was already configured; all steps are complete.')
      } else if (['queued', 'running'].includes(previous.status) && task.status === 'failed') {
        toastAppError(task.error_message, 'Installer task failed.')
      }
    }
    previousStatus.current = { id: task.id, status: task.status }
  }, [task])

  const startTask = useCallback(async (body) => {
    const result = await request(taskPath, {
      method: 'POST',
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
    setTask(result)
    setTaskLoadError('')
    return result
  }, [request, taskPath])

  return { task, setTask, startTask, isLoadingTask, taskLoadError }
}
