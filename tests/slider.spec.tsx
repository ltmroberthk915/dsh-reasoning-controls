/**
 * ComposerSlider unit tests: level resolution against the directory snapshot
 * and the commit path (optimistic select via the upstream key/drag contract,
 * plus rejection rollback), without the DOM injector.
 */

// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createElement } from 'react'
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'
import { ComposerSlider, effectiveEffortIndex, sliderLevels } from '../src/client/ComposerSlider.js'
import type { ModelDirectoryLike, ModelDirectoryStateLike } from '../src/client/types.js'

/** A directory fixture with a five-level ladder around 'medium'. */
function fixture(state?: Partial<ModelDirectoryStateLike>): {
  directory: ModelDirectoryLike
  selectSpy: ReturnType<typeof vi.fn>
  update: (next: ModelDirectoryStateLike) => void
} {
  let base: ModelDirectoryStateLike = {
    current: { provider: 'aliyun', model: 'qwen-max', reasoningEffort: 'medium' },
    routable: true,
    groups: [{
      id: 'aliyun',
      name: 'Aliyun',
      models: [{
        id: 'qwen-max',
        name: 'Qwen Max',
        reasoning: {
          defaultEffort: 'medium',
          efforts: [{ id: 'off', name: 'Off' }, { id: 'low', name: 'Low' }, { id: 'medium', name: 'Medium' }, { id: 'high', name: 'High' }, { id: 'max', name: 'Max' }],
        },
      }],
    }],
    failures: [],
    status: 'ready',
    pending: null,
    error: null,
    ...state,
  }
  const listeners = new Set<() => void>()
  const selectSpy = vi.fn(async (selection: { provider: string; model: string; reasoningEffort?: string }) => {
    base = { ...base, current: { provider: selection.provider, model: selection.model, ...selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort } } }
    for (const listener of [...listeners]) listener()
  })
  return {
    directory: {
      store: {
        getSnapshot: () => base,
        subscribe: (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } },
      },
      load: vi.fn(async () => base),
      select: selectSpy,
    },
    selectSpy,
    update: (next: ModelDirectoryStateLike) => {
      base = next
      for (const listener of [...listeners]) listener()
    },
  } as unknown as {
    directory: ModelDirectoryLike
    selectSpy: ReturnType<typeof vi.fn>
    update: (next: ModelDirectoryStateLike) => void
  }
}

async function mount(directory: ModelDirectoryLike): Promise<{ root: ReturnType<typeof createRoot>; container: HTMLElement }> {
  return mountIn(directory)
}

/** Match the host model menu. */
async function mountIn(directory: ModelDirectoryLike): Promise<{ root: ReturnType<typeof createRoot>; container: HTMLElement; menu: HTMLElement }> {
  const menu = document.createElement('div')
  menu.setAttribute('role', 'menu')
  document.body.appendChild(menu)
  const container = document.createElement('div')
  menu.appendChild(container)
  const root = createRoot(container)
  flushSync(() => root.render(createElement(ComposerSlider, { directory, t: (key: string) => key })))
  return { root, container, menu }
}

function pressKey(input: HTMLInputElement, key: string): void {
  input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
}

beforeEach(() => {
  document.body.innerHTML = ''
  vi.restoreAllMocks()
})

describe('effectiveEffortIndex', () => {
  const levels = [{ id: 'off', name: 'Off' }, { id: 'low', name: 'Low' }, { id: 'medium', name: 'Medium' }, { id: 'high', name: 'High' }, { id: 'max', name: 'Max' }]
  it('prefers the session effort, then the adapter default, then the middle', () => {
    expect(effectiveEffortIndex(levels, { current: { provider: 'a', model: 'm', reasoningEffort: 'high' }, routable: true, groups: [], failures: [], status: 'ready', pending: null, error: null })).toBe(3)
    expect(effectiveEffortIndex(levels, { current: { provider: 'a', model: 'm' }, routable: true, groups: [{ id: 'a', name: 'A', models: [{ id: 'm', name: 'M', reasoning: { defaultEffort: 'low', efforts: levels } }] }], failures: [], status: 'ready', pending: null, error: null })).toBe(1)
    expect(effectiveEffortIndex(levels, { current: { provider: 'a', model: 'm' }, routable: true, groups: [{ id: 'a', name: 'A', models: [{ id: 'm', name: 'M' }] }], failures: [], status: 'ready', pending: null, error: null })).toBe(2)
  })
  it('hides the slider for models with fewer than two levels', async () => {
    const one = fixture({ current: { provider: 'aliyun', model: 'qwen-max' }, groups: [{ id: 'aliyun', name: 'Aliyun', models: [{ id: 'qwen-max', name: 'Qwen Max', reasoning: { efforts: [{ id: 'off', name: 'Off' }] } }] }] })
    expect(sliderLevels(one.directory.store.getSnapshot())).toHaveLength(0)
    const { root, container } = await mount(one.directory)
    expect(container.children).toHaveLength(0)
    expect(container.querySelector('input[type="range"]')).toBeNull()
    expect(container.querySelector('button')).toBeNull()
    root.unmount()
  })

  it('matches the native DeepSeek menu when Off is hidden or is the provider default', () => {
    for (const provider of ['deepseek-account', 'deepseek-official']) {
      const state = (defaultEffort: string, reasoningEffort: string) => fixture({
        current: { provider, model: 'm', reasoningEffort },
        groups: [{ id: provider, name: 'DeepSeek', models: [
          { id: 'm', name: 'M', reasoning: { defaultEffort, efforts: levels } },
        ] }],
      }).directory.store.getSnapshot()
      expect(sliderLevels(state('high', 'high'))).toEqual(levels.slice(1))
      expect(sliderLevels(state('off', 'off'))).toEqual(levels)
      expect(sliderLevels(state('high', 'off'))).toEqual([])
    }
  })
})

