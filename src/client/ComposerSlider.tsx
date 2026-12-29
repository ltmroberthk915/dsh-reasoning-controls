/**
 * Reasoning-effort slider for the first level of the official DSH model menu.
 * Model selection, keyboard navigation and menu placement belong to the host.
 *
 * The pointer and selection contract is adapted from HanaAyane's
 * dsh-reasoning-effort (MIT). The mosaic is drawn inside the native menu.
 *
 * The control follows DSH's own session model-selection contract: the shared
 * per-session directory supplies the current route and its adapter-owned
 * effort metadata, and selecting a level submits the complete selection the
 * same way the official list rows do, so both surfaces stay in sync.
 *
 * @module dsh-reasoning-controls/client/ComposerSlider
 */
import { createElement, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent, ReactNode } from 'react'
import type { BreKey } from './locales.js'
import { offeredEfforts, selectRefusalMessage } from './effort-memory.js'
import type {
  DirectoryCurrentLike,
  EffortLevelLike,
  ModelDirectoryLike,
  ModelDirectoryStateLike,
} from './types.js'

/** Whether the model exposes at least two effort levels (a slider is meaningful only then). */
export function sliderLevels(state: ModelDirectoryStateLike): readonly EffortLevelLike[] {
  if (state.current === null) return []
  const { provider, model, reasoningEffort } = state.current
  const efforts = offeredEfforts(state, provider, model)
  // Avoid displaying an incorrect position for a hidden or unavailable choice.
  if (reasoningEffort && !efforts.some(level => level.id === reasoningEffort)) return []
  return efforts.length >= 2 ? efforts : []
}

/** The current model of a directory snapshot. */
export function currentModelOf(state: ModelDirectoryStateLike): DirectoryCurrentLike | null {
  return state.current
}

/**
 * Level index the slider should rest at: the session's current effort when
 * the model still offers it, else the adapter default, else the middle level.
 */
export function effectiveEffortIndex(
  levels: readonly EffortLevelLike[],
  state: ModelDirectoryStateLike,
): number {
  const model = currentModelOf(state)
  const current = levels.findIndex(level => level.id === model?.reasoningEffort)
  if (current >= 0) return current
  const group = state.groups.find(candidate => candidate.id === model?.provider)
  const fallback = group?.models.find(candidate => candidate.id === model?.model)
    ?.reasoning?.defaultEffort
  const at = fallback === undefined ? -1 : levels.findIndex(level => level.id === fallback)
  if (at >= 0) return at
  return Math.floor((levels.length - 1) / 2)
}

/** Props of {@link ComposerSlider}. */
export interface ComposerSliderProps {
  /** The session's shared model directory (load + select ride the official seam). */
  directory: ModelDirectoryLike
  /** Localized copy (the plugin's bound translator). */
  t: (key: BreKey, params?: Record<string, string | number>) => string
  /** The owner blocks edits while the session is locked or a selection is pending. */
  locked?: boolean
  /** Present refusals via ModelSelect's toast, even if the menu has closed. */
  reportFailure?: (message: string) => void
  /** Return focus to the host trigger when tabbing out of the range. */
  dismiss?: () => void
}

