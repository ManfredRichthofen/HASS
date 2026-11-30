/// <reference types="bun" />
import { describe, expect, test } from 'bun:test'
import {
  classifyMusicPlayers,
  GROUPING_FEATURE,
  labelFromEntityId,
  type MusicPlayer,
  musicPlayerIdsFromRegistry,
} from '#/lib/musicPlayers'

// Feature flags as Home Assistant reported them (Nov 2026).
const WIIM_FEATURES = 8_322_623 // WiiM speakers through Music Assistant: can group
const TV_FEATURES = 131_840 // TV through Music Assistant: play_media, browse, turn_off only

/** The house's Music Assistant players, as Home Assistant reported them (Nov 2026). */
const states = [
  {
    entity_id: 'media_player.kitchen',
    state: 'idle',
    attributes: {
      friendly_name: 'Kitchen',
      mass_player_type: 'player',
      supported_features: WIIM_FEATURES,
    },
  },
  {
    entity_id: 'media_player.living_room',
    state: 'idle',
    attributes: {
      friendly_name: 'Living Room',
      mass_player_type: 'player',
      supported_features: WIIM_FEATURES,
    },
  },
  {
    entity_id: 'media_player.all',
    state: 'idle',
    attributes: {
      friendly_name: 'All',
      mass_player_type: 'group',
      supported_features: WIIM_FEATURES,
    },
  },
  {
    entity_id: 'media_player.bedroom_tv',
    state: 'idle',
    // No mass_player_type while idle.
    attributes: { friendly_name: 'Living Room TV', supported_features: TV_FEATURES },
  },
  {
    entity_id: 'media_player.michelles_macbook_pro',
    state: 'unavailable',
    attributes: { friendly_name: 'Michelle’s MacBook Pro' },
  },
]
const ids = states.map((s) => s.entity_id)

describe('musicPlayerIdsFromRegistry', () => {
  test('full registry list: Music Assistant media players only, not hidden or disabled', () => {
    const entries = [
      { entity_id: 'media_player.kitchen', platform: 'music_assistant' },
      { entity_id: 'button.kitchen_favorite_current_song', platform: 'music_assistant' },
      { entity_id: 'media_player.living_room_tv_cast', platform: 'cast' },
      { entity_id: 'media_player.old', platform: 'music_assistant', disabled_by: 'user' },
      { entity_id: 'media_player.hidden', platform: 'music_assistant', hidden_by: 'user' },
      { entity_id: 'media_player.all', platform: 'music_assistant' },
    ]
    expect(musicPlayerIdsFromRegistry(entries)).toEqual([
      'media_player.kitchen',
      'media_player.all',
    ])
  })

  test('compact list_for_display format', () => {
    const compact = {
      entity_categories: {},
      entities: [
        { ei: 'media_player.kitchen', pl: 'music_assistant' },
        { ei: 'media_player.hidden', pl: 'music_assistant', hb: true },
        { ei: 'media_player.chrome', pl: 'cast' },
        { ei: 'media_player.kitchen', pl: 'music_assistant' },
      ],
    }
    expect(musicPlayerIdsFromRegistry(compact)).toEqual(['media_player.kitchen'])
  })

  test('anything else gives no players', () => {
    expect(musicPlayerIdsFromRegistry(null)).toEqual([])
    expect(musicPlayerIdsFromRegistry({})).toEqual([])
  })
})

describe('classifyMusicPlayers', () => {
  const { rooms, groups } = classifyMusicPlayers(ids, states)

  test('rooms include the TV, sorted by name; unavailable laptop left out', () => {
    expect(rooms.map((r) => r.label)).toEqual(['Kitchen', 'Living Room', 'Living Room TV'])
  })

  test('the All sync group is a group, not a room', () => {
    expect(groups).toEqual([
      { id: 'media_player.all', label: 'All', kind: 'group', canGroup: false },
    ])
  })

  test('grouping support comes from the GROUPING feature flag', () => {
    expect((WIIM_FEATURES & GROUPING_FEATURE) !== 0).toBe(true)
    const byId = Object.fromEntries(rooms.map((r) => [r.id, r.canGroup]))
    expect(byId).toEqual({
      'media_player.kitchen': true,
      'media_player.living_room': true,
      'media_player.bedroom_tv': false,
    })
  })

  test('before states arrive, last known labels and kinds are kept', () => {
    const known: MusicPlayer[] = [
      { id: 'media_player.bedroom_tv', label: 'Living Room TV', kind: 'room', canGroup: false },
      { id: 'media_player.all', label: 'All', kind: 'group', canGroup: false },
    ]
    const result = classifyMusicPlayers(['media_player.bedroom_tv', 'media_player.all'], [], known)
    expect(result.rooms).toEqual([known[0] as MusicPlayer])
    expect(result.groups).toEqual([known[1] as MusicPlayer])
  })

  test('a brand-new speaker with no state yet gets a readable name', () => {
    const result = classifyMusicPlayers(['media_player.office_speaker'], [], [])
    expect(result.rooms[0]?.label).toBe('Office Speaker')
  })
})

test('labelFromEntityId', () => {
  expect(labelFromEntityId('media_player.living_room_tv')).toBe('Living Room Tv')
})
