---
name: Reconnect speed audit
overview: Tighten app-owned reconnect detection and UI feedback so half-open and dropped sockets recover in under ~1–2s instead of waiting on 3–45s delays, without forking hass-react.
todos:
  - id: tighten-resume-timings
    content: Lower FORCE/PING/DEBOUNCE constants in useHAResumeReconnect.ts
    status: completed
  - id: foreground-liveness
    content: Immediate reconnect on visible disconnect + 25s ping heartbeat while connected
    status: completed
  - id: faster-banner
    content: Show ReconnectBanner immediately on true reconnect; short delay only for first connect
    status: completed
  - id: invalidate-on-reconnect
    content: Invalidate React Query when connected flips false → true
    status: completed
  - id: reconnect-tests
    content: Extract pure resume helpers and add bun unit tests
    status: completed
isProject: false
---

# Faster reconnect plan

## Audit findings

Reconnect is a three-layer stack. The app only owns the resume/ping layer and the banner; hass-react owns the real retry loop after it aborts `home-assistant-js-websocket`’s faster reconnect.

```mermaid
flowchart TD
  drop[WS drop or half-open]
  hassReact["hass-react: close socket + DISCONNECTED"]
  backoff["Auto-retry backoff 1s → 30s"]
  resume["useHAResumeReconnect"]
  ping["ping with 4s timeout"]
  force["force reconnect if hidden ≥ 45s"]
  banner["ReconnectBanner after 3s"]
  ui[UI feels stale / stuck]

  drop --> hassReact --> backoff
  drop --> resume
  resume --> force
  resume --> ping
  ping -->|fail| reconnectCall[reconnect]
  force --> reconnectCall
  backoff --> reconnectCall
  drop --> banner --> ui
```

**Main latency sources (app-controllable):**

| Delay | Where | Impact |
|-------|-------|--------|
| 3s banner delay | [`AppShell.tsx`](src/components/layout/AppShell.tsx) `CONNECTING_NOTICE_DELAY_MS` | Feels frozen while offline |
| 4s ping timeout | [`useHAResumeReconnect.ts`](src/hooks/useHAResumeReconnect.ts) | Worst-case half-open recovery |
| 45s force reconnect | same | Short background often only pings |
| 750ms resume debounce | same | Adds wake latency |
| No foreground heartbeat | missing | Dead socket while visible goes undetected |
| Query cache after reconnect | [`queryClient.ts`](src/lib/queryClient.ts) `refetchOnWindowFocus: false` | Music/weather feel stale after reconnect |

**Not app-tunable (leave alone):** hass-react’s `min(1000 * 2^(n-1), 30000)` backoff and dead `reconnectAttempts` / `reconnectInterval` options documented in [`HAAppProvider.tsx`](src/components/HAAppProvider.tsx). Workaround: call `reconnect()` immediately on foreground disconnect so the first attempt skips the 1s wait.

## Approach

Stay in app code. Do not patch `hass-react` / `home-assistant-js-websocket`.

### 1. Speed up resume / half-open recovery

In [`src/hooks/useHAResumeReconnect.ts`](src/hooks/useHAResumeReconnect.ts):

- `FORCE_RECONNECT_AFTER_MS`: **45_000 → 15_000** (skip ping after longer backgrounds)
- `PING_TIMEOUT_MS`: **4_000 → 1_500**
- `RESUME_DEBOUNCE_MS`: **750 → 300**

### 2. Detect dead sockets while the app stays visible

Extend the same hook (keep one owner of reconnect probing):

- Watch `connected` / `connectionState`: if the socket goes `disconnected` / `error` while `document.visibilityState === 'visible'`, call `reconnect()` immediately (bypasses first hass-react backoff second).
- Add a **foreground liveness ping** every **25s** when `connected && visible`; on timeout/failure call `reconnect()`. Pause while hidden / connecting / `inFlight`.

### 3. Faster, clearer reconnect UI

In [`src/components/layout/AppShell.tsx`](src/components/layout/AppShell.tsx):

- If `hasBeenConnected` (true reconnect): show `ReconnectBanner` **immediately** (`0` delay).
- Keep a short delay (**~800ms**) only for first-ever connect so cold start does not flash the banner.
- Keep shell interactive (current behavior); do not return to a blocking full-screen gate for reconnects.

### 4. Refresh data when connection returns

Add a small effect (in `ConnectedShell` or a dedicated hook next to resume reconnect):

- On `connected` false → true, `queryClient.invalidateQueries()` so weather / music / Frigate hooks gated on `connected` refetch instead of sitting on long `staleTime`.

### 5. Tests

Extract pure helpers from the resume hook (e.g. `shouldForceReconnect`, `getPingTimeout`) into something like `src/hooks/haResumeReconnectLogic.ts` and cover:

- force vs ping threshold
- debounce / inFlight skip behavior (unit-level)
- connected→false while visible should request immediate reconnect

No existing reconnect tests today (only [`src/lib/musicAssistant.test.ts`](src/lib/musicAssistant.test.ts)).

## Out of scope

- Forking or patching `hass-react` backoff internals
- Changing OAuth token refresh intervals
- Redesigning Settings connection status UI

## Success criteria

- Resume after short background: half-open fail path recovers in **~1.5s**, not ~4s
- Background ≥15s: full reconnect without waiting on ping
- Foreground WS drop: immediate `reconnect()` instead of waiting hass-react’s first 1s+ backoff
- Reconnect banner appears immediately after a prior successful session
- Feature queries refresh once the socket is back
