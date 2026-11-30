/**
 * Which speakers the Music page offers, found from Home Assistant instead of a fixed list:
 * every media player the Music Assistant integration provides. MA sync groups (like
 * "All") are kept apart from the rooms, since they are a way of playing, not a speaker.
 */

export type MusicPlayerKind = 'room' | 'group'

export type MusicPlayer = {
  id: string
  label: string
  kind: MusicPlayerKind
  /**
   * Can join other speakers (HA's GROUPING feature). Music Assistant only syncs players of
   * a compatible kind: the WiiM speakers can, a TV it streams to usually can't.
   */
  canGroup: boolean
}

/** `MediaPlayerEntityFeature.GROUPING` */
export const GROUPING_FEATURE = 524_288

/** Used until Home Assistant has answered once (first launch, or the registry lookup failed). */
export const FALLBACK_MUSIC_PLAYERS: MusicPlayer[] = [
  { id: 'media_player.kitchen', label: 'Kitchen', kind: 'room', canGroup: true },
  { id: 'media_player.living_room', label: 'Living Room', kind: 'room', canGroup: true },
  { id: 'media_player.all', label: 'All', kind: 'group', canGroup: false },
]

type FullRegistryEntry = {
  entity_id?: string
  platform?: string
  disabled_by?: string | null
  hidden_by?: string | null
}

/** `config/entity_registry/list_for_display` packs each entry into short keys. */
type DisplayRegistryEntry = {
  ei?: string
  pl?: string
  hb?: boolean
}

const isMediaPlayer = (id: string | undefined): id is string =>
  typeof id === 'string' && id.startsWith('media_player.')

/**
 * Music Assistant media players from an entity registry listing. Takes either the full
 * `config/entity_registry/list` array or the compact `list_for_display` object, and skips
 * entries someone has hidden or disabled in Home Assistant.
 */
export function musicPlayerIdsFromRegistry(response: unknown): string[] {
  const out: string[] = []
  const add = (id: string) => {
    if (!out.includes(id)) out.push(id)
  }

  if (Array.isArray(response)) {
    for (const entry of response as FullRegistryEntry[]) {
      if (entry?.platform !== 'music_assistant') continue
      if (entry.disabled_by || entry.hidden_by) continue
      if (isMediaPlayer(entry.entity_id)) add(entry.entity_id)
    }
    return out
  }

  const display = (response as { entities?: unknown } | null)?.entities
  if (Array.isArray(display)) {
    for (const entry of display as DisplayRegistryEntry[]) {
      if (entry?.pl !== 'music_assistant' || entry.hb) continue
      if (isMediaPlayer(entry.ei)) add(entry.ei)
    }
  }
  return out
}

type PlayerState = {
  entity_id: string
  state: string
  attributes?: Record<string, unknown>
}

/** "media_player.living_room_tv" → "Living Room Tv": only until HA sends a friendly name. */
export function labelFromEntityId(id: string) {
  const name = id
    .replace(/^media_player\./, '')
    .replace(/_/g, ' ')
    .trim()
  return name.replace(/\b\p{L}/gu, (c) => c.toUpperCase()) || 'Speaker'
}

/**
 * Rooms and groups from the players' live states. A player whose state has not arrived yet
 * keeps what was known about it last time (`known`); one that is unavailable is left out,
 * so a laptop that is off doesn't sit in the speaker list. Rooms are sorted by name.
 */
export function classifyMusicPlayers(
  ids: string[],
  states: PlayerState[],
  known: MusicPlayer[] = FALLBACK_MUSIC_PLAYERS,
): { rooms: MusicPlayer[]; groups: MusicPlayer[] } {
  const byId = new Map(states.map((s) => [s.entity_id, s]))
  const knownById = new Map(known.map((p) => [p.id, p]))
  const rooms: MusicPlayer[] = []
  const groups: MusicPlayer[] = []

  for (const id of ids) {
    const live = byId.get(id)
    const before = knownById.get(id)
    if (live && (live.state === 'unavailable' || live.state === 'unknown')) continue

    const attrs = live?.attributes ?? {}
    const friendly = typeof attrs.friendly_name === 'string' ? attrs.friendly_name.trim() : ''
    const label = friendly || before?.label || labelFromEntityId(id)
    const type = attrs.mass_player_type
    const kind: MusicPlayerKind =
      type === 'group' ? 'group' : type === 'player' ? 'room' : (before?.kind ?? 'room')

    const features = attrs.supported_features
    const canGroup =
      kind === 'room' &&
      (typeof features === 'number'
        ? (features & GROUPING_FEATURE) !== 0
        : (before?.canGroup ?? true))

    ;(kind === 'group' ? groups : rooms).push({ id, label, kind, canGroup })
  }

  const byLabel = (a: MusicPlayer, b: MusicPlayer) => a.label.localeCompare(b.label)
  return { rooms: rooms.sort(byLabel), groups: groups.sort(byLabel) }
}
