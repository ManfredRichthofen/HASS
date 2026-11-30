import { useQueryClient } from '@tanstack/react-query'
import { useHAConnection } from 'hass-react'
import { useEffect, useRef } from 'react'
import {
  getResumeAction,
  HEARTBEAT_INTERVAL_MS,
  isReconnectEdge,
  pingWithTimeout,
  RESUME_DEBOUNCE_MS,
  shouldHeartbeat,
  shouldReconnectOnDrop,
} from '#/hooks/haResumeReconnectLogic'

type PingableConnection = {
  ping: () => Promise<unknown>
}

const isPingable = (connection: unknown): connection is PingableConnection =>
  Boolean(
    connection &&
      typeof connection === 'object' &&
      'ping' in connection &&
      typeof (connection as PingableConnection).ping === 'function',
  )

const isVisible = () => typeof document !== 'undefined' && document.visibilityState === 'visible'
const isOnline = () => typeof navigator === 'undefined' || navigator.onLine !== false

/**
 * App-owned connection liveness on top of hass-react's retry loop:
 *
 * - Resume (visibility / online / pageshow): reconnect if down or hidden ≥15s,
 *   otherwise ping and reconnect if the socket is half-open.
 * - Visible drop: reconnect immediately instead of waiting the first backoff step.
 * - Visible + connected: liveness ping every 25s so a dead socket is noticed.
 * - Reconnected after a prior session: invalidate React Query so feature data refetches.
 */
export const useHAResumeReconnect = () => {
  const { connected, connecting, reconnect, connection, connectionState } = useHAConnection()
  const queryClient = useQueryClient()

  const connectedRef = useRef(connected)
  const connectingRef = useRef(connecting)
  const reconnectRef = useRef(reconnect)
  const connectionRef = useRef(connection)
  const hiddenAtRef = useRef<number | null>(null)
  const lastResumeAtRef = useRef(0)
  const inFlightRef = useRef(false)

  connectedRef.current = connected
  connectingRef.current = connecting
  reconnectRef.current = reconnect
  connectionRef.current = connection

  // Shared: ping the current socket; reconnect if it doesn't answer in time.
  const probeRef = useRef<() => void>(() => {})
  probeRef.current = () => {
    const conn = connectionRef.current
    if (!isPingable(conn) || inFlightRef.current) return
    inFlightRef.current = true
    void pingWithTimeout(() => conn.ping()).then((alive) => {
      inFlightRef.current = false
      // Socket may have been replaced while we waited; only act on the one we probed.
      if (!alive && connectionRef.current === conn) reconnectRef.current()
    })
  }

  // Resume handling.
  useEffect(() => {
    if (typeof document === 'undefined') return

    const handleResume = () => {
      if (document.visibilityState === 'hidden') return

      const now = Date.now()
      const action = getResumeAction({
        now,
        lastResumeAt: lastResumeAtRef.current,
        hiddenAt: hiddenAtRef.current,
        connected: connectedRef.current,
        connecting: connectingRef.current,
        inFlight: inFlightRef.current,
        pingable: isPingable(connectionRef.current),
      })
      if (action === 'skip' && now - lastResumeAtRef.current < RESUME_DEBOUNCE_MS) return
      lastResumeAtRef.current = now
      hiddenAtRef.current = null

      if (action === 'reconnect') {
        inFlightRef.current = true
        try {
          reconnectRef.current()
        } finally {
          window.setTimeout(() => {
            inFlightRef.current = false
          }, RESUME_DEBOUNCE_MS)
        }
        return
      }

      if (action === 'ping') probeRef.current()
    }

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden') {
        hiddenAtRef.current = Date.now()
        return
      }
      handleResume()
    }

    const handleOnline = () => handleResume()
    const handlePageShow = (event: PageTransitionEvent) => {
      // bfcache restore is a common "wake" path on mobile browsers.
      if (event.persisted || document.visibilityState === 'visible') handleResume()
    }

    if (document.visibilityState === 'hidden') hiddenAtRef.current = Date.now()

    document.addEventListener('visibilitychange', handleVisibility)
    window.addEventListener('online', handleOnline)
    window.addEventListener('pageshow', handlePageShow)

    return () => {
      document.removeEventListener('visibilitychange', handleVisibility)
      window.removeEventListener('online', handleOnline)
      window.removeEventListener('pageshow', handlePageShow)
    }
  }, [])

  // Edge-triggered: immediate reconnect on a visible drop; refetch queries on return.
  const prevConnectedRef = useRef(connected)
  const hadSessionRef = useRef(connected)
  useEffect(() => {
    const wasConnected = prevConnectedRef.current
    prevConnectedRef.current = connected

    if (
      shouldReconnectOnDrop({
        wasConnected,
        connectionState,
        visible: isVisible(),
        online: isOnline(),
      })
    ) {
      reconnectRef.current()
    }

    if (isReconnectEdge(wasConnected, connected, hadSessionRef.current)) {
      void queryClient.invalidateQueries()
    }
    if (connected) hadSessionRef.current = true
  }, [connected, connectionState, queryClient])

  // Foreground liveness heartbeat.
  useEffect(() => {
    if (!connected) return
    const timer = window.setInterval(() => {
      if (
        shouldHeartbeat({
          connected: connectedRef.current,
          connecting: connectingRef.current,
          visible: isVisible(),
          online: isOnline(),
          inFlight: inFlightRef.current,
        })
      ) {
        probeRef.current()
      }
    }, HEARTBEAT_INTERVAL_MS)
    return () => window.clearInterval(timer)
  }, [connected])
}
