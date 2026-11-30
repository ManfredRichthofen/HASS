import { readHaAuth } from '#/lib/haAuthStorage'

export interface MediaSearchItem {
  title: string
  media_class: string
  media_content_type: string
  media_content_id: string
  can_play?: boolean
  can_expand?: boolean
  thumbnail?: string | null
  /** "Artist · Album" for tracks, "Artist" for albums (Music Assistant search only). */
  subtitle?: string | null
  children?: MediaSearchItem[]
}

type ResultBucket = { version?: number; result?: MediaSearchItem[] }

export interface MediaSearchResponse {
  context?: unknown
  response?: Record<string, ResultBucket>
  service_response?: Record<string, ResultBucket>
}

export type EnqueueMode = 'play' | 'replace' | 'next' | 'replace_next' | 'add'

/** MA's own API sends image objects; HA's `music_assistant.get_queue` sends plain URLs. */
export type QueueImageValue = QueueImage | string | null

export interface QueueMediaArtist {
  name?: string
  image?: QueueImageValue
  metadata?: { images?: QueueImage[] }
}

export interface QueueMediaItem {
  name?: string
  uri?: string
  media_type?: string
  artists?: QueueMediaArtist[]
  album?:
    | QueueMediaItem
    | { name?: string; image?: QueueImageValue; metadata?: { images?: QueueImage[] } }
    | string
    | null
  image?: QueueImageValue
  metadata?: { images?: QueueImage[] }
}

export interface QueueImage {
  type?: string
  path?: string | null
  url?: string | null
  provider?: string
  remotely_accessible?: boolean
  /** Opaque id for `/imageproxy/<proxy_id>` (MA schema ≥ 31). */
  proxy_id?: string | null
}

export interface QueueItem {
  queue_item_id?: string
  name?: string
  duration?: number | null
  index?: number
  available?: boolean
  image?: QueueImageValue
  media_item?: QueueMediaItem | null
  streamdetails?: {
    stream_metadata?: { image_url?: string | null }
  } | null
  /** Some HA builds surface a discart_image URL. */
  discart_image?: string | null
  /** Flat fields from `mass_queue.get_queue_items`. */
  media_title?: string | null
  media_artist?: string | null
  media_image?: string | null
  local_image_encoded?: string | null
}

export interface MusicQueue {
  queue_id?: string
  display_name?: string
  active?: boolean
  items: number
  shuffle_enabled: boolean
  repeat_mode: string
  crossfade_enabled?: boolean
  autoplay_enabled?: boolean
  /** MA “Don’t stop the music” — fills similar tracks near end of queue. */
  dont_stop_the_music_enabled?: boolean
  current_index: number | null
  elapsed_time: number
  state?: string
  current_item: QueueItem | null
  next_item: QueueItem | null
}

type QueueResponseMap = Record<string, MusicQueue | { queue?: MusicQueue }>

export interface QueueServiceResponse {
  response?: QueueResponseMap
  service_response?: QueueResponseMap
}

export const mediaClassFilters = [
  { id: 'all', label: 'All' },
  { id: 'track', label: 'Tracks' },
  { id: 'album', label: 'Albums' },
  { id: 'artist', label: 'Artists' },
  { id: 'playlist', label: 'Playlists' },
  { id: 'radio', label: 'Radio' },
] as const

export const repeatModes = ['off', 'all', 'one'] as const
export type RepeatMode = (typeof repeatModes)[number]

export function parseSearchResults(response: unknown, entityId: string): MediaSearchItem[] {
  const data = response as MediaSearchResponse
  const map = data?.response ?? data?.service_response ?? {}
  const bucket = map[entityId] ?? map[Object.keys(map)[0] ?? '']
  const results = bucket?.result
  return Array.isArray(results) ? results : []
}

type MassSearchArtist = { name?: string }

