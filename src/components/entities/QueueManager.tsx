import {
  ArrowDown,
  ArrowUp,
  AudioLines,
  ChevronDown,
  ListEnd,
  ListMusic,
  ListStart,
  Loader2,
  type LucideIcon,
  MoreHorizontal,
  Pause,
  Play,
  Radio,
  Repeat,
  Repeat1,
  Search,
  Shuffle,
  SkipBack,
  SkipForward,
  Trash2,
  Volume1,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { MediaArt, uniqueArtCandidates } from '#/components/media/MediaArt'
import { WaveformSeek } from '#/components/media/WaveformSeek'
import { Button } from '#/components/ui/button'
import { Slider } from '#/components/ui/slider'
import { Switch } from '#/components/ui/switch'
import { notify } from '#/components/ui/toast'
import { haUrl } from '#/config/ha'
import { useMusicQueue } from '#/hooks/useMusicQueue'
import { useOptimisticValue } from '#/hooks/useOptimisticValue'
import { cn } from '#/lib/cn'
import {
  formatDuration,
  nextRepeatMode,
  playerArtSources,
  type QueueItem,
  queueItemArtist,
  queueItemImage,
  queueItemTitle,
  repeatModeLabel,
} from '#/lib/musicAssistant'

/** Matches QUEUE_PAGE_SIZE in useMusicQueue: each "show more" reveals one fetched page. */
const ROW_PAGE = 30

type Player = ReturnType<typeof useMusicQueue>['player']

/**
 * HA's `media_position` is where the track was at `media_position_updated_at`, and HA
 * only re-reports it on play, pause or seek. Anchor at that time, not when we received
 * it, so a reload or reconnect mid-track lands on the real position instead of the last
 * report. A timestamp ahead of this device's clock is treated as now.
 */
function reportAnchor(position: number | null, reportedAt: unknown) {
  const at = Date.parse(String(reportedAt ?? ''))
  return {
    position: position ?? 0,
    at: Number.isFinite(at) ? Math.min(at, Date.now()) : Date.now(),
  }
}

function useLivePosition(
  position: number | null,
  /** HA's `media_position_updated_at`: a new report can repeat the same position (a track starting at 0). */
  reportedAt: unknown,
  duration: number | null,
  playing: boolean,
) {
  const [now, setNow] = useState(() => Date.now())
  const [base, setBase] = useState(() => reportAnchor(position, reportedAt))

  const liveAt = (anchor: typeof base, at: number, isPlaying: boolean) => {
    const live = isPlaying ? anchor.position + (at - anchor.at) / 1000 : anchor.position
    return duration != null ? Math.min(Math.max(live, 0), duration) : Math.max(live, 0)
  }

  // A new HA report always wins. Otherwise only a play/pause edge re-anchors (`playing` is
  // optimistic, so it flips before HA reports): hold where playback had got to, and on
  // resume run on from there rather than from the old report. Re-renders and re-sent
  // identical states leave the clock alone.
  const seen = useRef({ position, reportedAt, playing })
  // biome-ignore lint/correctness/useExhaustiveDependencies: liveAt only reads duration, which never changes an anchor
  useEffect(() => {
    const prev = seen.current
    seen.current = { position, reportedAt, playing }
    const at = Date.now()
    if (prev.position !== position || prev.reportedAt !== reportedAt) {
      setBase(reportAnchor(position, reportedAt))
    } else if (prev.playing !== playing) {
      setBase((b) => ({ position: liveAt(b, at, prev.playing), at }))
    } else {
      return
    }
    setNow(at)
  }, [position, reportedAt, playing])

  useEffect(() => {
    if (!playing) return
    const id = window.setInterval(() => setNow(Date.now()), 1_000)
    return () => window.clearInterval(id)
  }, [playing])

  const jumpTo = useCallback((seconds: number) => {
    setBase({ position: seconds, at: Date.now() })
    setNow(Date.now())
  }, [])
  return { position: liveAt(base, now, playing), jumpTo }
}

/**
 * Progress and times. Owns the once-a-second tick so only this component
 * re-renders while a track plays. Seekable when the player supports it.
 */
function PlaybackProgress({
  player,
  duration,
  playing,
  disabled,
}: {
  player: Player
  duration: number | null
  playing: boolean
  disabled: boolean
}) {
  const { position, jumpTo } = useLivePosition(
    player.mediaPosition,
    player.attributes.media_position_updated_at,
    duration,
    playing,
  )
  const [dragPosition, setDragPosition] = useState<number | null>(null)
  const canSeek = player.supportsSeek && duration != null && duration > 0
  const shown = dragPosition ?? position

  const handleSeekCommit = (seconds: number) => {
    setDragPosition(null)
    jumpTo(seconds)
    void player.seek(seconds).catch((e) => {
      notify('Seek failed', e instanceof Error ? e.message : 'Error')
    })
  }

  // Until HA has reported a position (just after a reload), keep the row's space but don't
  // draw a 0:00 bar that then jumps to the real position. An idle speaker keeps reporting
  // its last position (often past the end of the track), so it gets no bar either.
  const known = player.mediaPosition != null && !player.isIdle

  return (
    <div className={cn('grid gap-1', !known && 'invisible')}>
      <WaveformSeek
        className="-my-1"
        aria-label="Seek"
        playing={playing}
        seekable={canSeek}
        disabled={disabled}
        max={duration ?? 1}
        value={Math.floor(shown)}
        onValueChange={setDragPosition}
        onValueCommitted={handleSeekCommit}
      />
      <div className="flex justify-between text-[0.8125rem] text-ink-faint tabular-nums">
        <span>{formatDuration(shown)}</span>
        <span>
          {duration
            ? `−${formatDuration(Math.max(0, duration - shown))}`
            : formatDuration(duration)}
        </span>
      </div>
    </div>
  )
}

function ToggleRow({
  icon: Icon,
  title,
  caption,
  checked,
  disabled,
  onCheckedChange,
}: {
  icon: LucideIcon
  title: string
  caption: string
  checked: boolean
  disabled: boolean
  onCheckedChange: (checked: boolean) => void
}) {
  return (
    <div className="flex items-center justify-between gap-4 border-t border-border-subtle px-4 py-2.5 first:border-t-0">
      <div className="flex min-w-0 items-center gap-3">
        <Icon className="size-5 shrink-0 text-ink-muted" />
        <div className="min-w-0">
          <p className="text-[0.9375rem] font-semibold text-ink">{title}</p>
          <p className="truncate text-[0.8125rem] text-ink-muted">{caption}</p>
        </div>
      </div>
      <Switch
        aria-label={title}
        checked={checked}
        disabled={disabled}
        onCheckedChange={(next) => onCheckedChange(next)}
      />
    </div>
  )
}

function ActionTile({
  icon,
  label,
  onClick,
  danger,
}: {
  icon: React.ReactNode
  label: string
  onClick: () => void
  danger?: boolean
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'press flex min-h-14 min-w-0 flex-col items-center justify-center gap-1 rounded-control px-1 text-[0.8125rem] font-semibold transition-ui hover:bg-surface-hover',
        danger ? 'text-danger' : 'text-ink',
      )}
    >
      {icon}
      <span className="max-w-full truncate">{label}</span>
    </button>
  )
}

