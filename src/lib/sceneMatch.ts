/**
 * Decide which light scene the house is actually in, from live light states,
 * so the scene strip reflects the home rather than the last button tapped.
 */

export type SceneAction = {
  domain: string
  service: string
  data: { entity_id: string | readonly string[]; brightness_pct?: number } & Record<string, unknown>
}

export type MatchableScene =
  | { id: string; kind: 'lights_off' }
  | { id: string; kind: 'actions'; actions: readonly SceneAction[] }

export type LightSnapshot = { state: string; brightness?: number | null }

/** Brightness drift (percent points) still counted as "at" a scene level. */
export const BRIGHTNESS_TOLERANCE_PCT = 4

const gone = (s: string | undefined) => s === undefined || s === 'unavailable' || s === 'unknown'

const ids = (entity: string | readonly string[]) =>
  typeof entity === 'string' ? [entity] : [...entity]

/**
 * True when every reporting light the scene touches is in the state the scene
 * sets. Lights that are offline are ignored; a scene with nothing reporting
 * never matches.
 */
export function sceneMatches(
  scene: MatchableScene,
  lights: ReadonlyMap<string, LightSnapshot>,
  offLightIds: readonly string[],
): boolean {
  let checked = 0

  if (scene.kind === 'lights_off') {
    for (const id of offLightIds) {
      const light = lights.get(id)
      if (!light || gone(light.state)) continue
      checked++
      if (light.state !== 'off') return false
    }
    return checked > 0
  }

  for (const action of scene.actions) {
    if (action.domain !== 'light') continue
    for (const id of ids(action.data.entity_id)) {
      const light = lights.get(id)
      if (!light || gone(light.state)) continue
      checked++
      if (action.service === 'turn_off') {
        if (light.state !== 'off') return false
      } else if (action.service === 'turn_on') {
        if (light.state !== 'on') return false
        const want = action.data.brightness_pct
        if (want != null && light.brightness != null) {
          const pct = (light.brightness / 255) * 100
          if (Math.abs(pct - want) > BRIGHTNESS_TOLERANCE_PCT) return false
        }
      }
    }
  }
  return checked > 0
}

/** Every light id a set of scenes reads, for subscribing to them in one group. */
export function sceneLightIds(
  scenes: readonly MatchableScene[],
  offLightIds: readonly string[],
): string[] {
  const all = new Set<string>()
  for (const scene of scenes) {
    if (scene.kind === 'lights_off') for (const id of offLightIds) all.add(id)
    else
      for (const action of scene.actions)
        if (action.domain === 'light') for (const id of ids(action.data.entity_id)) all.add(id)
  }
  return [...all]
}

/** The first scene the house currently matches, or null. */
export function activeSceneId(
  scenes: readonly MatchableScene[],
  lights: ReadonlyMap<string, LightSnapshot>,
  offLightIds: readonly string[],
): string | null {
  return scenes.find((s) => sceneMatches(s, lights, offLightIds))?.id ?? null
}