describe('ComposerSlider commit', () => {
  it('renders the mosaic layers with a white knob and rests on medium', async () => {
    const { directory } = fixture()
    const { root, container } = await mount(directory)
    expect(container.querySelector('.bre-effort-track')).not.toBeNull()
    expect(container.querySelector('canvas.bre-effort-canvas')).not.toBeNull()
    expect(container.querySelector('.bre-effort-flare')).not.toBeNull()
    const knob = container.querySelector<HTMLElement>('.bre-effort-knob')
    expect(knob).not.toBeNull()
    const range = container.querySelector<HTMLInputElement>('input[type="range"]')!
    expect(range.value).toBe('2')
    // Dragging is continuous, with no locator dots.
    expect(container.querySelector('.bre-effort-markers')).toBeNull()
    expect(container.querySelectorAll('.bre-effort-marker')).toHaveLength(0)
    // Keep the native range and keyboard limited to supported stops.
    expect(range.step).toBe('1')
    expect(range.closest('button')).toBeNull()
    expect(container.querySelector('output')?.textContent).toBe('Medium')
    root.unmount()
  })

  it('keeps the mosaic static when motion is reduced and stops painting on unmount', async () => {
    const ctx = {
      clearRect: vi.fn(), fillRect: vi.fn(), setTransform: vi.fn(), save: vi.fn(), restore: vi.fn(),
    }
    const media = Object.assign(new EventTarget(), { matches: true })
    const schedule = vi.fn(() => 55)
    const stop = vi.fn()
    vi.stubGlobal('matchMedia', () => media)
    vi.stubGlobal('requestAnimationFrame', schedule)
    vi.stubGlobal('cancelAnimationFrame', stop)
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
    vi.spyOn(HTMLCanvasElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 26))
    const { directory } = fixture()
    const { root } = await mount(directory)
    try {
      expect(ctx.fillRect.mock.calls.some(([, , w, h]) => w === h && w === 2)).toBe(true)
      expect(ctx.fillRect.mock.calls.every(rect => rect.every(Number.isInteger) && rect[2] <= 2)).toBe(true)
      expect(schedule).not.toHaveBeenCalled()
      const pixels = ctx.fillRect.mock.calls.slice(-12)
      media.dispatchEvent(new Event('change'))
      expect(ctx.fillRect.mock.calls.slice(-12)).toEqual(pixels)
      media.matches = false
      media.dispatchEvent(new Event('change'))
      expect(schedule).toHaveBeenCalledOnce()
      media.matches = true
      media.dispatchEvent(new Event('change'))
      expect(stop).toHaveBeenCalledWith(55)
    } finally {
      root.unmount()
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    }
    ctx.clearRect.mockClear()
    media.dispatchEvent(new Event('change'))
    expect(ctx.clearRect).not.toHaveBeenCalled()
  })

  it('commits a selection through directory.select via the keyboard contract', async () => {
    const { directory, selectSpy } = fixture()
    const { root, container } = await mount(directory)
    const range = container.querySelector<HTMLInputElement>('input[type="range"]')!
    // Layout synchronization must finish before the first key press.
    expect(range.value).toBe('2')
    // Arrow keys move one step per press: 2 (medium) → 3 (high) → 4 (max).
    pressKey(range, 'ArrowRight')
    await vi.waitFor(() => expect(selectSpy).toHaveBeenCalledWith({ provider: 'aliyun', model: 'qwen-max', reasoningEffort: 'high' }))
    pressKey(range, 'ArrowRight')
    await vi.waitFor(() => expect(selectSpy).toHaveBeenCalledWith({ provider: 'aliyun', model: 'qwen-max', reasoningEffort: 'max' }))
    root.unmount()
  })

  it('rolls back to the committed level when the select rejects', async () => {
    const { directory, selectSpy, update } = fixture()
    // Faithful to the real ModelDirectory: a refused selection surfaces on the
    // store (status/error) and rethrows — the slider rests on the committed
    // level while the store's error line shows.
    selectSpy.mockImplementationOnce(async () => {
      update({
        ...directory.store.getSnapshot(),
        status: 'error',
        error: 'refused',
      })
      throw new Error('refused')
    })
    const { root, container } = await mount(directory)
    const range = container.querySelector<HTMLInputElement>('input[type="range"]')!
    // Rest on the failure's announcement first (the optimistic snap moves the
    // thumb before the rejection settles), then check the rollback position.
    pressKey(range, 'ArrowRight')
    // Both the announcement and the rollback position inside one waitFor —
    // the thumb moves optimistically before the rejection settles.
    await vi.waitFor(() => {
      expect(container.querySelector('[role="status"]')?.textContent).toContain('refused')
      expect(range.value).toBe('2')
    })
    root.unmount()
  })

  it('rolls back when the directory resolves the refusal as a result (0.1.6-alpha.2)', async () => {
    // 0.1.6-alpha.2 RESOLVES {ok:false} on refusal instead of throwing. This
    // fixture's committed selection carries no explicit effort, so the
    // post-await store read cannot recover the rollback on its own: without
    // normalizing the refusal the thumb stays on the failed level.
    const { directory, selectSpy, update } = fixture({ current: { provider: 'aliyun', model: 'qwen-max' } })
    selectSpy.mockImplementationOnce(async () => {
      update({ ...directory.store.getSnapshot(), status: 'error', error: 'session/invalid: no such effort' })
      return { ok: false, error: { code: 'session/invalid', message: 'no such effort' } }
    })
    const { root, container } = await mount(directory)
    const range = container.querySelector<HTMLInputElement>('input[type="range"]')!
    // The adapter default (medium) is the rest position before any pick.
    await vi.waitFor(() => expect(range.value).toBe('2'))
    pressKey(range, 'ArrowRight')
    await vi.waitFor(() => {
      expect(container.querySelector('[role="status"]')?.textContent).toContain('no such effort')
      expect(range.value).toBe('2')
    })
    root.unmount()
  })

  it('keeps keyboard focus on the range through a save without taking focus on mount', async () => {
    const { directory, selectSpy } = fixture()
    const { root, container } = await mountIn(directory)
    const range = container.querySelector<HTMLInputElement>('input[type="range"]')!
    await vi.waitFor(() => expect(range.value).toBe('2'))
    expect(document.activeElement).not.toBe(range)
    range.focus()
    pressKey(range, 'ArrowRight')
    await vi.waitFor(() => expect(range.value).toBe('3'))
    expect(document.activeElement).toBe(range)
    expect(selectSpy).toHaveBeenCalled()
    root.unmount()
  })

  it('commits against the live snapshot without re-loading the catalog', async () => {
    // The old commit re-ran directory.load() to revalidate levels; on a cold
    // third-party catalog that swings the shared catalog into its loading state
    // and visually collapses the open menu. The live snapshot's levels are the
    // same data the official reload refreshes on every menu open.
    const { directory, selectSpy } = fixture()
    const loadSpy = directory.load as ReturnType<typeof vi.fn>
    const { root, container } = await mount(directory)
    const range = container.querySelector<HTMLInputElement>('input[type="range"]')!
    await vi.waitFor(() => expect(range.value).toBe('2'))
    pressKey(range, 'ArrowRight')
    await vi.waitFor(() => expect(selectSpy).toHaveBeenCalledWith({ provider: 'aliyun', model: 'qwen-max', reasoningEffort: 'high' }))
    expect(loadSpy).not.toHaveBeenCalled()
    root.unmount()
  })

  it('follows the in-flight effort on the range', async () => {
    const { directory, selectSpy } = fixture()
    const { root, container } = await mount(directory)
    const range = container.querySelector<HTMLInputElement>('input[type="range"]')!
    await vi.waitFor(() => expect(range.value).toBe('2'))
    const rowEffort = () => range.getAttribute('aria-valuetext')
    expect(rowEffort()).toBe('Medium')
    // ArrowRight commits 'high' optimistically: the accessible value follows the
    // preview as soon as React flushes the optimistic snap, not only after
    // the store settles.
    pressKey(range, 'ArrowRight')
    await vi.waitFor(() => expect(rowEffort()).toBe('High'))
    await vi.waitFor(() => expect(selectSpy).toHaveBeenCalled())
    root.unmount()
  })
})