function PlayerSkeleton() {
  return (
    <section
      className="flex min-h-0 flex-1 flex-col justify-center gap-4"
      aria-busy="true"
      aria-label="Loading now playing"
    >
      <div className="grid aspect-square min-h-0 w-full shrink place-items-center [container-type:size]">
        <div className="size-[calc(min(100cqw,100cqh)-12px)] animate-pulse rounded-card bg-surface-hover glass:rounded-pill" />
      </div>
      <div className="space-y-2">
        <div className="h-7 w-3/4 max-w-xs animate-pulse rounded-control bg-surface-hover" />
        <div className="h-4 w-1/2 max-w-[12rem] animate-pulse rounded-control bg-surface-hover" />
      </div>
      <div className="h-1.5 animate-pulse rounded-pill bg-surface-hover" />
      <div className="flex items-center justify-between px-1">
        <div className="size-11 animate-pulse rounded-pill bg-surface-hover" />
        <div className="size-14 animate-pulse rounded-pill bg-surface-hover" />
        <div className="size-[4.5rem] animate-pulse rounded-pill bg-surface-hover" />
        <div className="size-14 animate-pulse rounded-pill bg-surface-hover" />
        <div className="size-11 animate-pulse rounded-pill bg-surface-hover" />
      </div>
      <div className="h-1.5 animate-pulse rounded-pill bg-surface-hover" />
    </section>
  )
}