type MassSearchItem = {
  media_type?: string
  uri?: string
  name?: string
  version?: string
  image?: string | { path?: string | null; url?: string | null } | null
  artists?: MassSearchArtist[]
  album?: { name?: string } | null
}

const massSearchBuckets = [
  { key: 'tracks', mediaClass: 'track' },
  { key: 'albums', mediaClass: 'album' },
  { key: 'artists', mediaClass: 'artist' },
  { key: 'playlists', mediaClass: 'playlist' },
  { key: 'radio', mediaClass: 'radio' },
] as const

const massSearchImage = (image: MassSearchItem['image']) => {
  if (!image) return null
  if (typeof image === 'string') return image
  return image.url ?? image.path ?? null
}

const massSearchSubtitle = (item: MassSearchItem, mediaClass: string) => {
  const artists = (item.artists ?? [])
    .map((artist) => artist.name?.trim())
    .filter(Boolean)
    .join(', ')
  if (mediaClass === 'track') {
    return [artists, item.album?.name?.trim()].filter(Boolean).join(' · ') || null
  }
  if (mediaClass === 'album') return artists || null
  return null
}

/** Parse `music_assistant.search` (grouped by media type) into flat search items. */
export function parseMassSearchResults(response: unknown): MediaSearchItem[] {
  if (!response || typeof response !== 'object') return []
  const wrapped = response as {
    response?: Record<string, unknown>
    service_response?: Record<string, unknown>
  }
  const data = (wrapped.response ?? wrapped.service_response ?? response) as Record<string, unknown>

  // The same song, album or artist usually comes back once per connected provider
  // (Spotify, Deezer, …) under different URIs. Keep the first and borrow its artwork
  // from a later copy when it has none.
  const seen = new Map<string, MediaSearchItem>()
  for (const { key, mediaClass } of massSearchBuckets) {
    const bucket = data[key]
    if (!Array.isArray(bucket)) continue
    for (const raw of bucket as MassSearchItem[]) {
      if (!raw?.uri || !raw.name) continue
      const title = raw.version ? `${raw.name} (${raw.version})` : raw.name
      const item: MediaSearchItem = {
        title,
        media_class: mediaClass,
        media_content_type: raw.media_type ?? mediaClass,
        media_content_id: raw.uri,
        can_play: true,
        thumbnail: massSearchImage(raw.image),
        subtitle: massSearchSubtitle(raw, mediaClass),
      }
      const dedupeKey = `${mediaClass}|${normalizeForDedupe(title)}|${normalizeForDedupe(item.subtitle ?? '')}`
      const existing = seen.get(dedupeKey)
      if (!existing) seen.set(dedupeKey, item)
      else if (!existing.thumbnail && item.thumbnail) existing.thumbnail = item.thumbnail
    }
  }
  return [...seen.values()]
}

const normalizeForDedupe = (value: string) => value.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '')

export function parseQueueResponse(response: unknown, entityId: string): MusicQueue | null {
  const data = response as QueueServiceResponse | QueueResponseMap | MusicQueue
  if (!data || typeof data !== 'object') return null

  const map =
    'response' in data || 'service_response' in data
      ? ((data as QueueServiceResponse).response ??
        (data as QueueServiceResponse).service_response ??
        {})
      : (data as QueueResponseMap)

  const raw = map[entityId] ?? map[Object.keys(map)[0] ?? '']
  if (!raw || typeof raw !== 'object') {
    // Bare queue object (some call paths return it directly).
    if ('current_item' in data || 'items' in data) return normalizeQueue(data as MusicQueue)
    return null
  }

  const nested = 'queue' in raw && raw.queue ? raw.queue : (raw as MusicQueue)
  return normalizeQueue(nested)
}

