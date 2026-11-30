import { useEffect, useState } from 'react'

/** How long an override waits for the server before the real value shows again. */
export const OPTIMISTIC_TIMEOUT_MS = 10_000

/**
 * Local override that paints immediately, then clears once `server` catches up.
 * On action failure, rolls back to the previous displayed value. If the action
 * "succeeds" but the server never reports the new value (a speaker that ignored
 * Play), the override expires so the UI stops claiming something that isn't true.
 */
export const useOptimisticValue = <T>(server: T, timeoutMs = OPTIMISTIC_TIMEOUT_MS) => {
  const [override, setOverride] = useState<T | null>(null)

  useEffect(() => {
    if (override !== null && Object.is(override, server)) setOverride(null)
  }, [override, server])

  useEffect(() => {
    if (override === null) return
    const id = window.setTimeout(() => setOverride(null), timeoutMs)
    return () => window.clearTimeout(id)
  }, [override, timeoutMs])

  return {
    value: (override ?? server) as T,
    commit: (next: T, action: () => Promise<unknown>) => {
      const prev = override ?? server
      setOverride(next)
      void action().catch(() => setOverride(prev))
    },
    setOverride,
  }
}
