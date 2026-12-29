/**
 * Reasoning-effort slider for the official DSH model-menu detail pane.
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
  /** Present refusals via ModelSelect's toast, even if the pane has closed. */
  reportFailure?: (message: string) => void
}

// The grid is stable across frames and levels. Only light intensity changes,
// so dragging reveals the same mosaic without a burst of random pixels.
interface MosaicState {
  progress: number
  dragging: boolean
}

function drawMosaic(
  context: CanvasRenderingContext2D,
  width: number,
  height: number,
  time: number,
  ratio: number,
  state: MosaicState,
): void {
  context.clearRect(0, 0, width, height)
  if (state.progress <= 0) return

  // The CSS fill owns the rounded clipping edge, even without canvas support.
  // Paint integer device pixels, including at fractional Windows zoom levels.
  // Keep the grain subtle so the gradient stays continuous at menu size.
  const tile = Math.max(1, Math.round(2 * ratio))
  const seconds = time / 1000
  const edge = width * state.progress
  let seed = 0x9e3779b9
  function random(): number {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0
    return seed / 4294967296
  }
  context.save()
  for (let x = 0; x < Math.min(width, edge + tile); x += tile) {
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
  for (let x = 8; x < edge / ratio; x += 12) {
    const px = Math.round((x + random() * 6) * ratio)
    const py = Math.round(2 * ratio + random() * Math.max(1, height - 6 * ratio))
    const size = Math.max(1, Math.round((random() > 0.43 ? 2 : 1) * ratio))
    const pulse = 0.5 + 0.5 * Math.sin(seconds * (1.2 + random() * 1.7) + random() * 6.28)
    const glow = 0.38 + 0.60 * pulse
    context.fillStyle = '#faf5ff'
    context.globalAlpha = Math.min(1, glow + (state.dragging ? 0.16 : 0))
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
  const { directory, t } = props
  const state = useSyncExternalStore(
    (notify: () => void) => directory.store.subscribe(notify),
    () => directory.store.getSnapshot(),
  )
  const levels = useMemo(() => sliderLevels(state), [state])
  const [effort, setEffort] = useState('')
  const [preview, setPreview] = useState(0)
  const [committing, setCommitting] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [localError, setLocalError] = useState<string | null>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const committedRef = useRef('')
  const committingRef = useRef(false)
  const previewRef = useRef(0)
  const draggingRef = useRef(false)
  const pointerActiveRef = useRef(false)
  const activePointerIdRef = useRef<number | null>(null)
  const globalPointerMoveRef = useRef<((event: PointerEvent) => void) | null>(null)
  const globalPointerEndRef = useRef<((event: PointerEvent) => void) | null>(null)
  const globalPointerCancelRef = useRef<((event: PointerEvent) => void) | null>(null)
  const mosaicRef = useRef<MosaicState>({ progress: 0.5, dragging: false })
  const redrawRef = useRef<(() => void) | null>(null)
  const available = state.current !== null && levels.length >= 2
  const busy = committing || props.locked || !!state.pending || state.status === 'selecting'
  const error = localError ?? state.error

  // Layout effect on purpose: the rest position IS what the thumb shows, and
  // the rollback target (`committedRef`) plus the optimistic base (`previewRef`)
  // must already match the committed level before the first input can arrive.
  // A passive effect left a window — wider under React 19's scheduler — where a
  // key/drag before the flush committed from the placeholder 0 and rolled back
  // to "off" instead of the session's level.
  useLayoutEffect(() => {
    if (!available || committingRef.current || draggingRef.current) return
    const index = effectiveEffortIndex(levels, state)
    const next = levels[index]?.id ?? ''
    committedRef.current = next
    previewRef.current = index
    setEffort(next)
    setPreview(index)
    setLocalError(null)
  }, [available, levels, state])

  useEffect(() => {
    previewRef.current = preview
    mosaicRef.current.progress = levels.length >= 2 ? preview / (levels.length - 1) : 0.5
    redrawRef.current?.()
  }, [preview, levels.length])

  useEffect(() => {
    mosaicRef.current.dragging = dragging
    redrawRef.current?.()
  }, [dragging])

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
      drawMosaic(context, canvas.width, canvas.height, mq?.matches ? 0 : time, ratio, mosaicRef.current)
      paintedAt = time
    }
    const loop = (time: number): void => {
      frame = 0
      if (mq?.matches || document.hidden || mosaicRef.current.progress <= 0) return
      if (time - paintedAt >= 1000 / 24) draw(time)
      frame = window.requestAnimationFrame(loop)
    }
    const redraw = (): void => {
      if (frame) window.cancelAnimationFrame(frame)
      frame = 0
      draw(performance.now())
      if (!mq?.matches && !document.hidden && mosaicRef.current.progress > 0
          && typeof window.requestAnimationFrame === 'function') {
        frame = window.requestAnimationFrame(loop)
      }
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
    document.addEventListener('visibilitychange', redraw)
    redrawRef.current = redraw
    resize()
    redraw()

    return () => {
      if (frame) window.cancelAnimationFrame(frame)
      resizeObserver?.disconnect()
      mq?.removeEventListener?.('change', redraw)
      document.removeEventListener('visibilitychange', redraw)
      redrawRef.current = null
    }
  }, [available])

  const effortIndex = (levels: readonly EffortLevelLike[], id: string | undefined): number => {
    return levels.findIndex((level) => level.id === id)
  }

  /** Snap pointer/range coordinates to the advertised discrete effort stops. */
  const snapIndex = (value: number, count: number): number =>
    Math.max(0, Math.min(count - 1, Math.round(value)))

  const rollback = useCallback((): void => {
    const previous = committedRef.current
    previewRef.current = Math.max(0, effortIndex(levels, previous))
    pointerActiveRef.current = false
    activePointerIdRef.current = null
    draggingRef.current = false
    setEffort(previous)
    setPreview(Math.max(0, effortIndex(levels, previous)))
    setDragging(false)
  }, [levels])

  const commit = useCallback(async (raw: number): Promise<void> => {
    // A key repeat can arrive after the remote settles but before React
    // flushes setCommitting(false). Check the actual in-flight operation.
    if (committingRef.current || props.locked || directory.store.getSnapshot().pending) return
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
    setEffort(next)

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
      setEffort(settledId)
      setPreview(settled)
    } catch (cause) {
      const restore = Math.max(0, effortIndex(levels, previous))
      committedRef.current = previous
      previewRef.current = restore
      setEffort(previous)
      setPreview(restore)
      const message = cause instanceof Error ? cause.message : String(cause)
      if (props.reportFailure) props.reportFailure(message)
      else setLocalError(message)
    } finally {
      committingRef.current = false
      setCommitting(false)
    }
  }, [directory, levels, state.current, props.locked, props.reportFailure, t])

  const rawFromPointer = (input: HTMLInputElement, clientX: number): number => {
    const bounds = input.getBoundingClientRect()
    if (bounds.width <= 0 || levels.length < 2) return previewRef.current
    return Math.max(
      0,
      Math.min(levels.length - 1, (clientX - bounds.left) / bounds.width * (levels.length - 1)),
    )
  }

  const showPointerPreview = (raw: number): void => {
    const index = snapIndex(raw, levels.length)
    const next = levels[index]?.id ?? ''
    if (previewRef.current === index && effort === next) return
    previewRef.current = index
    setPreview(index)
    setEffort(next)
  }

  const beginDragging = (input: HTMLInputElement, pointerId: number, clientX: number): void => {
    pointerActiveRef.current = true
    activePointerIdRef.current = pointerId
    draggingRef.current = true
    setDragging(true)
    showPointerPreview(rawFromPointer(input, clientX))
    try {
      if (!input.hasPointerCapture(pointerId)) input.setPointerCapture(pointerId)
    } catch {
      // The window-level pointer listeners below remain the reliable fallback.
    }
  }

  const moveDragging = (input: HTMLInputElement, pointerId: number, clientX: number): void => {
    if (!pointerActiveRef.current || activePointerIdRef.current !== pointerId) return
    showPointerPreview(rawFromPointer(input, clientX))
  }

  const stopDragging = (input: HTMLInputElement, pointerId?: number, clientX?: number): void => {
    if (!pointerActiveRef.current) return
    if (pointerId !== undefined && activePointerIdRef.current !== pointerId) return
    const raw = clientX === undefined ? previewRef.current : rawFromPointer(input, clientX)
    pointerActiveRef.current = false
    activePointerIdRef.current = null
    draggingRef.current = false
    if (pointerId !== undefined && input.hasPointerCapture?.(pointerId)) {
      input.releasePointerCapture(pointerId)
    }
    showPointerPreview(raw)
    void commit(raw)
  }

  globalPointerMoveRef.current = (event) => {
    const input = inputRef.current
    if (input !== null) moveDragging(input, event.pointerId, event.clientX)
  }
  globalPointerEndRef.current = (event) => {
    const input = inputRef.current
    if (input !== null) stopDragging(input, event.pointerId, event.clientX)
  }
  globalPointerCancelRef.current = (event) => {
    if (activePointerIdRef.current !== event.pointerId) return
    rollback()
  }

  useEffect(() => {
    const move = (event: PointerEvent) => globalPointerMoveRef.current?.(event)
    const end = (event: PointerEvent) => globalPointerEndRef.current?.(event)
    const cancel = (event: PointerEvent) => globalPointerCancelRef.current?.(event)
    window.addEventListener('pointermove', move, true)
    window.addEventListener('pointerup', end, true)
    window.addEventListener('pointercancel', cancel, true)
    return () => {
      window.removeEventListener('pointermove', move, true)
      window.removeEventListener('pointerup', end, true)
      window.removeEventListener('pointercancel', cancel, true)
    }
  }, [])

  const onKeyDown = (event: ReactKeyboardEvent<HTMLInputElement>): void => {
    const count = levels.length
    const clamp = (value: number, max: number): number => Math.max(0, Math.min(max, Math.round(value)))
    const current = clamp(Number(event.currentTarget.value), count - 1)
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
    void commit(target)
  }

  if (!available) {
    return createElement('div', { className: 'bre-slider-hint', role: 'status' }, t('sliderNoLevels'))
  }

  const count = levels.length
  const effortName = levels[effortIndex(levels, effort)]?.name ?? effort
  const isTop = effortIndex(levels, effort) === count - 1
  const progress = preview / (count - 1) * 100
  const style = { '--bre-progress': String(progress) + '%' } as CSSProperties
  const title = error === null
    ? t('sliderEffortTitle', { name: effortName })
    : t('sliderEffortTitleError', { error })

  return createElement(
    'div',
    { className: 'bre-slider-body' },
    createElement(
      'div',
      { className: 'bre-slider-advanced' },
      createElement('div', { className: 'bre-slider-caption' },
        createElement('span', null, t('sliderEffortAria')),
        createElement('output', null, effortName),
      ),
      createElement(
        'div',
        { className: 'bre-effort' + (dragging ? ' is-dragging' : '') + (busy ? ' is-busy' : '') + (error === null ? '' : ' is-error'), title },
        createElement(
          'div',
          { className: 'bre-effort-slider', 'data-top': isTop ? 'true' : undefined, style },
          createElement('div', { className: 'bre-effort-track', 'aria-hidden': true }),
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
            autoFocus: true,
            // Keep keyboard focus in the detail pane through our own commit.
            disabled: busy && !committing,
            'aria-disabled': !!busy,
            'aria-label': t('sliderEffortAria'),
            'aria-valuetext': effortName,
            onChange: (event: { currentTarget: HTMLInputElement }) => {
              if (busy) return
              const raw = Number(event.currentTarget.value)
              if (pointerActiveRef.current) showPointerPreview(raw)
              else void commit(raw)
            },
            onPointerDown: (event: { currentTarget: HTMLInputElement; pointerId: number; clientX: number; preventDefault: () => void }) => {
              event.preventDefault()
              if (busy) return
              event.currentTarget.focus()
              beginDragging(event.currentTarget, event.pointerId, event.clientX)
            },
            onPointerMove: (event: { currentTarget: HTMLInputElement; pointerId: number; clientX: number }) => moveDragging(event.currentTarget, event.pointerId, event.clientX),
            onPointerUp: (event: { currentTarget: HTMLInputElement; pointerId: number; clientX: number }) => stopDragging(event.currentTarget, event.pointerId, event.clientX),
            onPointerCancel: (event: { currentTarget: HTMLInputElement; pointerId: number }) => {
              if (event.currentTarget.hasPointerCapture?.(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId)
              }
              rollback()
            },
            onBlur: (event: { currentTarget: HTMLInputElement }) => {
              stopDragging(event.currentTarget)
            },
            onKeyDown: onKeyDown,
          }),
          createElement('span', { className: 'bre-effort-knob', 'aria-hidden': true }),
        ),
      ),
    ),
    error === null || props.reportFailure
      ? null
      : createElement('div', { className: 'bre-model-error', role: 'status' }, error),
  )
}
