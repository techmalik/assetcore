import { createContext, useContext, useEffect, useState, useCallback, useMemo } from 'react'
import { useAuth } from './AuthContext'
import { useToast } from './ToastContext'
import { errorText } from './errors'
import { countUnread, listNotifications, markRead as doMarkRead, markUnread as doMarkUnread, markAllRead as doMarkAllRead } from './db/notifications'

const NotifCtx = createContext(null)
const POLL_MS = 30_000

export function NotificationsProvider({ children }) {
  const { authed, user } = useAuth()
  const toast = useToast()
  const [unreadCount, setUnreadCount] = useState(0)
  const [notifications, setNotifications] = useState([])

  const refresh = useCallback(async () => {
    if (!authed) return
    try {
      const [count, items] = await Promise.all([countUnread(), listNotifications()])
      setUnreadCount(count)
      setNotifications(items)
    } catch {
      // non-fatal — tables may not exist yet in local dev
    }
  }, [authed])

  useEffect(() => {
    if (!authed || !user?.id) {
      setUnreadCount(0)
      setNotifications([])
      return
    }
    refresh()
    const interval = setInterval(refresh, POLL_MS)
    const onFocus = () => refresh()
    window.addEventListener('focus', onFocus)
    return () => {
      clearInterval(interval)
      window.removeEventListener('focus', onFocus)
    }
  }, [authed, user?.id, refresh])

  const markRead = useCallback(async (id) => {
    try {
      await doMarkRead(id)
      // The count is asked for again, not adjusted by one: pressing "Mark as
      // read" on a row already read used to take one off the bell each time.
      setNotifications(prev => prev.map(n => n.id === id ? { ...n, read: true } : n))
      setUnreadCount(await countUnread())
    } catch (e) { toast.error(errorText(e, 'Could not mark that as read.')) }
  }, [toast])

  const markUnread = useCallback(async (id) => {
    try {
      await doMarkUnread(id)
      setNotifications(prev => prev.map(n => n.id === id ? { ...n, read: false } : n))
      setUnreadCount(await countUnread())
    } catch (e) { toast.error(errorText(e, 'Could not mark that as unread.')) }
  }, [toast])

  const markAllRead = useCallback(async () => {
    try {
      await doMarkAllRead()
      setNotifications(prev => prev.map(n => ({ ...n, read: true })))
      setUnreadCount(0)
    } catch (e) { toast.error(errorText(e, 'Could not mark everything as read.')) }
  }, [toast])

  const value = useMemo(
    () => ({ unreadCount, notifications, markRead, markUnread, markAllRead }),
    [unreadCount, notifications, markRead, markUnread, markAllRead],
  )

  return (
    <NotifCtx.Provider value={value}>
      {children}
    </NotifCtx.Provider>
  )
}

export function useNotifications() {
  const ctx = useContext(NotifCtx)
  if (!ctx) throw new Error('useNotifications must be used within NotificationsProvider')
  return ctx
}
