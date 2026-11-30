/// <reference types="bun" />
import { describe, expect, test } from 'bun:test'
import { parseMassQueueItemsResponse } from '#/lib/massQueue'
import {
  findQueueItemImage,
  orderArtCandidates,
  parseQueueResponse,
  playerArtSources,
  queueItemImage,
  sizedArtUrl,
  toQueueImage,
} from '#/lib/musicAssistant'

const cover = (hash: string, size = 500) =>
  `https://cdn-images.dzcdn.net/images/cover/${hash}/${size}x${size}-000000-80-0-0.jpg`

/** Shape of a real `music_assistant.get_queue` response (Nov 2026): images are plain URLs. */
const haGetQueue = {
  service_response: {
    'media_player.kitchen': {
      queue_id: 'wiim_uuid:FF98',
      active: true,
      items: 54,
      shuffle_enabled: false,
      repeat_mode: 'off',
      current_index: 34,
      elapsed_time: 471,
      current_item: {
        queue_item_id: 'ea44',
        name: 'Sleeping At Last - Touch',
        duration: 256,
        media_item: {
          media_type: 'track',
          uri: 'deezer://track/781379452',
          name: 'Touch',
          image: cover('a7c0'),
          artists: [{ name: 'Sleeping At Last', image: null }],
          album: { name: 'Atlas: II', image: cover('a7c0') },
        },
      },
      next_item: {
        queue_item_id: 'b57d',
        name: 'Selena Gomez/benny blanco - How Does It Feel To Be Forgotten',
        duration: 161,
        media_item: {
          name: 'How Does It Feel To Be Forgotten',
          image: null,
          artists: [{ name: 'Selena Gomez', image: null }],
          album: { name: 'I Said I Love You First', image: cover('6f9b') },
        },
      },
    },
  },
}

/** Shape of a real `mass_queue.get_queue_items` response: flat fields, CDN art. */
const massQueueItems = {
  service_response: {
    'media_player.kitchen': [
      {
        queue_item_id: 'ea44',
        media_title: 'Touch',
        media_album_name: 'Atlas: II',
        media_artist: 'Sleeping At Last',
        media_content_id: 'deezer://track/781379452',
        media_image: cover('a7c0'),
      },
    ],
  },
}

describe('now-playing artwork from HA get_queue', () => {
  const queue = parseQueueResponse(haGetQueue, 'media_player.kitchen')

  test('parses the queue', () => {
    expect(queue?.current_index).toBe(34)
    expect(queue?.current_item?.queue_item_id).toBe('ea44')
  })

  test('string image on the media item is used (was dropped before)', () => {
    expect(queueItemImage(queue?.current_item, null, 512)).toBe(cover('a7c0'))
  })

  test('falls back to the album image when the track has none', () => {
    expect(queueItemImage(queue?.next_item, null, 512)).toBe(cover('6f9b'))
  })

  test('a CDN image is not routed through a LAN Music Assistant server', () => {
    expect(queueItemImage(queue?.current_item, 'http://192.168.0.134:8095', 512)).toBe(
      cover('a7c0'),
    )
  })
})

describe('MA API image objects still work', () => {
  test('proxy_id goes through the sized imageproxy', () => {
    const image = findQueueItemImage({
      media_item: { image: { type: 'thumb', proxy_id: 'abc', path: 'x', provider: 'deezer' } },
    })
    expect(image?.proxy_id).toBe('abc')
    expect(
      queueItemImage(
        { media_item: { image: { type: 'thumb', proxy_id: 'abc' } } },
        'https://ma.example',
        160,
      ),
    ).toBe('https://ma.example/imageproxy/abc?size=160')
  })

  test('metadata.images is searched', () => {
    const image = findQueueItemImage({
      media_item: {
        metadata: { images: [{ type: 'thumb', path: cover('m'), remotely_accessible: true }] },
      },
    })
    expect(image?.path).toBe(cover('m'))
  })

  test('nothing usable gives null', () => {
    expect(queueItemImage({ media_item: { image: '', album: { image: null } } }, null)).toBeNull()
  })
})