export function normalizeQueue(raw: MusicQueue): MusicQueue {
  return {
    queue_id: raw.queue_id,
    display_name: raw.display_name,
    active: raw.active,
    items: typeof raw.items === 'number' ? raw.items : 0,
    shuffle_enabled: Boolean(raw.shuffle_enabled),
    repeat_mode: typeof raw.repeat_mode === 'string' ? raw.repeat_mode : 'off',
    crossfade_enabled: Boolean(raw.crossfade_enabled),
    // Undefined when the source does not report it, so callers can fall back
    // from autoplay (newer MA) to Don't Stop the Music (older MA).
    autoplay_enabled: typeof raw.autoplay_enabled === 'boolean' ? raw.autoplay_enabled : undefined,
    dont_stop_the_music_enabled:
      typeof raw.dont_stop_the_music_enabled === 'boolean'
        ? raw.dont_stop_the_music_enabled
        : undefined,
    current_index: typeof raw.current_index === 'number' ? raw.current_index : null,
    elapsed_time: typeof raw.elapsed_time === 'number' ? raw.elapsed_time : 0,
    state: raw.state,
    current_item: raw.current_item ?? null,
    next_item: raw.next_item ?? null,
  }
}

/**
 * HA's `music_assistant.get_queue` only returns current + next (items is a count).
 * Build a short preview list so the UI works with HA login alone.
 */
export function queueItemsFromHaSummary(queue: MusicQueue | null | undefined): QueueItem[] {
  if (!queue) return []
  const items: QueueItem[] = []
  if (queue.current_item) {
    items.push({
      ...queue.current_item,
      index: queue.current_index ?? queue.current_item.index ?? 0,
    })
  }
  if (queue.next_item) {
    const nextIndex =
      queue.next_item.index ??
      (typeof queue.current_index === 'number' ? queue.current_index + 1 : items.length)
    items.push({ ...queue.next_item, index: nextIndex })
  }
  return items
}

export function mediaClassLabel(mediaClass: string) {
  return mediaClass.replace(/_/g, ' ')
}

export function queueItemTitle(item: QueueItem | null | undefined) {
  if (!item) return null
  const flatTitle = item.media_title?.trim()
  if (flatTitle) return flatTitle
  const mediaName = item.media_item?.name?.trim()
  if (mediaName) return mediaName
  const name = item.name?.trim()
  if (!name) return null
  // MA often stores "Artist - Track" on the queue item name.
  const split = name.split(' - ')
  if (split.length >= 2) return split.slice(1).join(' - ').trim() || name
  return name
}

export function queueItemArtist(item: QueueItem | null | undefined) {
  if (!item) return null
  const flatArtist = item.media_artist?.trim()
  if (flatArtist) return flatArtist
  const artists = item.media_item?.artists
  if (Array.isArray(artists) && artists.length > 0) {
    const names = artists.map((a) => a.name?.trim()).filter(Boolean)
    if (names.length) return names.join(', ')
  }
  const name = item.name?.trim()
  if (!name) return null
  const split = name.split(' - ')
  if (split.length >= 2) return split[0]?.trim() || null
  return null
}

const IMAGEPROXY_SIZES = [80, 160, 256, 512, 1024] as const

function normalizeProxySize(size?: number) {
  if (!size || size <= 0) return 0
  for (const allowed of IMAGEPROXY_SIZES) {
    if (size <= allowed) return allowed
  }
  return IMAGEPROXY_SIZES[IMAGEPROXY_SIZES.length - 1]
}

function trimBase(url: string) {
  return url.replace(/\/+$/, '')
}

function pageProtocol() {
  if (typeof window === 'undefined') return 'https'
  return window.location.protocol.replace(':', '')
}

function isMixedContent(url: string) {
  try {
    const protocol = new URL(url).protocol.replace(':', '')
    return protocol === 'http' && pageProtocol() === 'https'
  } catch {
    return false
  }
}

/** Append HA access token for `<img>` / `<video>` (browser cannot send Authorization). */
function withHaAuth(url: string) {
  const token = readHaAuth()?.access_token
  if (!token || !url) return url
  if (/[?&]auth=/.test(url)) return url
  const sep = url.includes('?') ? '&' : '?'
  return `${url}${sep}auth=${encodeURIComponent(token)}`
}

