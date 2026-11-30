/// <reference types="bun" />
import { describe, expect, test } from 'bun:test'
import {
  activeSceneId,
  type LightSnapshot,
  type MatchableScene,
  sceneLightIds,
  sceneMatches,
} from './sceneMatch'

const relax: MatchableScene = {
  id: 'relax',
  kind: 'actions',
  actions: [
    { domain: 'light', service: 'turn_on', data: { entity_id: 'light.a', brightness_pct: 35 } },
    { domain: 'light', service: 'turn_off', data: { entity_id: ['light.b'] } },
  ],
}
const off: MatchableScene = { id: 'off', kind: 'lights_off' }
const watched = ['light.a', 'light.b']

const map = (entries: Record<string, LightSnapshot>) => new Map(Object.entries(entries))

describe('sceneMatches', () => {
  test('matches when states and brightness agree', () => {
    const lights = map({ 'light.a': { state: 'on', brightness: 89 }, 'light.b': { state: 'off' } })
    expect(sceneMatches(relax, lights, watched)).toBe(true)
  })

  test('fails when brightness is outside tolerance', () => {
    const lights = map({ 'light.a': { state: 'on', brightness: 200 }, 'light.b': { state: 'off' } })
    expect(sceneMatches(relax, lights, watched)).toBe(false)
  })

  test('fails when a light the scene turns off is on', () => {
    const lights = map({ 'light.a': { state: 'on', brightness: 89 }, 'light.b': { state: 'on' } })
    expect(sceneMatches(relax, lights, watched)).toBe(false)
  })

  test('ignores offline lights but needs at least one reporting', () => {
    expect(
      sceneMatches(
        relax,
        map({ 'light.a': { state: 'on', brightness: 89 }, 'light.b': { state: 'unavailable' } }),
        watched,
      ),
    ).toBe(true)
    expect(
      sceneMatches(
        relax,
        map({ 'light.a': { state: 'unknown' }, 'light.b': { state: 'unavailable' } }),
        watched,
      ),
    ).toBe(false)
  })

  test('lights_off needs every reporting light off', () => {
    expect(
      sceneMatches(off, map({ 'light.a': { state: 'off' }, 'light.b': { state: 'off' } }), watched),
    ).toBe(true)
    expect(
      sceneMatches(off, map({ 'light.a': { state: 'on' }, 'light.b': { state: 'off' } }), watched),
    ).toBe(false)
  })
})

describe('activeSceneId / sceneLightIds', () => {
  test('returns null when nothing matches', () => {
    const lights = map({ 'light.a': { state: 'on', brightness: 255 }, 'light.b': { state: 'on' } })
    expect(activeSceneId([relax, off], lights, watched)).toBeNull()
  })

  test('collects every light id once', () => {
    expect(sceneLightIds([relax, off], ['light.b', 'light.c']).sort()).toEqual([
      'light.a',
      'light.b',
      'light.c',
    ])
  })
})