describe('toQueueImage', () => {
  test('string becomes a remotely accessible thumb', () => {
    expect(toQueueImage(cover('a'))).toEqual({
      type: 'thumb',
      path: cover('a'),
      remotely_accessible: true,
    })
  })
  test('blank and unusable values are null', () => {
    expect(toQueueImage('  ')).toBeNull()
    expect(toQueueImage(null)).toBeNull()
    expect(toQueueImage({ type: 'thumb' })).toBeNull()
  })
})

describe('queue list artwork from mass_queue', () => {
  const items = parseMassQueueItemsResponse(massQueueItems, 'media_player.kitchen')

  test('row art asks the CDN for a thumbnail-sized cover', () => {
    expect(queueItemImage(items[0], null, 160)).toBe(cover('a7c0', 250))
  })

  test('hero art keeps the 500px cover', () => {
    expect(queueItemImage(items[0], null, 512)).toBe(cover('a7c0', 500))
  })
})

describe('sizedArtUrl', () => {
  test('rounds up to a size the CDN serves', () => {
    expect(sizedArtUrl(cover('x'), 48)).toBe(cover('x', 120))
    expect(sizedArtUrl(cover('x'), 250)).toBe(cover('x', 250))
    expect(sizedArtUrl(cover('x'), 600)).toBe(cover('x', 1000))
  })
  // Real URLs from a Tidal search through Music Assistant (Nov 2026).
  const tidalAlbum = (size: number) =>
    `https://resources.tidal.com/images/8fd3faac/6fa1/4a96/99be/833843f164be/${size}x${size}.jpg`
  const tidalPlaylist = (size: number) =>
    `https://resources.tidal.com/images/c865ca8b/9fcf/4065/8a4e/e8e97ffc5f80/${size}x${size}.jpg`

  test('Tidal: rows, cards and hero get sizes every Tidal image kind serves', () => {
    expect(sizedArtUrl(tidalAlbum(750), 160)).toBe(tidalAlbum(160))
    expect(sizedArtUrl(tidalAlbum(750), 250)).toBe(tidalAlbum(320))
    expect(sizedArtUrl(tidalAlbum(750), 512)).toBe(tidalAlbum(750))
    expect(sizedArtUrl(tidalPlaylist(1080), 250)).toBe(tidalPlaylist(320))
  })

  test('Tidal queue item art is sized for the row', () => {
    const [item] = parseMassQueueItemsResponse(
      {
        service_response: {
          'media_player.kitchen': [{ queue_item_id: 'q', media_image: tidalAlbum(750) }],
        },
      },
      'media_player.kitchen',
    )
    expect(queueItemImage(item, null, 160)).toBe(tidalAlbum(160))
  })

  test('leaves other URLs alone', () => {
    const spotify = 'https://i.scdn.co/image/ab67616d0000b273abc'
    expect(sizedArtUrl(spotify, 120)).toBe(spotify)
    expect(sizedArtUrl(null, 120)).toBeNull()
  })
})

describe('artwork candidate order', () => {
  test('LAN http sources go last, order otherwise kept', () => {
    expect(
      orderArtCandidates([
        'http://192.168.0.134:8095/imageproxy/a',
        cover('a'),
        'https://home.example/api/media_player_proxy/media_player.kitchen?token=t',
      ]),
    ).toEqual([
      cover('a'),
      'https://home.example/api/media_player_proxy/media_player.kitchen?token=t',
      'http://192.168.0.134:8095/imageproxy/a',
    ])
  })

  // No `window` under Bun, so these run as an https page (the deployed web app).
  test('player attributes on https: HA proxy kept, LAN http MA URL dropped', () => {
    const sources = playerArtSources(
      {
        entity_picture_local: '/api/media_player_proxy/media_player.kitchen?token=t&cache=c',
        entity_picture: 'http://192.168.0.134:8095/imageproxy/5c1e?size=512&fmt=jpg',
      },
      'https://home.example',
    )
    expect(sources).toEqual([
      'https://home.example/api/media_player_proxy/media_player.kitchen?token=t&cache=c',
    ])
  })

  test('sizing tolerance', () => {
    expect(sizedArtUrl(cover('x'), 160)).toBe(cover('x', 250))
    expect(sizedArtUrl(cover('x'), 512)).toBe(cover('x', 500))
  })
})