// Prepaint the entire strip. CSS clips it at the thumb, so dragging only
// reveals the existing texture and never has to regenerate the tiles.
function drawMosaic(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  ratio: number,
): void {
  context.clearRect(0, 0, width, height)

  // The CSS fill owns the rounded clipping edge, even without canvas support.
  // Paint integer device pixels, including at fractional Windows zoom levels.
  // Keep the grain subtle so the gradient stays continuous at menu size.
  const tile = Math.max(1, Math.round(2 * ratio))
  const seconds = time / 1000
  let seed = 0x9e3779b9
  function random(): number {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  context.save()
  for (let x = 0; x < width; x += tile) {
    const wave = Math.sin(x / ratio * 0.053 - seconds * 1.15)
    for (let y = 0; y < height; y += tile) {
      const texture = random() - 0.5
      const light = Math.sin((y * 0.27 + x * 0.034) / ratio + seconds * 0.92)
      const tone = texture * 0.132 + wave * 0.018 + light * 0.021
      context.fillStyle = tone > 0 ? '#ede8ff' : '#3121ad'
      context.globalAlpha = Math.abs(tone)
      context.fillRect(x, y, tile, tile)
    }
  }

  // Place one pixel star in each column of the pattern. Keep bright cores
  // away from the track edges and leave gaps between highlights.
  seed = 70
  for (let x = 8; x < width / ratio; x += 12) {
    const px = Math.round((x + random() * 6) * ratio)
    const py = Math.round(2 * ratio + random() * Math.max(1, height - 6 * ratio))
    const size = Math.max(1, Math.round((random() > 0.43 ? 2 : 1) * ratio))
    const pulse = 0.5 + 0.5 * Math.sin(seconds * (1.2 + random() * 1.7) + random() * 6.28)
    const glow = 0.38 + 0.60 * pulse
    context.fillStyle = '#faf5ff'
    context.globalAlpha = glow
    context.fillRect(px, py, size, size)
  }
  context.restore()
}

/**
 * Render the effort slider for the current model. The draft index is
 * held locally so dragging never flickers against the store; the commit
 * travels through {@link ModelDirectoryLike.select} (optimistic, rolled back
 * on refusal).
 */
export function ComposerSlider(props: ComposerSliderProps): ReactNode {
  const { directory } = props
  const state = useSyncExternalStore(
    (notify: () => void) => directory.store.subscribe(notify),
    () => directory.store.getSnapshot(),
  )
  const levels = useMemo(() => sliderLevels(state), [state])
  if (!state.current || levels.length < 2) return null
  // Never carry a pointer gesture or a pending save into a new model's stops.
  const key = JSON.stringify([state.current.provider, state.current.model, levels.map(level => level.id)])
  return createElement(EffortSlider, { ...props, state, levels, key })
}

function effortIndex(levels: readonly EffortLevelLike[], id: string | undefined): number {
  return levels.findIndex(level => level.id === id)
}

function snapIndex(value: number, count: number): number {
  return Math.max(0, Math.min(count - 1, Math.round(value)))
}

// Pull the visible thumb toward a nearby stop. A small core keeps it steady
// through hand jitter. The smoothstep shoulder meets free travel at full speed.
// Limit the zone by the stop spacing so even dense lists have a free midpoint.
function magneticPosition(position: number, stop: number, travel: number, intervals: number): number {
  const distance = Math.abs(position - stop) * travel
  const radius = Math.min(44, 0.44 * travel / intervals)
  if (distance >= radius) return position
  const core = Math.min(5, 0.2 * radius)
  if (distance <= core) return stop
  const t = (distance - core) / (radius - core)
  return stop + (position - stop) * t * t * (3 - 2 * t)
}

// A short correction should settle in a few frames. Use the actual remaining
// distance, so the timing also works on wide tracks and sparse level lists.
function settleTime(distance: number): number {
  if (distance < 1) return 0
  return Math.min(68, Math.round(30 + 6 * Math.sqrt(distance)))
}

function EffortSlider(props: ComposerSliderProps & {
  state: ModelDirectoryStateLike
  levels: readonly EffortLevelLike[]
}): ReactNode {
  const { directory, t, state, levels } = props
  const [preview, setPreview] = useState(() => effectiveEffortIndex(levels, state))
  const [committing, setCommitting] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const committedRef = useRef('')
  const committingRef = useRef(false)
  const previewRef = useRef(preview)
  const railRef = useRef<HTMLDivElement>(null)
  const knobRef = useRef<HTMLSpanElement>(null)
  const dragRef = useRef<{ id: number; start: number; travel: number } | null>(null)
  const animate = !dragging && preview > 0
  const animateRef = useRef(animate)
  const syncMotionRef = useRef<(() => void) | null>(null)
  const locked = !!props.locked || !!state.pending || state.status === 'selecting'
  const busy = committing || locked
  const error = localError ?? state.error

  // Layout effect on purpose: the rest position IS what the thumb shows, and
  // the rollback target (`committedRef`) plus the optimistic base (`previewRef`)
  // must already match the committed level before the first input can arrive.
  // A passive effect left a window — wider under React 19's scheduler — where a
  // key/drag before the flush committed from the placeholder 0 and rolled back
  // to "off" instead of the session's level.
  useLayoutEffect(() => {
    if (committingRef.current) return
    if (dragRef.current !== null) {
      if (!locked) return
      dragRef.current = null
      setDragging(false)
    }
    const index = effectiveEffortIndex(levels, state)
    const next = levels[index]?.id ?? ''
    committedRef.current = next
    previewRef.current = index
    setPreview(index)
    setLocalError(null)
  }, [locked, levels, state])

  useLayoutEffect(() => {
    animateRef.current = animate
    syncMotionRef.current?.()
  }, [animate])

  useEffect(() => {
    const canvas = canvasRef.current
    if (canvas === null) return
    const context = canvas.getContext('2d')
    if (context === null) return

    // jsdom exposes none of these; degradation mirrors the reduced-motion
    // path (a static draw) so the component stays testable.
    const mq = typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : undefined
    let paintedAt = -Infinity
    let ratio = 1
    let frame = 0

    const resize = (): void => {
      const bounds = canvas.getBoundingClientRect()
      ratio = Math.min(window.devicePixelRatio || 1, 3)
      canvas.width = Math.max(1, Math.round(bounds.width * ratio))
      canvas.height = Math.max(1, Math.round(bounds.height * ratio))
    }

    const draw = (time: number): void => {
      drawMosaic(context, canvas.width, canvas.height, mq?.matches ? 0 : time, ratio)
      paintedAt = time
    }
    const loop = (time: number): void => {
      frame = 0
      if (mq?.matches || document.hidden || !animateRef.current) return
      if (time - paintedAt >= 1000 / 24) draw(time)
      frame = window.requestAnimationFrame(loop)
    }
    const syncMotion = (): void => {
      if (frame) window.cancelAnimationFrame(frame)
      frame = 0
      if (!mq?.matches && !document.hidden && animateRef.current
          && typeof window.requestAnimationFrame === 'function') {
        frame = window.requestAnimationFrame(loop)
      }
    }

    const redraw = (): void => {
      draw(performance.now())
      syncMotion()
    }
    let resizeObserver: ResizeObserver | undefined
    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(() => {
        resize()
        redraw()
      })
      resizeObserver.observe(canvas)
    }
    mq?.addEventListener?.('change', redraw)
    document.addEventListener('visibilitychange', syncMotion)
    syncMotionRef.current = syncMotion
    resize()
    redraw()

    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      resizeObserver?.disconnect()
      mq?.removeEventListener?.('change', redraw)
      document.removeEventListener('visibilitychange', syncMotion)
      syncMotionRef.current = null
    }
  }, [])

  const rollback = useCallback((): void => {
    const previous = committedRef.current
    previewRef.current = Math.max(0, effortIndex(levels, previous))
    dragRef.current = null
    setPreview(previewRef.current)
    setDragging(false)
  }, [levels])

  const commit = useCallback(async (raw: number): Promise<void> => {
    // A key repeat can arrive after the remote settles but before React
    // flushes setCommitting(false). Check the actual in-flight operation.
    const live = directory.store.getSnapshot()
    if (committingRef.current) return
    if (props.locked || live.pending || live.status === 'selecting') {
      rollback()
      return
    }
    const index = snapIndex(raw, levels.length)
    const next = levels[index]?.id
    if (!next) return
    committingRef.current = true
    const previous = committedRef.current

    setDragging(false)
    setCommitting(true)
    setLocalError(null)

    // ModelSelect owns catalog loading. A commit uses the snapshot that
    // provided the displayed stops and never starts another discovery pass.
    previewRef.current = index
    setPreview(index)

    try {
      const current = state.current
      if (current === null) throw new Error(t('sliderNoCurrent'))
      const outcome = await directory.select({
        provider: current.provider,
        model: current.model,
        reasoningEffort: next,
      })
      // Kernels through 0.1.6-alpha.1 reject by throwing; 0.1.6-alpha.2
      // resolves the refusal result instead. Normalizing it into a throw keeps
      // the optimistic rollback and the in-menu error line identical.
      const refusal = selectRefusalMessage(outcome)
      if (refusal !== undefined) throw new Error(refusal)

      const snapshot = directory.store.getSnapshot()
      const accepted = effortIndex(levels, snapshot.current?.reasoningEffort)
      const settled = accepted >= 0 ? accepted : index
      const settledId = levels[settled]?.id ?? next
      committedRef.current = settledId
      previewRef.current = settled
      setPreview(settled)
    } catch (cause) {
      const restore = Math.max(0, effortIndex(levels, previous))
      committedRef.current = previous
      previewRef.current = restore
      setPreview(restore)
      const message = cause instanceof Error ? cause.message : String(cause)
      if (props.reportFailure) props.reportFailure(message)
      else setLocalError(message)
    } finally {
      committingRef.current = false
      setCommitting(false)
    }
  }, [directory, levels, state.current, props.locked, props.reportFailure, rollback, t])

  // Select from the unmodified pointer. Only the thumb and fill feel the pull,
  // so magnetism cannot move an effort boundary or change a saved selection.
  const showPointerPreview = useCallback((clientX: number, release = false): number => {
    const drag = dragRef.current
    const rail = railRef.current
    if (!drag || !rail) return previewRef.current
    const raw = Math.max(0, Math.min(1, (clientX - drag.start) / drag.travel))
    const index = snapIndex(raw * (levels.length - 1), levels.length)
    const stop = index / (levels.length - 1)
    const position = magneticPosition(raw, stop, drag.travel, levels.length - 1)
    rail.style.setProperty('--bre-pointer', String(position))
    rail.toggleAttribute('data-preview-end', position < 0.5)
    if (release) {
      const distance = Math.abs(position - stop) * drag.travel
      rail.style.setProperty('--bre-release', settleTime(distance) + 'ms')
    }
    if (previewRef.current !== index) {
      previewRef.current = index
      setPreview(index)
    }
    return index
  }, [levels.length])

  const beginDragging = (input: HTMLInputElement, pointerId: number, clientX: number): void => {
    const track = input.getBoundingClientRect()
    const knob = knobRef.current?.getBoundingClientRect()
    const radius = (knobRef.current?.offsetWidth || knob?.width || 0) / 2
    const travel = track.width - 2 * radius
    if (travel <= 0) return
    // Keep the grab point stable even when the thumb was picked up off-centre.
    const offset = knob && clientX >= knob.left && clientX <= knob.right
      ? clientX - (knob.left + knob.width / 2) : 0
    railRef.current?.setAttribute('data-pointer', '')
    railRef.current?.style.removeProperty('--bre-release')
    dragRef.current = { id: pointerId, start: track.left + radius + offset, travel }
    setDragging(true)
    showPointerPreview(clientX)
    try {
      input.setPointerCapture(pointerId)
    } catch {
      // The window listeners below also work when capture is unavailable.
    }
  }

  useLayoutEffect(() => {
    if (!dragging) return
    const move = (event: PointerEvent) => {
      if (dragRef.current?.id === event.pointerId) showPointerPreview(event.clientX)
    }
    const end = (event: PointerEvent) => {
      if (dragRef.current?.id !== event.pointerId) return
      const index = showPointerPreview(event.clientX, true)
      dragRef.current = null
      // A small nudge back to the same explicit level needs only the snap.
      // Leave an implicit default selectable so the user can pin it.
      if (levels[index]?.id === state.current?.reasoningEffort) {
        setDragging(false)
        return
      }
      void commit(index)
    }
    const cancel = (event: PointerEvent) => {
      if (dragRef.current?.id === event.pointerId) rollback()
    }
    // One capture-phase listener per event, even when the pointer leaves the input.
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', end, true)
    window.addEventListener('pointercancel', cancel, true)
    return () => {
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', end, true)
      window.removeEventListener('pointercancel', cancel, true)
    }
  }, [dragging, showPointerPreview, commit, rollback, levels, state.current])

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement | HTMLButtonElement>): void => {
    railRef.current?.removeAttribute('data-pointer')
    const onRange = event.currentTarget === inputRef.current
    // On the track, Up/Down still move between DSH menu items.
    if (!onRange && (event.key === 'ArrowUp' || event.key === 'ArrowDown')) return
    if (onRange && event.key === 'Tab' && props.dismiss) {
      event.preventDefault()
      event.stopPropagation()
      props.dismiss()
      return
    }
    if (event.key === 'Escape' && dragRef.current !== null) rollback()
    const count = levels.length
    const current = snapIndex(previewRef.current, count)
    let target: number | undefined
    if (event.key === 'ArrowLeft' || event.key === 'ArrowDown' || event.key === 'PageDown') {
      target = Math.max(0, current - 1)
    } else if (event.key === 'ArrowRight' || event.key === 'ArrowUp' || event.key === 'PageUp') {
      target = Math.min(count - 1, current + 1)
    } else if (event.key === 'Home') {
      target = 0
    } else if (event.key === 'End') {
      target = count - 1
    }
    if (target === undefined) return
    // The official menu roams focus with the same keys: keep them on the
    // slider while it owns the gesture.
    event.stopPropagation()
    event.preventDefault()
    if (dragRef.current === null) void commit(target)
  }

  const count = levels.length
  const effortName = levels[preview]?.name ?? levels[preview]?.id ?? ''
  const isTop = preview === count - 1
  const style = { '--bre-position': String(preview / (count - 1)) } as CSSProperties
  const title = error === null
    ? t('sliderEffortTitle', { name: effortName })
    : t('sliderEffortTitleError', { error })

  return createElement(
    'div',
    { className: 'bre-slider-body' },
    createElement(
      'div',
      { className: 'bre-effort' + (dragging ? ' is-dragging' : '') + (locked && !committing ? ' is-busy' : '') + (error === null ? '' : ' is-error') },
      createElement(
        'div',
        { ref: railRef, className: 'bre-effort-slider', 'data-top': isTop ? 'true' : undefined, style },
        // ModelSelect's arrow navigation enumerates button[role=menuitem].
        // The track joins that list. Pointer events go directly to its sibling range.
        createElement('button', {
          type: 'button',
          role: 'menuitem',
          tabIndex: -1,
          className: 'bre-effort-track',
          disabled: busy && !committing,
          'aria-disabled': !!busy,
          'aria-label': title,
          'aria-description': t('sliderTrackKeys'),
          onKeyDown,
          onClick: () => inputRef.current?.focus(),
        }),
        createElement('div', { className: 'bre-effort-fx', 'aria-hidden': true },
          createElement('canvas', { ref: canvasRef, className: 'bre-effort-canvas' }),
          createElement('span', { className: 'bre-effort-flare' }),
        ),
        createElement('input', {
          ref: inputRef,
          type: 'range',
          className: 'bre-effort-input',
          min: 0,
          max: count - 1,
          step: 1,
          value: preview,
          tabIndex: -1,
          // Let ModelSelect own initial focus. Keep range focus through a save.
          disabled: busy && !committing,
          'aria-disabled': !!busy,
          'aria-label': t('sliderEffortAria'),
          'aria-valuetext': effortName,
          onChange: (event: { currentTarget: HTMLInputElement }) => {
            if (busy || dragRef.current) return
            void commit(Number(event.currentTarget.value))
          },
          onPointerDown: (event: { currentTarget: HTMLInputElement; pointerId: number; button: number; clientX: number; preventDefault: () => void }) => {
            event.preventDefault()
            if (busy || event.button !== 0 || dragRef.current !== null) return
            event.currentTarget.focus()
            beginDragging(event.currentTarget, event.pointerId, event.clientX)
          },
          onBlur: () => {
            railRef.current?.removeAttribute('data-pointer')
            if (dragRef.current !== null) rollback()
          },
          onKeyDown: onKeyDown,
        }),
        createElement('span', { ref: knobRef, className: 'bre-effort-knob', 'aria-hidden': true }),
        createElement('output', {
          className: 'bre-effort-preview',
          hidden: !dragging,
          'aria-hidden': true,
        }, effortName),
      ),
    ),
    error === null || props.reportFailure
      ? null
      : createElement('div', { className: 'bre-model-error', role: 'status' }, error),
  )
}
