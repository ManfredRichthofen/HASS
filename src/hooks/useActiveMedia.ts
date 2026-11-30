import { useMediaPlayer } from 'hass-react'
import { useMemo } from 'react'
import { entities } from '#/config/dashboard'
import { useMusicPlayers } from '#/hooks/useMusicPlayers'

/**
 * Music Assistant often leaves `media_player.all` idle while rooms play.
 * Prefer a playing/paused room speaker; fall back to Everywhere.
 */
export const useActiveMedia = () => {
  // Not `useMediaPlayers()`: it fetches every entity state per mount and
  // re-renders on any media_player change in the house.
  const { rooms, groups, states, labelOf } = useMusicPlayers()
  const players = useMemo(() => [...states.values()], [states])
  const fallbackId = groups[0]?.id ?? entities.mediaAll
  const groupIds = useMemo(() => new Set(groups.map((g) => g.id)), [groups])

  const activeId = useMemo(() => {
    const rank = (state: string) => (state === 'playing' ? 2 : state === 'paused' ? 1 : 0)
    const active = players
      .filter((p) => rank(p.state) > 0)
      .sort((a, b) => {
        const byState = rank(b.state) - rank(a.state)
        if (byState !== 0) return byState
        // Prefer a real room over a group player such as "All"
        const aGroup = groupIds.has(a.entity_id) ? 1 : 0
        const bGroup = groupIds.has(b.entity_id) ? 1 : 0
        return aGroup - bGroup
      })
    return active[0]?.entity_id ?? null
  }, [players, groupIds])

  const entityId = activeId ?? fallbackId
  const player = useMediaPlayer(entityId)

  const isPlaying = Boolean(activeId) && player.isPlaying
  const isPaused = Boolean(activeId) && player.isPaused
  const isActive = isPlaying || isPaused

  const roomsPlaying = useMemo(() => {
    return players
      .filter((p) => !groupIds.has(p.entity_id) && (p.state === 'playing' || p.state === 'paused'))
      .map((p) => labelOf(p.entity_id))
  }, [players, groupIds, labelOf])

  const mediaTitle = isActive ? player.mediaTitle : null
  const mediaArtist = isActive ? player.mediaArtist : null
  const room =
    roomsPlaying.length === 0
      ? null
      : roomsPlaying.length === rooms.length
        ? 'Everywhere'
        : roomsPlaying.join(', ')

  return {
    entityId,
    player,
    isPlaying,
    isPaused,
    isActive,
    mediaTitle,
    mediaArtist,
    room,
    roomsPlaying,
  }
}