function isHaOriginUrl(url: string, haBaseUrl?: string | null) {
  if (!haBaseUrl) return false
  try {
    return new URL(url).origin === new URL(haBaseUrl).origin
  } catch {
    return false
  }
}

/**
 * Resolve HA `entity_picture` / search thumbnails (often `/api/media_player_proxy/...`)
 * against the HA base URL and attach the access token for browser media loads.
 */
export function resolveHaMediaUrl(path: string | null | undefined, haBaseUrl?: string | null) {
  if (!path) return null
  if (path.startsWith('data:')) return path
  if (path.startsWith('http://') || path.startsWith('https://')) {
    if (isMixedContent(path)) return null
    return isHaOriginUrl(path, haBaseUrl) ? withHaAuth(path) : path
  }
  if (!haBaseUrl) return path.startsWith('/') ? path : null
  const absolute = `${trimBase(haBaseUrl)}${path.startsWith('/') ? path : `/${path}`}`
  if (isMixedContent(absolute)) return null
  return withHaAuth(absolute)
}

/**
 * Artwork candidates from a HA media_player's attributes: the proxied
 * `entity_picture_local` first (always same-origin + signed), then `entity_picture`.
 */
export function playerArtSources(attributes: object | null | undefined, haBaseUrl?: string | null) {
  const attrs = (attributes ?? {}) as Record<string, unknown>
  const out: string[] = []
  for (const key of ['entity_picture_local', 'entity_picture']) {
    const value = attrs[key]
    if (typeof value !== 'string' || !value) continue
    const url = resolveHaMediaUrl(value, haBaseUrl)
    if (url && !out.includes(url)) out.push(url)
  }
  return out
}

/** Absolutize a path against a base URL (MA imageproxy, CDN paths, etc.). */
export function resolveAgainstBase(path: string | null | undefined, baseUrl?: string | null) {
  if (!path) return null
  return absoluteAgainst(path, baseUrl)
}

/**
 * Resolve a search/result thumbnail: HA media proxy (+ auth), else MA base for
 * relative / imageproxy paths, else absolute CDN URLs.
 */
export function resolveMediaThumbnail(
  thumbnail: string | null | undefined,
  haBaseUrl?: string | null,
  massBaseUrl?: string | null,
) {
  if (!thumbnail) return null
  if (thumbnail.startsWith('data:')) return thumbnail

  const looksLikeMassProxy =
    thumbnail.includes('/imageproxy') ||
    thumbnail.startsWith('imageproxy') ||
    thumbnail.startsWith('/imageproxy')

  if (looksLikeMassProxy) {
    return absoluteAgainst(thumbnail, massBaseUrl)
  }

  // Absolute non-HA URLs (CDN) — leave alone; HA-origin gets auth via resolveHaMediaUrl.
  if (thumbnail.startsWith('http://') || thumbnail.startsWith('https://')) {
    return resolveHaMediaUrl(thumbnail, haBaseUrl)
  }

  // Relative HA media paths (`/api/media_player_proxy/...`, `/api/...`)
  if (thumbnail.startsWith('/api/') || thumbnail.includes('media_player_proxy')) {
    return resolveHaMediaUrl(thumbnail, haBaseUrl)
  }

  // Prefer HA when we have a base; otherwise try MA for other relative paths.
  const haResolved = resolveHaMediaUrl(thumbnail, haBaseUrl)
  if (haResolved && (haResolved.startsWith('http://') || haResolved.startsWith('https://'))) {
    return haResolved
  }
  return absoluteAgainst(thumbnail, massBaseUrl) ?? haResolved
}

/**
 * Find the best artwork object on a queue item — mirrors Music Assistant frontend
 * (`getMediaItemImage`): stream art → queue image → media item → album → metadata → artists.
 */