function QueueSkeleton() {
  return (
    <div className="space-y-2.5" aria-busy="true" aria-label="Loading queue">
      <div className="flex items-end justify-between gap-2">
        <div className="space-y-1.5">
          <div className="h-4 w-20 animate-pulse rounded-control bg-surface-hover" />
          <div className="h-3 w-28 animate-pulse rounded-control bg-surface-hover" />
        </div>
        <div className="h-8 w-24 animate-pulse rounded-control bg-surface-hover" />
      </div>
      <div className="rounded-card border-ui border-border-subtle bg-surface pr-1.5 pl-3 shadow-card modern:border-transparent">
        {Array.from({ length: 5 }).map((_, i) => (
          <div
            key={i}
            className="flex min-h-16 items-center gap-2 border-b border-border-subtle py-2 last:border-b-0"
          >
            <div className="h-3 w-5 shrink-0 animate-pulse rounded-control bg-surface-hover" />
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
              <div className="size-12 shrink-0 animate-pulse rounded-control bg-surface-hover" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="h-4 w-3/4 animate-pulse rounded-control bg-surface-hover" />
                <div className="h-3 w-1/2 animate-pulse rounded-control bg-surface-hover" />
              </div>
            </div>
            <div className="hidden h-3 w-8 shrink-0 animate-pulse rounded-control bg-surface-hover sm:block" />
            <div className="size-9 shrink-0 animate-pulse rounded-pill bg-surface-hover" />
          </div>
        ))}
      </div>
    </div>
  )
}

type QueueRowAction = 'play' | 'remove' | 'up' | 'down' | 'next' | 'end'

