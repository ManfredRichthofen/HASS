/// <reference types="bun" />
import { describe, expect, test } from 'bun:test'
import {
  FORCE_RECONNECT_AFTER_MS,
  getResumeAction,
  isReconnectEdge,
  PING_TIMEOUT_MS,
  pingWithTimeout,
  RESUME_DEBOUNCE_MS,
  type ResumeInput,
  shouldHeartbeat,
  shouldReconnectOnDrop,
} from '#/hooks/haResumeReconnectLogic'

const NOW = 1_000_000

const resume = (overrides: Partial<ResumeInput> = {}): ResumeInput => ({
  now: NOW,
  lastResumeAt: 0,
  hiddenAt: NOW - 1_000,
  connected: true,
  connecting: false,
  inFlight: false,
  pingable: true,
  ...overrides,
})

describe('getResumeAction', () => {
  test('short background while connected pings', () => {
    expect(getResumeAction(resume())).toBe('ping')
  })

  test('background at the force threshold reconnects without pinging', () => {
    expect(getResumeAction(resume({ hiddenAt: NOW - FORCE_RECONNECT_AFTER_MS }))).toBe('reconnect')
    expect(getResumeAction(resume({ hiddenAt: NOW - FORCE_RECONNECT_AFTER_MS + 1 }))).toBe('ping')
  })

  test('disconnected always reconnects', () => {
    expect(getResumeAction(resume({ connected: false, hiddenAt: null }))).toBe('reconnect')
  })

  test('events inside the debounce window are skipped', () => {
    expect(getResumeAction(resume({ lastResumeAt: NOW - RESUME_DEBOUNCE_MS + 1 }))).toBe('skip')
    expect(getResumeAction(resume({ lastResumeAt: NOW - RESUME_DEBOUNCE_MS }))).toBe('ping')
  })

  test('skips while connecting or a probe is in flight', () => {
    expect(getResumeAction(resume({ connecting: true, connected: false }))).toBe('skip')
    expect(getResumeAction(resume({ inFlight: true }))).toBe('skip')
  })

  test('connected but not pingable does nothing', () => {
    expect(getResumeAction(resume({ pingable: false }))).toBe('skip')
  })
})

describe('shouldReconnectOnDrop', () => {
  const drop = { wasConnected: true, connectionState: 'disconnected', visible: true, online: true }

  test('visible connected → disconnected reconnects immediately', () => {
    expect(shouldReconnectOnDrop(drop)).toBe(true)
  })

  test('does not fire while hidden or offline (resume / online handle those)', () => {
    expect(shouldReconnectOnDrop({ ...drop, visible: false })).toBe(false)
    expect(shouldReconnectOnDrop({ ...drop, online: false })).toBe(false)
  })

  test('edge-triggered: no repeat while already down, so hass-react backoff survives', () => {
    expect(shouldReconnectOnDrop({ ...drop, wasConnected: false })).toBe(false)
    expect(shouldReconnectOnDrop({ ...drop, wasConnected: false, connectionState: 'error' })).toBe(false)
  })

  test('our own forced reconnect (connected → idle) is not treated as a drop', () => {
    expect(shouldReconnectOnDrop({ ...drop, connectionState: 'idle' })).toBe(false)
  })
})

describe('shouldHeartbeat', () => {
  const base = { connected: true, connecting: false, visible: true, online: true, inFlight: false }

  test('runs only when connected, visible, online and idle', () => {
    expect(shouldHeartbeat(base)).toBe(true)
    expect(shouldHeartbeat({ ...base, connected: false })).toBe(false)
    expect(shouldHeartbeat({ ...base, connecting: true })).toBe(false)
    expect(shouldHeartbeat({ ...base, visible: false })).toBe(false)
    expect(shouldHeartbeat({ ...base, online: false })).toBe(false)
    expect(shouldHeartbeat({ ...base, inFlight: true })).toBe(false)
  })
})

describe('pingWithTimeout', () => {
  test('resolves true when ping answers', async () => {
    expect(await pingWithTimeout(() => Promise.resolve('pong'), 50)).toBe(true)
  })

  test('resolves false when ping rejects or throws', async () => {
    expect(await pingWithTimeout(() => Promise.reject(new Error('closed')), 50)).toBe(false)
    expect(
      await pingWithTimeout(() => {
        throw new Error('sync')
      }, 50),
    ).toBe(false)
  })

  test('resolves false when a half-open socket never answers', async () => {
    expect(await pingWithTimeout(() => new Promise(() => {}), 20)).toBe(false)
  })

  test('default timeout is the tightened 1.5s', () => {
    expect(PING_TIMEOUT_MS).toBe(1_500)
  })
})

describe('isReconnectEdge', () => {
  test('false → true after a prior session invalidates', () => {
    expect(isReconnectEdge(false, true, true)).toBe(true)
  })

  test('first connect and steady states do not', () => {
    expect(isReconnectEdge(false, true, false)).toBe(false)
    expect(isReconnectEdge(true, true, true)).toBe(false)
    expect(isReconnectEdge(true, false, true)).toBe(false)
  })
})