export function findQueueItemImage(
  item: QueueItem | QueueMediaItem | QueueMediaArtist | null | undefined,
  imageType: 'thumb' | 'landscape' = 'thumb',
): QueueImage | null {
  if (!item || typeof item !== 'object') return null

  // QueueItem live radio/stream art
  if ('streamdetails' in item) {
    const live = item.streamdetails?.stream_metadata?.image_url
    if (typeof live === 'string' && live) {
      return {
        type: 'thumb',
        path: live,
        provider: 'builtin',
        remotely_accessible: true,
      }
    }
  }

  // Nested media_item on a QueueItem
  if ('media_item' in item && item.media_item) {
    const nested = findQueueItemImage(item.media_item, imageType)
    if (nested) return nested
  }

  // Direct image matching type
  const direct = 'image' in item ? toQueueImage(item.image) : null
  if (direct) {
    const type = (direct.type ?? 'thumb').toLowerCase()
    if (type === imageType || (!direct.type && imageType === 'thumb')) {
      return direct
    }
  }

  // Prefer album art for tracks
  if ('album' in item && item.album && typeof item.album === 'object') {
    const albumImage = findQueueItemImage(item.album as QueueMediaItem, imageType)
    if (albumImage) return albumImage
  }

  // metadata.images[]
  if ('metadata' in item && item.metadata?.images) {
    for (const img of item.metadata.images) {
      if (!isUsableImage(img)) continue
      const type = (img.type ?? 'thumb').toLowerCase()
      if (type === imageType) return img
    }
  }

  // Artist fallback
  if ('artists' in item && Array.isArray(item.artists)) {
    for (const artist of item.artists) {
      const artistImage = findQueueItemImage(artist, imageType)
      if (artistImage) return artistImage
    }
  }

  // Landscape fallback from thumb request
  if (imageType === 'thumb') {
    return findQueueItemImage(item, 'landscape')
  }

  // Last resort: any direct image regardless of type
  return direct
}

function isUsableImage(image: QueueImage | null | undefined): image is QueueImage {
  if (!image) return false
  return Boolean(image.proxy_id || image.path || image.url)
}

/** An image field as a QueueImage: a bare URL string becomes a remotely accessible thumb. */
export function toQueueImage(value: QueueImageValue | undefined): QueueImage | null {
  if (typeof value === 'string') {
    const path = value.trim()
    if (!path) return null
    return {
      type: 'thumb',
      path,
      remotely_accessible: /^(https?:|data:)/.test(path),
    }
  }
  return isUsableImage(value) ? value : null
}

/**
 * Streaming CDNs whose cover URLs carry their size, with the square sizes each serves.
 * Tidal's list is the set every image kind shares (album 80–1280, artist 160–750,
 * playlist 160–1080), so a resized artist or playlist URL never 404s.
 */
