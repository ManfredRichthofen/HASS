import { useEntityGroup, useServiceCall } from 'hass-react'
import { Armchair, Clapperboard, LightbulbOff, type LucideIcon, Sunrise } from 'lucide-react'
import { useMemo, useState } from 'react'
import { notify } from '#/components/ui/toast'
import { entities, isRoomLight } from '#/config/dashboard'
import { useScrollSafePress } from '#/hooks/useScrollSafePress'
import { cn } from '#/lib/cn'
import { m, snappy, tap } from '#/lib/motion'
import { activeSceneId, type LightSnapshot, sceneLightIds } from '#/lib/sceneMatch'

const icons: Record<string, LucideIcon> = {
  daylight: Sunrise,
  relax: Armchair,
  movie: Clapperboard,
  off: LightbulbOff,
}

type LightScene = (typeof entities.lightScenes)[number]

function SceneCard({
  scene,
  selected,
  pending,
  onRun,
}: {
  scene: LightScene
  selected: boolean
  pending: boolean
  onRun: (scene: LightScene) => void
}) {
  const Icon = icons[scene.id] ?? Sunrise
  const press = useScrollSafePress(() => onRun(scene))

  return (
    <m.button
      type="button"
      aria-pressed={selected}
      aria-busy={pending}
      disabled={pending}
      aria-label={scene.label}
      {...press}
      whileTap={tap.medium}
      transition={snappy}
      className={cn(
        'flex min-h-16 min-w-0 items-center gap-3 rounded-card border-ui border-border-subtle bg-surface px-4 py-3 text-left shadow-card transition-state',
        'modern:min-h-13 modern:rounded-pill modern:border-transparent modern:py-2',
        'glass:rounded-[1.25rem]',
        selected && 'border-transparent bg-accent text-on-accent',
        pending && 'opacity-60',
      )}
    >
      <Icon
        className={cn(
          'size-5 shrink-0 modern:size-[18px]',
          selected ? 'text-on-accent' : 'text-ink-faint',
        )}
      />
      <span
        className={cn(
          'text-display block truncate text-[1.0625rem] leading-tight',
          'modern:font-sans modern:text-[0.9375rem] modern:font-semibold modern:tracking-[-0.01em]',
        )}
      >
        {scene.label}
      </span>
    </m.button>
  )
}

const offLightIds = (entities.allLightsOff as readonly string[]).filter(isRoomLight)

/**
 * Scenes as a grid of cards, all visible without scrolling (Modern: pills).
 * The selected card is whichever scene the lights are actually in right now,
 * so it clears when someone changes a light by hand and agrees across devices.
 */
export function SceneStrip({ scenes = entities.lightScenes }: { scenes?: readonly LightScene[] }) {
  const { callService } = useServiceCall()
  const [pendingId, setPendingId] = useState<string | null>(null)
  const watchedIds = useMemo(() => sceneLightIds(scenes, offLightIds), [scenes])
  const lights = useEntityGroup(watchedIds)
  const snapshots = useMemo(
    () =>
      new Map<string, LightSnapshot>(
        lights.map((l) => [
          l.entity_id,
          {
            state: l.state,
            brightness:
              typeof l.attributes.brightness === 'number' ? l.attributes.brightness : null,
          },
        ]),
      ),
    [lights],
  )
  const activeId = activeSceneId(scenes, snapshots, offLightIds)

  const runScene = (scene: LightScene) => {
    setPendingId(scene.id)
    void (async () => {
      try {
        if (scene.kind === 'lights_off') {
          await callService('light', 'turn_off', { entity_id: [...offLightIds] })
        } else if (scene.kind === 'actions') {
          for (const action of scene.actions) {
            await callService(action.domain, action.service, action.data)
          }
        }
        notify(scene.label)
      } catch (e) {
        notify('Scene failed', e instanceof Error ? e.message : 'Error')
      } finally {
        setPendingId(null)
      }
    })()
  }

  return (
    <div
      className={cn(
        // Every scene visible at once: 2×2 on phones, one row of four when
        // the page is wide but single-column, back to 2×2 beside Home's summary.
        'grid grid-cols-2 gap-2.5 @md:grid-cols-4 @xl:grid-cols-2',
      )}
    >
      {scenes.map((scene) => (
        <SceneCard
          key={scene.id}
          scene={scene}
          selected={activeId === scene.id}
          pending={pendingId === scene.id}
          onRun={runScene}
        />
      ))}
    </div>
  )
}