const QueueRow = memo(function QueueRow({
  item,
  itemId,
  index,
  position,
  massUrl,
  rowBusy,
  disabled,
  canManage,
  isFirstMovable,
  isLast,
  onAction,
}: {
  item: QueueItem
  itemId: string
  index: number
  position: number
  massUrl: string | null
  rowBusy: boolean
  disabled: boolean
  canManage: boolean
  isFirstMovable: boolean
  isLast: boolean
  onAction: (action: QueueRowAction, item: QueueItem, itemId: string, index: number) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const title = queueItemTitle(item) ?? 'Unknown track'
  const artist = queueItemArtist(item)
  const art = queueItemImage(item, massUrl, 160)

  const onPlay = () => onAction('play', item, itemId, index)
  const act = (action: QueueRowAction) => {
    setExpanded(false)
    onAction(action, item, itemId, index)
  }

  return (
    <div
      className={cn(
        'border-b border-border-subtle transition-ui last:border-b-0',
        '[content-visibility:auto] [contain-intrinsic-size:auto_4rem]',
        expanded && 'bg-surface-hover/50',
      )}
    >
      <div className="flex min-h-16 items-center gap-2 py-2">
        <span className="w-6 shrink-0 text-center text-[0.8125rem] font-medium tabular-nums text-ink-faint">
          {position}
        </span>
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
          disabled={disabled || rowBusy}
          aria-label={`Play ${title}`}
          onClick={onPlay}
        >
          <MediaArt src={art} label="" />
          <div className="min-w-0 flex-1">
            <p className="truncate text-[0.9375rem] font-semibold text-ink">{title}</p>
            <p className="truncate text-[0.8125rem] text-ink-muted">{artist ?? 'Queued'}</p>
          </div>
        </button>

        {item.duration != null ? (
          <span className="hidden shrink-0 text-[0.8125rem] tabular-nums text-ink-faint sm:block">
            {formatDuration(item.duration)}
          </span>
        ) : null}

        {canManage ? (
          <Button
            size="icon"
            variant="ghost"
            className="size-11 shrink-0"
            disabled={disabled || rowBusy}
            aria-label="Queue item actions"
            aria-expanded={expanded}
            onClick={() => setExpanded((open) => !open)}
          >
            {rowBusy ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : expanded ? (
              <ChevronDown className="size-4" />
            ) : (
              <MoreHorizontal className="size-4" />
            )}
          </Button>
        ) : null}
      </div>

      {expanded ? (
        <div className="mb-2 grid auto-cols-fr grid-flow-col gap-1 rounded-control bg-canvas p-1">
          <ActionTile
            icon={<ListStart className="size-[18px]" />}
            label="Play next"
            onClick={() => act('next')}
          />
          {!isFirstMovable ? (
            <ActionTile
              icon={<ArrowUp className="size-[18px]" />}
              label="Move up"
              onClick={() => act('up')}
            />
          ) : null}
          {!isLast ? (
            <ActionTile
              icon={<ArrowDown className="size-[18px]" />}
              label="Move down"
              onClick={() => act('down')}
            />
          ) : null}
          {!isLast ? (
            <ActionTile
              icon={<ListEnd className="size-[18px]" />}
              label="To end"
              onClick={() => act('end')}
            />
          ) : null}
          <ActionTile
            danger
            icon={<X className="size-[18px]" />}
            label="Remove"
            onClick={() => act('remove')}
          />
        </div>
      ) : null}
    </div>
  )
})

export type GroupVolume = {
  value: number
  muted: boolean
  set: (value: number) => Promise<void>
  toggleMute: () => Promise<void>
}

/**
 * The music player or its queue: the Music page places them in different panels.
 * In `player` view the artwork fills whatever height is left, so the player always
 * fits. `endlessToggle` puts the Endless Mix switch at the top of the queue, so the
 * player itself stays uncluttered.
 */
export function QueueManager({
  target,
  view,
  endlessToggle = false,
  heading = true,
  groupVolume,
  onSearch,
}: {
  target: string
  view: 'player' | 'queue'
  endlessToggle?: boolean
  /** Show the "Up next" title (off when a tab already says it). */
  heading?: boolean
  /**
   * When several rooms play together, the player's volume and mute act on the
   * whole group instead of just the leader.
   */
  groupVolume?: GroupVolume
  /** Offer a way to find music when nothing is playing. */
  onSearch?: () => void
}) {
  const showPlayer = view === 'player'
  const showQueue = view === 'queue'
  // The player view drives refreshes; a queue view next to it only reads the shared query.
  const queueApi = useMusicQueue(target, { primary: showPlayer })
  const {
    queue,
    items,
    configured,
    massUrl,
    loading,
    fetching,
    ensuring,
    error,
    refresh,
    player,
    endlessMixEnabled,
    crossfadeEnabled,
    shuffleEnabled,
    repeatMode,
  } = queueApi
  const [busy, setBusy] = useState<string | null>(null)
  const [skipping, setSkipping] = useState<'prev' | 'next' | null>(null)
  const [visibleCount, setVisibleCount] = useState(ROW_PAGE)
  const [confirmClear, setConfirmClear] = useState(false)
  const { value: isPlaying, commit: commitPlaying } = useOptimisticValue(player.isPlaying)
  const { value: isMuted, commit: commitMuted } = useOptimisticValue(
    Boolean(groupVolume ? groupVolume.muted : player.isMuted),
  )
  const serverVolume = groupVolume?.value ?? Math.round((player.volumeLevel ?? 0) * 100)
  const [volume, setVolume] = useState(serverVolume)

  // Drop the confirm prompt if it's ignored or the room changes.
  useEffect(() => {
    if (!confirmClear) return
    const id = window.setTimeout(() => setConfirmClear(false), 4_000)
    return () => window.clearTimeout(id)
  }, [confirmClear])
  useEffect(() => {
    setConfirmClear(false)
    setVisibleCount(ROW_PAGE)
  }, [target])
  useEffect(() => {
    setVolume(serverVolume)
  }, [serverVolume])

  const currentTitle = queueItemTitle(queue?.current_item) ?? player.mediaTitle
  const currentArtist = queueItemArtist(queue?.current_item) ?? player.mediaArtist
  const playerArt = playerArtSources(player.attributes, haUrl)
  const queueArt = queueItemImage(queue?.current_item, massUrl, 512)
  // The queue list (mass_queue) carries its own flat CDN art for the same item.
  const currentListItem = useMemo(() => {
    const currentId = queue?.current_item?.queue_item_id
    return currentId ? items.find((item) => item.queue_item_id === currentId) : undefined
  }, [items, queue?.current_item?.queue_item_id])
  const listArt = queueItemImage(currentListItem, massUrl, 512)
  const playerArtKey = playerArt.join('|')
  // biome-ignore lint/correctness/useExhaustiveDependencies: playerArtKey is the by-value key for playerArt
  const currentArtSources = useMemo(
    () => uniqueArtCandidates(queueArt, listArt, ...playerArt),
    [queueArt, listArt, playerArtKey],
  )
  const duration = player.mediaDuration ?? queue?.current_item?.duration ?? null

  const shuffle = shuffleEnabled
  const repeat = repeatMode
  const currentIndex = useMemo(() => {
    const currentId = queue?.current_item?.queue_item_id
    if (currentId) {
      const found = items.findIndex((item) => item.queue_item_id === currentId)
      if (found >= 0) return found
    }
    return queue?.current_index ?? null
  }, [items, queue?.current_index, queue?.current_item?.queue_item_id])

  const upNext = useMemo(() => {
    const mapped = items.map((item, index) => ({ item, index }))
    if (currentIndex == null) return mapped
    return mapped.filter(({ index }) => index > currentIndex)
  }, [currentIndex, items])

  // The server sends one page of the queue; `queue.items` is the full length.
  const totalUpNext =
    queue && queue.items > 0 && queue.current_index != null
      ? Math.max(queue.items - queue.current_index - 1, upNext.length)
      : upNext.length
  const fullyLoaded = totalUpNext <= upNext.length
  const visibleUpNext = useMemo(() => upNext.slice(0, visibleCount), [upNext, visibleCount])
  const hiddenCount = totalUpNext - visibleUpNext.length

  const upNextDuration = useMemo(
    () => upNext.reduce((sum, { item }) => sum + (item.duration ?? 0), 0),
    [upNext],
  )

  // Warm the cache with the next track's artwork so the change is instant.
  const nextArt = queueItemImage(upNext[0]?.item ?? queue?.next_item, massUrl, 512)
  useEffect(() => {
    if (!nextArt || !showPlayer) return
    const img = new Image()
    img.referrerPolicy = 'no-referrer'
    img.decoding = 'async'
    img.src = nextArt
  }, [nextArt, showPlayer])

  const handleShowMore = () => {
    const next = visibleCount + ROW_PAGE
    setVisibleCount(next)
    if (next > upNext.length && !fullyLoaded) queueApi.loadMore()
  }

  const unavailable = player.isUnavailable
  const hasNowPlaying = Boolean(currentTitle) && (isPlaying || player.isPaused || items.length > 0)
  const canManageItems = configured

  async function run(key: string, action: () => Promise<void>, failLabel: string) {
    setBusy(key)
    try {
      await action()
    } catch (e) {
      notify(failLabel, e instanceof Error ? e.message : 'Error')
    } finally {
      setBusy(null)
    }
  }

  const handleSkip = async (direction: 'prev' | 'next') => {
    setSkipping(direction)
    try {
      await (direction === 'prev' ? player.previousTrack() : player.nextTrack())
    } catch (e) {
      notify(
        direction === 'prev' ? 'Previous failed' : 'Next failed',
        e instanceof Error ? e.message : 'Error',
      )
    } finally {
      setSkipping(null)
    }
  }

  // Rows get one stable handler so memoized rows skip re-rendering when the hook updates.
  const rowActionRef = useRef<
    (action: QueueRowAction, item: QueueItem, itemId: string, index: number) => void
  >(() => {})
  useEffect(() => {
    rowActionRef.current = (action, item, itemId, index) => {
      const actions: Record<QueueRowAction, () => Promise<void>> = {
        play: () => queueApi.playIndex(item.queue_item_id ?? String(index)),
        remove: () => queueApi.removeItem(itemId),
        up: () => queueApi.moveUp(itemId),
        down: () => queueApi.moveDown(itemId),
        next: () => queueApi.playNext(itemId),
        end: () => queueApi.moveToEnd(itemId),
      }
      const failLabel =
        action === 'play' ? 'Play failed' : action === 'remove' ? 'Remove failed' : 'Move failed'
      void run(itemId, actions[action], failLabel)
    }
  })
  const handleRowAction = useCallback(
    (action: QueueRowAction, item: QueueItem, itemId: string, index: number) =>
      rowActionRef.current(action, item, itemId, index),
    [],
  )

  /** Instant toggles — optimistic UI in the hook; don't lock the whole player. */
  function runToggle(action: () => Promise<void>, failLabel: string) {
    void action().catch((e) => {
      notify(failLabel, e instanceof Error ? e.message : 'Error')
    })
  }

  const togglePlayback = () => {
    const next = !isPlaying
    commitPlaying(next, async () => {
      try {
        if (isPlaying) await player.pause()
        else await queueApi.resume()
      } catch (e) {
        notify('Playback failed', e instanceof Error ? e.message : 'Error')
        throw e
      }
    })
  }

  const toggleMute = () => {
    commitMuted(!isMuted, async () => {
      try {
        await (groupVolume ? groupVolume.toggleMute() : player.toggleMute())
      } catch (e) {
        notify('Mute failed', e instanceof Error ? e.message : 'Error')
        throw e
      }
    })
  }

  function toggleEndless(next = !endlessMixEnabled) {
    if (next === endlessMixEnabled) return
    runToggle(async () => {
      await queueApi.setEndlessMix(next)
      notify(
        next ? 'Endless Mix on' : 'Endless Mix off',
        next
          ? 'Similar songs will play when the queue ends'
          : 'Music will stop when the queue ends',
      )
    }, 'Endless Mix failed')
  }

  function toggleCrossfade(next = !crossfadeEnabled) {
    if (next === crossfadeEnabled) return
    runToggle(async () => {
      await queueApi.setCrossfade(next)
      notify(
        next ? 'Crossfade on' : 'Crossfade off',
        next ? 'Tracks blend into each other' : 'Tracks change cleanly',
      )
    }, 'Crossfade failed')
  }

  return (
    <div
      className={cn(
        'grid grid-cols-[minmax(0,1fr)] gap-5',
        showPlayer && 'flex h-full min-h-0 flex-col',
      )}
    >
      {endlessToggle ? (
        <div className="overflow-hidden rounded-card border-ui border-border-subtle bg-surface shadow-card modern:border-transparent">
          <ToggleRow
            icon={Radio}
            title="Endless Mix"
            caption={
              !hasNowPlaying && !endlessMixEnabled
                ? 'Play something to turn this on'
                : 'Adds similar songs when the queue ends'
            }
            checked={endlessMixEnabled}
            disabled={unavailable || (!hasNowPlaying && !endlessMixEnabled)}
            onCheckedChange={toggleEndless}
          />
          <ToggleRow
            icon={AudioLines}
            title="Crossfade"
            caption="Blend the end of one track into the next"
            checked={crossfadeEnabled}
            disabled={unavailable}
            onCheckedChange={toggleCrossfade}
          />
        </div>
      ) : null}

      {error ? (
        <div className="rounded-control border border-danger/30 bg-danger/10 px-3 py-2 text-sm text-danger">
          {error.message}{' '}
          <button type="button" className="underline" onClick={() => void refresh()}>
            Retry
          </button>
        </div>
      ) : null}

      {loading && showPlayer && !hasNowPlaying ? <PlayerSkeleton /> : null}

      {loading && showQueue && upNext.length === 0 ? <QueueSkeleton /> : null}

      {!loading && (showQueue ? upNext.length === 0 : !hasNowPlaying) ? (
        <div className="rounded-card border-ui border-dashed border-border-subtle px-4 py-10 text-center">
          <ListMusic className="mx-auto size-7 text-ink-faint" />
          <p className="mt-3 text-sm font-medium text-ink">
            {showQueue ? 'Nothing queued' : 'Nothing playing'}
          </p>
          <p className="mt-1 text-[0.8125rem] text-ink-muted">
            {showQueue
              ? 'Songs you add from Search show up here.'
              : 'Find a song, artist or playlist to start.'}
          </p>
          {onSearch && showPlayer ? (
            <Button variant="accent" className="mt-5" onClick={onSearch}>
              <Search className="size-[18px]" aria-hidden />
              Search music
            </Button>
          ) : null}
        </div>
      ) : null}

      {showPlayer && hasNowPlaying ? (
        <section
          className={cn(
            'flex min-h-0 flex-1 flex-col justify-center gap-4',
            // Portrait tablet: artwork on the left, everything else beside it.
            '@xl:portrait:grid @xl:portrait:grid-cols-[minmax(10rem,15rem)_minmax(0,1fr)] @xl:portrait:content-center @xl:portrait:gap-x-8 @xl:portrait:gap-y-3',
          )}
          aria-label="Now playing"
        >
          <div className="flex min-h-0 shrink flex-col gap-4 @xl:portrait:contents">
            {/* The artwork takes whatever height is left, so the player always fits. */}
            <div className="grid aspect-square min-h-0 w-full shrink place-items-center [container-type:size] @xl:portrait:col-start-1 @xl:portrait:row-span-4 @xl:portrait:row-start-1 @xl:portrait:self-center">
              <div className="size-[calc(min(100cqw,100cqh)-12px)]">
                <MediaArt sources={currentArtSources} label="Now playing artwork" size="hero" />
              </div>
            </div>

            <div className="flex items-end justify-between gap-3">
              <div className="min-w-0">
                <p className="text-display truncate pb-0.5 text-[1.625rem] leading-[1.2] text-ink">
                  {currentTitle ?? 'Unknown track'}
                </p>
                {currentArtist ? (
                  <p className="mt-0.5 truncate text-[0.9375rem] text-ink-muted">{currentArtist}</p>
                ) : null}
              </div>
              {ensuring ? (
                <Loader2
                  className="m-3 size-5 shrink-0 animate-spin text-ink-faint"
                  aria-label="Connecting to Music Assistant"
                />
              ) : null}
            </div>
          </div>

          <PlaybackProgress
            player={player}
            duration={duration}
            playing={isPlaying}
            disabled={unavailable}
          />

          <div className="flex items-center justify-between px-1">
            <button
              type="button"
              className={cn(
                'grid size-11 place-items-center rounded-pill text-ink-muted transition-ui hover:text-ink',
                shuffle && 'bg-accent-soft text-ink',
              )}
              disabled={unavailable}
              aria-label={shuffle ? 'Disable shuffle' : 'Enable shuffle'}
              aria-pressed={shuffle}
              onClick={() => runToggle(() => queueApi.setShuffle(!shuffle), 'Shuffle failed')}
            >
              <Shuffle className="size-[18px]" />
            </button>
            <button
              type="button"
              className="grid size-14 place-items-center rounded-pill text-ink disabled:opacity-40"
              disabled={unavailable || skipping === 'prev'}
              aria-label="Previous"
              aria-busy={skipping === 'prev'}
              onClick={() => void handleSkip('prev')}
            >
              {skipping === 'prev' ? (
                <Loader2 className="size-6 animate-spin" />
              ) : (
                <SkipBack className="size-6 fill-current" />
              )}
            </button>
            <button
              type="button"
              className="press grid size-[4.5rem] place-items-center rounded-pill bg-accent text-on-accent disabled:opacity-40 @xl:size-19"
              disabled={unavailable}
              aria-label={isPlaying ? 'Pause' : 'Play'}
              onClick={togglePlayback}
            >
              {isPlaying ? (
                <Pause className="size-7 fill-current" />
              ) : (
                <Play className="size-7 fill-current" />
              )}
            </button>
            <button
              type="button"
              className="grid size-14 place-items-center rounded-pill text-ink disabled:opacity-40"
              disabled={unavailable || skipping === 'next'}
              aria-label="Next"
              aria-busy={skipping === 'next'}
              onClick={() => void handleSkip('next')}
            >
              {skipping === 'next' ? (
                <Loader2 className="size-6 animate-spin" />
              ) : (
                <SkipForward className="size-6 fill-current" />
              )}
            </button>
            <button
              type="button"
              className={cn(
                'grid size-11 place-items-center rounded-pill text-ink-muted transition-ui hover:text-ink',
                repeat !== 'off' && 'bg-accent-soft text-ink',
              )}
              disabled={unavailable}
              aria-label={repeatModeLabel(repeat)}
              aria-pressed={repeat !== 'off'}
              onClick={() =>
                runToggle(() => queueApi.setRepeat(nextRepeatMode(repeat)), 'Repeat failed')
              }
            >
              {repeat === 'one' ? (
                <Repeat1 className="size-[18px]" />
              ) : (
                <Repeat className="size-[18px]" />
              )}
            </button>
          </div>

          {showPlayer ? (
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="grid size-11 shrink-0 place-items-center rounded-pill text-ink-muted transition-ui hover:text-ink"
                disabled={unavailable}
                aria-label={isMuted ? 'Unmute' : 'Mute'}
                aria-pressed={isMuted}
                onClick={toggleMute}
              >
                {isMuted ? <VolumeX className="size-5" /> : <Volume1 className="size-5" />}
              </button>
              <Slider
                size="thin"
                className="min-w-0 flex-1"
                aria-label="Volume"
                min={0}
                max={100}
                step={1}
                disabled={unavailable}
                value={volume}
                onValueChange={(value) => {
                  setVolume(Array.isArray(value) ? value[0] : value)
                }}
                onValueCommitted={(value) => {
                  const next = Array.isArray(value) ? value[0] : value
                  setVolume(next)
                  void (groupVolume ? groupVolume.set(next) : player.setVolume(next / 100)).catch(
                    (e) => notify('Volume failed', e instanceof Error ? e.message : 'Error'),
                  )
                }}
              />
              <Volume2 className="mx-3 size-5 shrink-0 text-ink-faint" aria-hidden />
            </div>
          ) : null}
        </section>
      ) : null}

      {showQueue && upNext.length > 0 ? (
        <div className="min-w-0 space-y-2.5">
          <div className="flex items-end justify-between gap-2">
            <div>
              <h3
                className={cn(
                  heading ? 'block' : 'sr-only',
                  'text-ink modern:text-[0.8125rem] modern:font-semibold modern:text-ink-muted glass:text-base glass:font-semibold glass:text-ink',
                )}
              >
                Up next
              </h3>
              <p className="flex items-center gap-1.5 text-[0.8125rem] text-ink-muted">
                <span>
                  {totalUpNext} {totalUpNext === 1 ? 'track' : 'tracks'}
                  {fullyLoaded && upNextDuration > 0 ? ` · ${formatDuration(upNextDuration)}` : ''}
                  {endlessMixEnabled ? ' · Endless Mix on' : ''}
                  {crossfadeEnabled ? ' · Crossfade on' : ''}
                </span>
                {fetching && !loading ? (
                  <Loader2 className="size-3 animate-spin text-ink-faint" aria-label="Refreshing" />
                ) : null}
              </p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              className={confirmClear ? 'text-danger' : 'text-ink-muted'}
              disabled={unavailable || busy !== null || !items.length}
              onClick={() => {
                if (!confirmClear) {
                  setConfirmClear(true)
                  return
                }
                setConfirmClear(false)
                void run('clear', () => queueApi.clear(), 'Clear failed')
              }}
            >
              {busy === 'clear' ? (
                <Loader2 className="size-3.5 animate-spin" />
              ) : (
                <Trash2 className="size-3.5" />
              )}
              {confirmClear ? 'Tap to clear all' : 'Clear queue'}
            </Button>
          </div>

          <div
            className={cn(
              'rounded-card border-ui border-border-subtle bg-surface pr-1.5 pl-3 shadow-card modern:border-transparent',
            )}
          >
            <div>
              {visibleUpNext.map(({ item, index }, rowIndex) => {
                const itemId = item.queue_item_id ?? `idx-${index}`
                return (
                  <QueueRow
                    key={item.queue_item_id ?? `q-${index}`}
                    item={item}
                    itemId={itemId}
                    index={index}
                    position={rowIndex + 1}
                    massUrl={massUrl}
                    rowBusy={busy === itemId}
                    disabled={unavailable || busy !== null}
                    canManage={canManageItems}
                    isFirstMovable={currentIndex == null ? index === 0 : index <= currentIndex + 1}
                    isLast={fullyLoaded && index === items.length - 1}
                    onAction={handleRowAction}
                  />
                )
              })}
            </div>
            {hiddenCount > 0 ? (
              <button
                type="button"
                className="flex min-h-12 w-full items-center justify-center gap-2 border-t border-border-subtle text-sm font-semibold text-ink-muted transition-ui hover:text-ink"
                disabled={fetching && visibleCount >= upNext.length}
                onClick={handleShowMore}
              >
                {fetching && visibleCount >= upNext.length ? (
                  <Loader2 className="size-4 animate-spin" />
                ) : null}
                Show more ({hiddenCount} left)
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  )
}
