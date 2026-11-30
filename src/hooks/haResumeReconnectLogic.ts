/** Force a full reconnect (skip the ping) after the app was backgrounded this long. */
export const FORCE_RECONNECT_AFTER_MS = 15_000

/** Give a half-open socket this long to answer ping before reconnecting. */
export const PING_TIMEOUT_MS = 1_500

/** Ignore resume events that fire back-to-back (focus + visibility + pageshow). */
export const RESUME_DEBOUNCE_MS = 300

/** Liveness ping cadence while the app is visible and connected. */
export const HEARTBEAT_INTERVAL_MS = 25_000

export type ResumeAction = 'skip' | 'reconnect' | 'ping'

export type ResumeInput = {
  now: number
  lastResumeAt: number
  hiddenAt: number | null
  connected: boolean
  connecting: boolean
  inFlight: boolean
  pingable: boolean
}

/** What a visibility / online / pageshow resume should do. */
export const getResumeAction = ({
  now,
  lastResumeAt,
  hiddenAt,
  connected,
  connecting,
  inFlight,
  pingable,
}: ResumeInput): ResumeAction => {
  if (now - lastResumeAt < RESUME_DEBOUNCE_MS) return 'skip'
  if (connecting || inFlight) return 'skip'

  const hiddenFor = hiddenAt != null ? now - hiddenAt : 0
  if (!connected || hiddenFor >= FORCE_RECONNECT_AFTER_MS) return 'reconnect'
  return pingable ? 'ping' : 'skip'
}

export type DropInput = {
  wasConnected: boolean
  connectionState: string
  visible: boolean
  online: boolean
}

/**
 * Reconnect immediately when a visible app sees the socket drop, instead of
 * waiting hass-react's first 1s backoff. Edge-triggered on purpose: hass-react's
 * `reconnect()` resets retryCount, so firing on every disconnected/error render
 * would defeat its backoff while HA is down.
 */
export const shouldReconnectOnDrop = ({
  wasConnected,
  connectionState,
  visible,
  online,
}: DropInput) => wasConnected && connectionState === 'disconnected' && visible && online

export type HeartbeatInput = {
  connected: boolean
  connecting: boolean
  visible: boolean
  online: boolean
  inFlight: boolean
}

export const shouldHeartbeat = ({ connected, connecting, visible, online, inFlight }: HeartbeatInput) =>
  connected && !connecting && visible && online && !inFlight

/** Resolves true if `ping` answers within `timeoutMs`, false on timeout or rejection. */
export const pingWithTimeout = (ping: () => Promise<unknown>, timeoutMs = PING_TIMEOUT_MS) =>
  new Promise<boolean>((resolve) => {
    let settled = false
    const finish = (alive: boolean) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      resolve(alive)
    }
    const timer = setTimeout(() => finish(false), timeoutMs)
    try {
      ping().then(
        () => finish(true),
        () => finish(false),
      )
    } catch {
      finish(false)
    }
  })

/** True on the false → true edge after a prior session (not the first connect). */
export const isReconnectEdge = (wasConnected: boolean, connected: boolean, hadSession: boolean) =>
  !wasConnected && connected && hadSession