const SIZED_ART_CDNS = [
  {
    pattern: /^(https:\/\/resources\.tidal\.com\/images\/[^?#]+\/)(\d+)x(\d+)(\.jpg)$/,
    sizes: [160, 320, 750],
  },
  {
    pattern: /^(https:\/\/[^/]*dzcdn\.net\/images\/[^/]+\/[^/]+\/)(\d+)x(\d+)(-[^/]*)$/,
    sizes: [120, 250, 500, 1000],
  },
] as const

/**
 * Ask the CDN for artwork near the size it is drawn at. Music Assistant hands out
 * 750px Tidal and 500px Deezer covers everywhere, including 48px queue rows.
 */
export function sizedArtUrl(url: string | null | undefined, size: number) {
  if (!url) return url ?? null
  for (const { pattern, sizes } of SIZED_ART_CDNS) {
    const match = pattern.exec(url)
    if (!match) continue
    // A little under is fine: 512 asks for a 500 cover, not the 1000 one.
    const target = sizes.find((allowed) => size * 0.95 <= allowed) ?? sizes[sizes.length - 1]
    return `${match[1]}${target}x${target}${match[4]}`
  }
  return url
}

/**
 * Order artwork candidates so the ones most likely to load come first. Plain-http URLs
 * are usually the Music Assistant server on the LAN: away from home they hang until the
 * browser gives up, so they go last.
 */
export function orderArtCandidates(candidates: string[]) {
  const insecure = (url: string) => url.startsWith('http://')
  return [...candidates.filter((url) => !insecure(url)), ...candidates.filter(insecure)]
}

/** Build a browser-loadable URL for a MediaItemImage / QueueImage. */
export function mediaImageUrl(
  image: QueueImage | null | undefined,
  massBaseUrl?: string | null,
  size = 160,
): string | null {
  if (!image) return null
  if (image.path?.startsWith('data:')) return image.path

  const normalizedSize = normalizeProxySize(size)

  // Prefer sized imageproxy when proxy_id is available (before raw url short-circuit).
  if (image.proxy_id && massBaseUrl) {
    const base = trimBase(massBaseUrl)
    const url = normalizedSize
      ? `${base}/imageproxy/${image.proxy_id}?size=${normalizedSize}`
      : `${base}/imageproxy/${image.proxy_id}`
    return isMixedContent(url) ? null : url
  }

  if (typeof image.url === 'string' && image.url) {
    return absoluteAgainst(image.url, massBaseUrl)
  }
  if (!image.path) return null

  // Remotely accessible direct URL (Spotify CDN, etc.)
  if (image.remotely_accessible && image.path) {
    return absoluteAgainst(image.path, massBaseUrl)
  }

  // Legacy query-string proxy (older MA servers still accept this)
  if (massBaseUrl && image.provider && image.path) {
    const base = trimBase(massBaseUrl)
    const params = new URLSearchParams({
      provider: image.provider,
      path: image.path,
      size: String(normalizedSize || 160),
    })
    const url = `${base}/imageproxy?${params.toString()}`
    return isMixedContent(url) ? null : url
  }

  return absoluteAgainst(image.path, massBaseUrl)
}

function absoluteAgainst(path: string, baseUrl?: string | null) {
  if (path.startsWith('data:')) return path
  if (path.startsWith('http://') || path.startsWith('https://')) {
    return isMixedContent(path) ? null : path
  }
  if (!baseUrl) return path.startsWith('/') ? path : null
  const absolute = `${trimBase(baseUrl)}${path.startsWith('/') ? path : `/${path}`}`
  return isMixedContent(absolute) ? null : absolute
}

export function queueItemImage(
  item: QueueItem | null | undefined,
  massBaseUrl?: string | null,
  size = 160,
) {
  if (!item) return null
  if (typeof item.local_image_encoded === 'string' && item.local_image_encoded) {
    return item.local_image_encoded
  }
  if (typeof item.media_image === 'string' && item.media_image) {
    return sizedArtUrl(absoluteAgainst(item.media_image, massBaseUrl), size)
  }
  if (typeof item.discart_image === 'string' && item.discart_image) {
    return sizedArtUrl(absoluteAgainst(item.discart_image, massBaseUrl), size)
  }
  const image = findQueueItemImage(item)
  return sizedArtUrl(mediaImageUrl(image, massBaseUrl, size), size)
}

export function formatDuration(seconds: number | null | undefined) {
  if (seconds == null || !Number.isFinite(seconds) || seconds < 0) return '0:00'
  const total = Math.floor(seconds)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${s.toString().padStart(2, '0')}`
}

export function nextRepeatMode(current: string | null | undefined): RepeatMode {
  const normalized = (current ?? 'off').toLowerCase()
  const index = repeatModes.indexOf(normalized as RepeatMode)
  const next = repeatModes[(index + 1) % repeatModes.length]
  return next ?? 'off'
}

export function repeatModeLabel(mode: string | null | undefined) {
  switch ((mode ?? 'off').toLowerCase()) {
    case 'all':
      return 'Repeat all'
    case 'one':
      return 'Repeat one'
    default:
      return 'Repeat off'
  }
}
