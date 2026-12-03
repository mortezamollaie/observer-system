import { useEffect, useMemo, useState } from 'react'
import toast from 'react-hot-toast'
import { DELIVERY_PAGE_SIZE, errorMessage, getPageItems } from '../telegramUtils.js'
import {
  createBotOptions,
  createCategoryRouteTargets,
  createDeploymentRouteTargets,
  createRouteMap,
  createRouteSelections,
} from '../telegramRouting.js'

export default function useTelegramPage(onSessionExpired) {
  const [tab, setTab] = useState('bots')
  const [bots, setBots] = useState([])
  const [routing, setRouting] = useState({ command_categories: [], deployments: [], bots: [], chats: [], routes: [] })
  const [deliveries, setDeliveries] = useState([])
  const [deliveryPageInfo, setDeliveryPageInfo] = useState({ total: 0, page: 1, total_pages: 1 })
  const [deliveryPage, setDeliveryPage] = useState(1)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [reloadToken, setReloadToken] = useState(0)
  const [botModalOpen, setBotModalOpen] = useState(false)
  const [botName, setBotName] = useState('')
  const [botToken, setBotToken] = useState('')
  const [savingBot, setSavingBot] = useState(false)
  const [busy, setBusy] = useState({})
  const [discoveredChats, setDiscoveredChats] = useState({})
  const [routeSelections, setRouteSelections] = useState({})
  const [infoDeliveryId, setInfoDeliveryId] = useState(null)
  const [allowedUsersBotId, setAllowedUsersBotId] = useState(null)

  async function request(path, options = {}) {
    const response = await fetch(path, {
      credentials: 'include',
      cache: 'no-store',
      ...options,
      headers: { ...(options.body ? { 'Content-Type': 'application/json' } : {}), ...options.headers },
    })
    const payload = await response.json().catch(() => ({}))
    if (response.status === 401) {
      onSessionExpired()
      throw new Error('Your session expired. Sign in again to continue.')
    }
    if (!response.ok) throw new Error(errorMessage(payload))
    return payload
  }

  async function loadBots(signal) {
    const result = await request('/api/v1/telegram/bots', { signal })
    setBots(Array.isArray(result) ? result : [])
  }

  async function loadRouting(signal) {
    const result = await request('/api/v1/telegram/routing', { signal })
    setRouting(result)
    setRouteSelections(createRouteSelections(result))
  }

  async function loadDeliveries(signal) {
    const params = new URLSearchParams({ page: String(deliveryPage), page_size: String(DELIVERY_PAGE_SIZE) })
    const result = await request(`/api/v1/telegram/deliveries?${params}`, { signal })
    setDeliveries(result.items || [])
    setDeliveryPageInfo(result)
    if (result.page !== deliveryPage) setDeliveryPage(result.page)
  }

  useEffect(() => {
    const controller = new AbortController()
    setLoading(true)
    setLoadFailed(false)
    const load = tab === 'bots'
      ? () => loadBots(controller.signal)
      : tab === 'routing'
        ? () => loadRouting(controller.signal)
        : () => loadDeliveries(controller.signal)
    let timer
    const poll = async () => {
      try {
        await load()
        if (!controller.signal.aborted) setLoadFailed(false)
        if (tab === 'history' && !controller.signal.aborted) timer = window.setTimeout(poll, 3000)
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setLoadFailed(true)
          toast.error(loadError.message, { id: 'telegram-page-load-error' })
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false)
      }
    }
    void poll()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [tab, deliveryPage, onSessionExpired, reloadToken])

  async function createBot(event) {
    event.preventDefault()
    setSavingBot(true)
    try {
      await request('/api/v1/telegram/bots', {
        method: 'POST',
        body: JSON.stringify({ name: botName.trim(), token: botToken.trim() }),
      })
      setBotName('')
      setBotToken('')
      setBotModalOpen(false)
      await loadBots()
      toast.success('Telegram bot connected.')
    } catch (requestError) {
      if (requestError.message.includes('session expired')) return
      toast.error(requestError.message)
    } finally {
      setSavingBot(false)
    }
  }

  async function verifyBot(bot) {
    setBusy((current) => ({ ...current, [`bot:${bot.id}`]: true }))
    try {
      const result = await request(`/api/v1/telegram/bots/${bot.id}/verify`, { method: 'POST' })
      setBots((current) => current.map((item) => item.id === bot.id ? result.bot : item))
      toast.success(`@${result.bot.username || result.bot.name} connected.`)
    } catch (requestError) {
      toast.error(requestError.message)
    } finally {
      setBusy((current) => ({ ...current, [`bot:${bot.id}`]: false }))
    }
  }

  async function discoverChats(bot) {
    setBusy((current) => ({ ...current, [`discover:${bot.id}`]: true }))
    try {
      const result = await request(`/api/v1/telegram/bots/${bot.id}/discover-chats`, { method: 'POST' })
      await loadBots()
      setDiscoveredChats((current) => ({ ...current, [bot.id]: result.chats || [] }))
      if (!result.chats_found) {
        toast('No recent chat updates found. Start the bot in a private chat or send a message in a group, then sync again.')
      } else {
        const addableCount = (result.chats || []).filter((chat) => !chat.already_added).length
        toast.success(`Found ${result.chats_found} chats; ${addableCount} available to add.`)
      }
    } catch (requestError) {
      toast.error(requestError.message)
    } finally {
      setBusy((current) => ({ ...current, [`discover:${bot.id}`]: false }))
    }
  }

  async function deleteBot(bot) {
    if (!window.confirm(`Delete “${bot.name}” and its chat routes?`)) return
    setBusy((current) => ({ ...current, [`bot:${bot.id}`]: true }))
    try {
      await request(`/api/v1/telegram/bots/${bot.id}`, { method: 'DELETE' })
      setBots((current) => current.filter((item) => item.id !== bot.id))
      toast.success('Telegram bot deleted.')
    } catch (requestError) {
      toast.error(requestError.message)
    } finally {
      setBusy((current) => ({ ...current, [`bot:${bot.id}`]: false }))
    }
  }

  async function addDiscoveredChat(bot, candidate) {
    const busyKey = `add:${bot.id}:${candidate.chat_id}`
    setBusy((current) => ({ ...current, [busyKey]: true }))
    try {
      const chat = await request(`/api/v1/telegram/bots/${bot.id}/chats`, {
        method: 'POST',
        body: JSON.stringify({ chat_id: candidate.chat_id, label: candidate.title || '' }),
      })
      setBots((current) => current.map((item) => item.id === bot.id ? { ...item, chats: [...item.chats, chat] } : item))
      toast.success('Telegram chat added.')
      setDiscoveredChats((current) => ({
        ...current,
        [bot.id]: (current[bot.id] || []).filter((item) => item.chat_id !== candidate.chat_id),
      }))
    } catch (requestError) {
      toast.error(requestError.message)
    } finally {
      setBusy((current) => ({ ...current, [busyKey]: false }))
    }
  }

  async function deleteChat(bot, chat) {
    if (!window.confirm(`Remove “${chat.label || chat.title || chat.chat_id}”?`)) return
    setBusy((current) => ({ ...current, [`chat:${chat.id}`]: true }))
    try {
      await request(`/api/v1/telegram/chats/${chat.id}`, { method: 'DELETE' })
      setBots((current) => current.map((item) => item.id === bot.id ? { ...item, chats: item.chats.filter((candidate) => candidate.id !== chat.id) } : item))
      toast.success('Telegram chat removed.')
    } catch (requestError) {
      toast.error(requestError.message)
    } finally {
      setBusy((current) => ({ ...current, [`chat:${chat.id}`]: false }))
    }
  }

  async function toggleChatApproval(bot, chat) {
    const busyKey = `approval:${chat.id}`
    const nextAllowed = !chat.is_allowed
    setBusy((current) => ({ ...current, [busyKey]: true }))
    try {
      const updatedChat = await request(`/api/v1/telegram/chats/${chat.id}/approval`, {
        method: 'PATCH',
        body: JSON.stringify({ is_allowed: nextAllowed }),
      })
      setBots((current) => current.map((item) => item.id === bot.id
        ? { ...item, chats: item.chats.map((candidate) => candidate.id === chat.id ? updatedChat : candidate) }
        : item))
      toast.success(nextAllowed ? 'Telegram user allowed.' : 'Telegram user disallowed.')
    } catch (requestError) {
      toast.error(requestError.message)
    } finally {
      setBusy((current) => ({ ...current, [busyKey]: false }))
    }
  }

  async function testChat(chat) {
    setBusy((current) => ({ ...current, [`test:${chat.id}`]: true }))
    try {
      const delivery = await request(`/api/v1/telegram/chats/${chat.id}/test`, { method: 'POST' })
      if (delivery.status === 'sent') toast.success('Test message sent.')
      else toast.error(delivery.error_message || 'Telegram could not send the test message.')
      if (tab === 'history') await loadDeliveries()
    } catch (requestError) {
      toast.error(requestError.message)
    } finally {
      setBusy((current) => ({ ...current, [`test:${chat.id}`]: false }))
    }
  }

  async function saveRouteTargets(targets, sectionKey) {
    const busyKey = `route-section:${sectionKey}`
    setBusy((current) => ({ ...current, [busyKey]: true }))
    try {
      const results = await Promise.allSettled(targets.map(({ targetType, targetId, botIds }) => request(
        `/api/v1/telegram/routing/${targetType}/${targetId}`,
        {
          method: 'PUT',
          body: JSON.stringify({ bot_ids: botIds.map(Number) }),
        },
      )))
      await loadRouting()
      const failedResult = results.find((result) => result.status === 'rejected')
      if (failedResult) throw failedResult.reason
      toast.success('Notification routes saved.')
    } catch (requestError) {
      toast.error(requestError.message)
    } finally {
      setBusy((current) => ({ ...current, [busyKey]: false }))
    }
  }

  const routeByTarget = useMemo(() => createRouteMap(routing.routes || []), [routing.routes])
  const botOptions = useMemo(() => createBotOptions(routing.bots || []), [routing.bots])
  const availableBotCount = botOptions.filter((bot) => !bot.disabled).length
  async function saveCategoryRoutes() {
    const targets = createCategoryRouteTargets(
      routing.command_categories,
      routeSelections,
      routeByTarget,
    )
    await saveRouteTargets(targets, 'categories')
  }
  async function saveDeploymentRoutes() {
    const targets = createDeploymentRouteTargets(
      routing.deployments,
      routeSelections,
      routeByTarget,
    )
    await saveRouteTargets(targets, 'deployments')
  }
  const pageCount = deliveryPageInfo.total_pages || 1
  const pageItems = getPageItems(deliveryPage, pageCount)
  const firstItem = deliveryPageInfo.total ? (deliveryPageInfo.page - 1) * DELIVERY_PAGE_SIZE : 0
  const infoDelivery = deliveries.find((delivery) => delivery.id === infoDeliveryId) || null
  const allowedUsersBot = bots.find((bot) => bot.id === allowedUsersBotId) || null
  const allowedUserCandidates = allowedUsersBot
    ? (discoveredChats[allowedUsersBot.id] || []).filter((chat) => !chat.already_added && !allowedUsersBot.chats.some((savedChat) => savedChat.chat_id === chat.chat_id))
    : []

  useEffect(() => {
    if (!infoDelivery) return undefined
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setInfoDeliveryId(null)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [infoDelivery])

  useEffect(() => {
    if (!allowedUsersBot) return undefined
    const closeOnEscape = (event) => {
      if (event.key === 'Escape') setAllowedUsersBotId(null)
    }
    window.addEventListener('keydown', closeOnEscape)
    return () => window.removeEventListener('keydown', closeOnEscape)
  }, [allowedUsersBot])

  function closeBotModal() {
    if (savingBot) return
    setBotModalOpen(false)
    setBotName('')
    setBotToken('')
  }


  return {
    tab,
    setTab,
    bots,
    routing,
    deliveries,
    deliveryPageInfo,
    deliveryPage,
    setDeliveryPage,
    loading,
    loadFailed,
    retry: () => setReloadToken((current) => current + 1),
    botModalOpen,
    setBotModalOpen,
    botName,
    setBotName,
    botToken,
    setBotToken,
    savingBot,
    busy,
    routeSelections,
    setRouteSelection: (key, value) => setRouteSelections((current) => ({ ...current, [key]: value })),
    routeByTarget,
    botOptions,
    availableBotCount,
    pageCount,
    pageItems,
    firstItem,
    infoDelivery,
    allowedUsersBot,
    allowedUserCandidates,
    createBot,
    verifyBot,
    discoverChats,
    deleteBot,
    addDiscoveredChat,
    deleteChat,
    toggleChatApproval,
    testChat,
    saveCategoryRoutes,
    saveDeploymentRoutes,
    closeBotModal,
    setInfoDeliveryId,
    setAllowedUsersBotId,
    previousDeliveryPage: () => setDeliveryPage((current) => Math.max(1, current - 1)),
    nextDeliveryPage: () => setDeliveryPage((current) => Math.min(pageCount, current + 1)),
  }
}
