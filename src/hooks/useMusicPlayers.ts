import { useQuery } from '@tanstack/react-query'
import { type EntityState, useEntityGroup, useHAConnection } from 'hass-react'
import { useEffect, useMemo } from 'react'
import {
  classifyMusicPlayers,
  FALLBACK_MUSIC_PLAYERS,
  type MusicPlayer,
  musicPlayerIdsFromRegistry,
} from '#/lib/musicPlayers'

const SNAPSHOT_KEY = 'music-players-v1'

type HaConnection = {
  sendMessagePromise: <T>(msg: { type: string; [key: string]: unknown }) => Promise<T>
}

/** Last session's speakers, so the page paints its rooms before Home Assistant answers. */
const readSnapshot = (): MusicPlayer[] | undefined => {
  if (typeof localStorage === 'undefined') return undefined
  try {
    const parsed = JSON.parse(localStorage.getItem(SNAPSHOT_KEY) ?? 'null') as unknown
    return Array.isArray(parsed) && parsed.length > 0 ? (parsed as MusicPlayer[]) : undefined
  } catch {
    return undefined
  }
}

const writeSnapshot = (players: MusicPlayer[]) => {
  if (typeof localStorage === 'undefined' || players.length === 0) return
  try {
    localStorage.setItem(SNAPSHOT_KEY, JSON.stringify(players))
  } catch {
    /* storage full or unavailable: the snapshot is only a head start */
  }
}

async function fetchMusicPlayerIds(connection: HaConnection): Promise<string[]> {
  // The compact listing is far smaller; the full one is the fallback for older HA.
  try {
    const compact = await connection.sendMessagePromise<unknown>({
      type: 'config/entity_registry/list_for_display',
    })
    const ids = musicPlayerIdsFromRegistry(compact)
    if (ids.length > 0) return ids
  } catch {
    /* fall through */
  }
  const full = await connection.sendMessagePromise<unknown>({ type: 'config/entity_registry/list' })
  return musicPlayerIdsFromRegistry(full)
}

/** The Music Assistant player ids, shared by every caller through one cached query. */
function useMusicPlayerIds() {
  const { connection, connected } = useHAConnection()
  const query = useQuery({
    queryKey: ['music-player-ids'],
    enabled: connected && Boolean(connection),
    // Speakers are added rarely; a reload or a reconnect picks up new ones.
    staleTime: 10 * 60_000,
    gcTime: Number.POSITIVE_INFINITY,
    retry: 1,
    queryFn: async () => {
      const ids = await fetchMusicPlayerIds(connection as unknown as HaConnection)
      return ids.length > 0 ? ids : null
    },
  })
  return query.data ?? null
}

export type MusicPlayers = {
  /** Speakers you can pick, sorted by name. */
  rooms: MusicPlayer[]
  /** Music Assistant sync groups, such as "All". */
  groups: MusicPlayer[]
  /** Live state of every room and group, by entity id. */
  states: Map<string, EntityState>
  labelOf: (id: string) => string
}

/**
 * The speakers Music Assistant provides, found automatically: a new speaker, or one music
 * was started on from a phone or the TV, shows up without a code change.
 */
export function useMusicPlayers(): MusicPlayers {
  const snapshot = useMemo(readSnapshot, [])
  const known = snapshot ?? FALLBACK_MUSIC_PLAYERS
  const discovered = useMusicPlayerIds()
  const ids = discovered ?? known.map((p) => p.id)
  const entities = useEntityGroup(ids)
  const idsKey = ids.join(',')

  // biome-ignore lint/correctness/useExhaustiveDependencies: idsKey is the by-value key for ids
  const players = useMemo(() => {
    const { rooms, groups } = classifyMusicPlayers(ids, entities, known)
    const states = new Map(entities.map((e) => [e.entity_id, e]))
    const labels = new Map([...known, ...rooms, ...groups].map((p) => [p.id, p.label]))
    return {
      rooms,
      groups,
      states,
      labelOf: (id: string) => labels.get(id) ?? 'Speaker',
    }
  }, [idsKey, entities, known])

  // Remember the list once Home Assistant has confirmed it and every state is in. Keyed by
  // the list itself, so the many state updates a playing speaker sends don't rewrite it.
  const complete = Boolean(discovered) && entities.length >= (discovered?.length ?? 0)
  const listJson = JSON.stringify([...players.rooms, ...players.groups])
  useEffect(() => {
    if (complete) writeSnapshot(JSON.parse(listJson) as MusicPlayer[])
  }, [complete, listJson])

  return players
}
