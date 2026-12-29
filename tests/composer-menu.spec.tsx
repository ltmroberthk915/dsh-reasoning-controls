// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createElement, type ComponentType } from 'react'
import { flushSync } from 'react-dom'
import { createRoot, type Root } from 'react-dom/client'
import { PLUGIN_ID, STORE_NS } from '../src/constants.js'
import { registerComposerMenu } from '../src/client/injection/composer-menu.js'
import { createSessionDirectoryTracker } from '../src/client/injection/session-directory.js'
import { setSliderEnabled } from '../src/client/slider-pref.js'
import type { ClientContext, ModelDirectoryLike } from '../src/client/types.js'
import { directoryFixture } from './support/composer-fixture.js'

const OPTIONS = 'conversation.input.model.options'
const PANE = 'conversation.input.model.pane'

interface Entry {
  options: {
    name: string
    key?: string
    id?: string
    locale: string
    inject: (sessionId: string) => { directory?: ModelDirectoryLike }
  }
  component: ComponentType<Record<string, unknown>>
}

const roots: Root[] = []
afterEach(() => {
  for (const root of roots.splice(0)) root.unmount()
  setSliderEnabled(true)
  document.body.innerHTML = ''
})

/** Host-owned menu, controls and session injection. */
function setup() {
  const entries = new Map<string, Entry>()
  const slots = {
    inject: (_name: string, setup: () => () => void) => setup(),
    register(options: Entry['options'], component: Entry['component']) {
      entries.set(options.name, { options, component })
      return () => entries.delete(options.name)
    },
  }
  const directory = directoryFixture()
  const ensure = vi.fn((id: string) => id === 's2' ? directory : undefined)
  const dispose = registerComposerMenu({ slots } as unknown as ClientContext, ensure)
  const owner = {
    reportFailure: vi.fn(),
    dismiss: vi.fn(),
    openPane: vi.fn(),
    t: (key: string) => key,
  }
  document.body.innerHTML = '<div role="menu"><button role="menuitem">Model</button><button role="menuitem">Effort</button><button role="menuitem">Team</button><div id="options"></div></div>'
  const target = document.getElementById('options')!
  const root = createRoot(target)
  roots.push(root)
  function render(name: string, locked = false, sessionId = 's2') {
    const { options, component } = entries.get(name)!
    const injected = options.inject(sessionId)
    flushSync(() => root.render(createElement(component, { ...owner, ...injected, locked })))
  }
  return { ...owner, target, entries, directory, ensure, render, dispose }
}

function pointerFor(range: HTMLInputElement) {
  vi.spyOn(range, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 0, 200, 38))
  function pointer(type: string, x: number) {
    const event = new MouseEvent(type, { clientX: x, bubbles: true, cancelable: true })
    Object.defineProperty(event, 'pointerId', { value: 7 })
    flushSync(() => { range.dispatchEvent(event) })
  }
  return pointer
}

describe('DSH 0.4 composer menu slots', () => {
  it('adds the slider directly below the native rows and leaves initial focus alone', () => {
    const h = setup()
    const native = document.querySelector<HTMLButtonElement>('[role="menu"] > button')!
    native.focus()
    expect(h.entries.get(OPTIONS)?.options).toMatchObject({ id: PLUGIN_ID, locale: STORE_NS, order: 10000 })
    expect(h.entries.has(PANE)).toBe(false)
    h.render(OPTIONS)
    expect(document.activeElement).toBe(native)
    expect(h.target.querySelector('[data-model-menu-pane], svg')).toBeNull()
    expect(h.target.textContent).not.toContain('sliderToggleTitle')
    expect([...document.querySelectorAll<HTMLButtonElement>('[role="menu"] > button')].map(b => [b.textContent, b.style.display]))
      .toEqual([['Model', ''], ['Effort', ''], ['Team', '']])
    expect(h.target.querySelector('input')!.value).toBe('2')
    expect(h.ensure.mock.calls).toEqual([['s2']])
    expect(h.openPane).not.toHaveBeenCalled()
    expect(h.directory.load).not.toHaveBeenCalled()
    h.dispose()
    expect(h.entries.size).toBe(0)
  })

  it('previews while dragging and saves once on release, with no extra menu step', async () => {
    const h = setup()
    h.render(OPTIONS)
    const range = h.target.querySelector('input')!
    const preview = h.target.querySelector('output')!
    const pointer = pointerFor(range)
    expect(preview.hidden).toBe(true)
    pointer('pointerdown', 110)
    pointer('pointermove', 210)
    expect(preview.hidden).toBe(false)
    expect(preview.textContent).toBe('Max')
    expect(h.directory.select).not.toHaveBeenCalled()
    pointer('pointerup', 210)
    expect(h.directory.select).toHaveBeenCalledExactlyOnceWith({ provider: 'aliyun', model: 'qwen-max', reasoningEffort: 'max' })
    await vi.waitFor(() => expect(preview.hidden).toBe(true))
    expect(h.openPane).not.toHaveBeenCalled()
    expect(h.dismiss).not.toHaveBeenCalled()
  })

  it('settles short nudges faster, without writing an unchanged level or leaving pointer focus styling on the keyboard', () => {
    const h = setup()
    h.render(OPTIONS)
    const range = h.target.querySelector('input')!
    const rail = h.target.querySelector<HTMLElement>('.bre-effort-slider')!
    const pointer = pointerFor(range)
    const release = (x: number) => {
      pointer('pointerdown', 110)
      expect(rail.style.getPropertyValue('--bre-release')).toBe('')
      pointer('pointermove', x)
      pointer('pointerup', x)
      expect(rail.hasAttribute('data-pointer')).toBe(true)
      expect(h.target.querySelector('.is-dragging, .is-busy')).toBeNull()
      return Number.parseFloat(rail.style.getPropertyValue('--bre-release'))
    }
    expect(release(110)).toBe(0)
    expect(release(113)).toBe(0)
    const short = release(120)
    const longer = release(131)
    expect(short).toBeGreaterThan(0)
    expect(longer).toBeGreaterThan(short)
    expect(longer).toBeLessThanOrEqual(68)
    expect(range.getAttribute('aria-valuetext')).toBe('Medium')
    expect(h.directory.select).not.toHaveBeenCalled()
    range.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    expect(rail.hasAttribute('data-pointer')).toBe(false)
    expect(h.directory.select).toHaveBeenCalledExactlyOnceWith({ provider: 'aliyun', model: 'qwen-max', reasoningEffort: 'high' })
  })

  it('snaps back to Max quickly without shifting the threshold between High and Max', () => {
    const h = setup()
    const state = h.directory.store.getSnapshot()
    const group = state.groups[0]!
    const model = group.models[0]!
    h.directory.update({
      ...state,
      current: { provider: group.id, model: model.id, reasoningEffort: 'max' },
      groups: [{ ...group, models: [{ ...model, reasoning: {
        efforts: [{ id: 'low', name: 'Low' }, { id: 'high', name: 'High' }, { id: 'max', name: 'Max' }],
      } }] }],
    })
    h.render(OPTIONS)
    const range = h.target.querySelector('input')!
    const rail = h.target.querySelector<HTMLElement>('.bre-effort-slider')!
    const knob = h.target.querySelector<HTMLElement>('.bre-effort-knob')!
    const pointer = pointerFor(range)
    vi.spyOn(knob, 'getBoundingClientRect').mockReturnValue(new DOMRect(180, 4, 30, 30))
    // A 170px travel from x = 25 to 195 puts the last midpoint at 152.5.
    const release = (x: number) => {
      pointer('pointerdown', 195)
      pointer('pointermove', x)
      expect(h.directory.select).not.toHaveBeenCalled()
      pointer('pointerup', x)
      return rail.style.getPropertyValue('--bre-release')
    }
    const nearby = Number.parseFloat(release(161))
    expect(nearby).toBeGreaterThan(0)
    expect(nearby).toBeLessThanOrEqual(65)
    expect(range.value).toBe('2')
    expect(release(153)).toBe('68ms')
    expect(h.directory.select).not.toHaveBeenCalled()
    expect(release(152)).toBe('68ms')
    expect(range.value).toBe('1')
    expect(h.directory.select).toHaveBeenCalledExactlyOnceWith({ provider: group.id, model: model.id, reasoningEffort: 'high' })
  })

  it('still saves when the displayed default was previously implicit', () => {
    const h = setup()
    h.directory.update({ ...h.directory.store.getSnapshot(), current: { provider: 'aliyun', model: 'qwen-max' } })
    h.render(OPTIONS)
    const range = h.target.querySelector('input')!
    expect(range.getAttribute('aria-valuetext')).toBe('Medium')
    const pointer = pointerFor(range)
    pointer('pointerdown', 110)
    pointer('pointerup', 110)
    expect(h.directory.select).toHaveBeenCalledExactlyOnceWith({ provider: 'aliyun', model: 'qwen-max', reasoningEffort: 'medium' })
  })

  it('keeps the thumb at full brightness through its own save and dims an external lock', async () => {
    const h = setup()
    let done!: () => void
    vi.mocked(h.directory.select).mockImplementationOnce(async () => {
      await new Promise<void>(resolve => { done = resolve })
      return { ok: true, value: undefined }
    })
    h.render(OPTIONS)
    const range = h.target.querySelector('input')!
    const pointer = pointerFor(range)
    pointer('pointerdown', 110)
    pointer('pointerup', 210)
    expect(range.getAttribute('aria-disabled')).toBe('true')
    expect(h.target.querySelector('.is-dragging, .is-busy')).toBeNull()
    expect(h.target.querySelector('output')!.hidden).toBe(true)
    done()
    await vi.waitFor(() => expect(range.getAttribute('aria-disabled')).toBe('false'))
    h.render(OPTIONS, true)
    expect(h.target.querySelector('.is-busy')).not.toBeNull()
  })

  it('pulls toward the nearest stop without jumping or remeasuring during an off-centre grab', async () => {
    const h = setup()
    const state = h.directory.store.getSnapshot()
    const group = state.groups[0]!
    const model = group.models[0]!
    h.directory.update({
      ...state,
      groups: [{ ...group, models: [{ ...model, reasoning: {
        efforts: [{ id: 'low', name: 'Low' }, { id: 'medium', name: 'Medium' }, { id: 'max', name: 'Max' }],
      } }] }],
    })
    h.render(OPTIONS)
    const range = h.target.querySelector('input')!
    const rail = h.target.querySelector<HTMLElement>('.bre-effort-slider')!
    const knob = h.target.querySelector<HTMLElement>('.bre-effort-knob')!
    const pointer = pointerFor(range)
    vi.spyOn(knob, 'getBoundingClientRect').mockReturnValue(new DOMRect(95, 4, 30, 30))
    const position = () => Number(rail.style.getPropertyValue('--bre-pointer'))
    // Thumb centres run from 25 to 195. Grab 10px to the right of centre.
    pointer('pointerdown', 120)
    expect(position()).toBe(0.5)
    for (const direction of [-1, 1]) {
      let previous = 0
      for (let i = 0; i <= 42; i++) {
        pointer('pointermove', 120 + direction * i)
        const moved = direction * (position() - 0.5) * 170
        expect(moved).toBeGreaterThanOrEqual(previous - 1e-6)
        expect(moved - previous).toBeLessThan(2.1)
        expect(moved).toBeLessThanOrEqual(i + 1e-6)
        if (i <= 5) expect(moved).toBeCloseTo(0)
        if (i === 10) expect(moved).toBeLessThan(1)
        if (i >= 38) expect(moved).toBeCloseTo(i)
        expect(range.value).toBe('1')
        previous = moved
      }
      for (let i = 42; i >= 0; i--) {
        pointer('pointermove', 120 + direction * i)
        const moved = direction * (position() - 0.5) * 170
        expect(moved).toBeLessThanOrEqual(previous + 1e-6)
        previous = moved
      }
      expect(position()).toBe(0.5)
    }
    pointer('pointermove', 163)
    expect(position()).toBeCloseTo(128 / 170)
    expect(range.getAttribute('aria-valuetext')).toBe('Max')
    expect(range.getBoundingClientRect).toHaveBeenCalledOnce()
    expect(knob.getBoundingClientRect).toHaveBeenCalledOnce()
    expect(h.directory.select).not.toHaveBeenCalled()
    pointer('pointerup', 166)
    await vi.waitFor(() => expect(h.target.querySelector('.is-dragging')).toBeNull())
    expect(rail.style.getPropertyValue('--bre-position')).toBe('1')
    expect(h.directory.select).toHaveBeenCalledExactlyOnceWith({ provider: 'aliyun', model: 'qwen-max', reasoningEffort: 'max' })
  })

  it('keeps five stops distinct and leaves a free interval at each midpoint', () => {
    const h = setup()
    h.render(OPTIONS)
    const range = h.target.querySelector('input')!
    const rail = h.target.querySelector<HTMLElement>('.bre-effort-slider')!
    const pointer = pointerFor(range)
    const centre = () => Number(rail.style.getPropertyValue('--bre-pointer')) * 200 + 10
    pointer('pointerdown', 110)
    for (let i = 0; i < 5; i++) {
      const stop = 10 + 50 * i
      for (const offset of [-3, 0, 3]) {
        pointer('pointermove', stop + offset)
        expect(centre()).toBeCloseTo(stop)
        expect(range.value).toBe(String(i))
      }
      if (i === 4) break
      pointer('pointermove', stop + 24)
      expect(centre()).toBeCloseTo(stop + 24)
      expect(range.value).toBe(String(i))
      pointer('pointermove', stop + 26)
      expect(centre()).toBeCloseTo(stop + 26)
      expect(range.value).toBe(String(i + 1))
    }
    pointer('pointercancel', 210)
    expect(range.value).toBe('2')
    expect(h.directory.select).not.toHaveBeenCalled()
  })

  it('clamps motion at each end and cancels without writing or repainting the mosaic', () => {
    const ctx = { clearRect: vi.fn(), fillRect: vi.fn(), save: vi.fn(), restore: vi.fn() }
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as unknown as CanvasRenderingContext2D)
    const frame = vi.fn(() => 11)
    const cancel = vi.fn()
    vi.stubGlobal('requestAnimationFrame', frame)
    vi.stubGlobal('cancelAnimationFrame', cancel)
    try {
      const h = setup()
      h.render(OPTIONS)
      const range = h.target.querySelector('input')!
      const rail = h.target.querySelector<HTMLElement>('.bre-effort-slider')!
      const pointer = pointerFor(range)
      expect(ctx.clearRect).toHaveBeenCalled()
      ctx.clearRect.mockClear()
      pointer('pointerdown', 110)
      expect(cancel).toHaveBeenCalledWith(11)
      frame.mockClear()
      pointer('pointermove', -100)
      expect(rail.style.getPropertyValue('--bre-pointer')).toBe('0')
      pointer('pointermove', 330)
      expect(rail.style.getPropertyValue('--bre-pointer')).toBe('1')
      expect(frame).not.toHaveBeenCalled()
      expect(ctx.clearRect).not.toHaveBeenCalled()
      pointer('pointercancel', 330)
      pointer('pointerup', 330)
      expect(range.value).toBe('2')
      expect(frame).toHaveBeenCalledOnce()
      expect(h.directory.select).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllGlobals()
      vi.restoreAllMocks()
    }
  })

  it('drops an unfinished drag when the session locks, loses focus or switches models', () => {
    const h = setup()
    h.render(OPTIONS)
    const range = h.target.querySelector('input')!
    const pointer = pointerFor(range)
    pointer('pointerdown', 210)
    expect(range.value).toBe('4')
    flushSync(() => range.blur())
    expect(range.value).toBe('2')
    pointer('pointerdown', 210)
    h.render(OPTIONS, true)
    pointer('pointerup', 210)
    expect(range.value).toBe('2')
    h.render(OPTIONS)
    pointer('pointerdown', 210)
    const state = h.directory.store.getSnapshot()
    const group = state.groups[0]!
    flushSync(() => h.directory.update({
      ...state,
      current: { provider: group.id, model: 'other', reasoningEffort: 'low' },
      groups: [{ ...group, models: [{ ...group.models[0]!, id: 'other' }] }],
    }))
    pointer('pointerup', 210)
    expect(h.target.querySelector('input')!.value).toBe('1')
    expect(h.directory.select).not.toHaveBeenCalled()
  })

  it('supports arrow navigation on the track and Tab out of the focused range', async () => {
    const h = setup()
    h.render(OPTIONS)
    const track = h.target.querySelector<HTMLButtonElement>('button[role="menuitem"]')!
    const input = h.target.querySelector('input')!
    track.focus()
    const key = (key: string) => document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
    expect(key('ArrowUp')).toBe(true)
    expect(h.directory.select).not.toHaveBeenCalled()
    expect(key('ArrowLeft')).toBe(false)
    await vi.waitFor(() => expect(input.value).toBe('1'))
    expect(document.activeElement).toBe(track)
    track.click()
    expect(document.activeElement).toBe(input)
    expect(key('Tab')).toBe(false)
    expect(h.dismiss).toHaveBeenCalledOnce()
    expect(h.openPane).not.toHaveBeenCalled()
  })

  it('obeys the host lock and hides unavailable sessions and unsupported models', () => {
    const h = setup()
    h.render(OPTIONS, false, 'unavailable')
    expect(h.target.children).toHaveLength(0)
    h.render(OPTIONS, true)
    h.target.querySelector('button')!.click()
    expect(h.openPane).not.toHaveBeenCalled()
    expect(h.target.querySelector('button')!.disabled).toBe(true)
    expect(h.target.querySelector('input')!.disabled).toBe(true)
    h.render(OPTIONS)
    flushSync(() => h.directory.update({ ...h.directory.store.getSnapshot(), groups: [] }))
    expect(h.target.children).toHaveLength(0)
  })

  it('reports refusals through the menu owner, rolls back and keeps the host menu open on preference changes', async () => {
    const h = setup()
    vi.mocked(h.directory.select).mockRejectedValueOnce(new Error('refused'))
    h.render(OPTIONS)
    const input = h.target.querySelector('input')!
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await vi.waitFor(() => {
      expect(h.reportFailure).toHaveBeenCalledWith('refused')
      expect(input.value).toBe('2')
    })
    flushSync(() => setSliderEnabled(false))
    expect(h.dismiss).not.toHaveBeenCalled()
    expect(h.target.children).toHaveLength(0)
    h.render(OPTIONS)
    expect(h.target.children).toHaveLength(0)
    flushSync(() => setSliderEnabled(true))
    expect(h.target.querySelector('input')).not.toBeNull()
  })

  it('uses the official main binding and independent menu session IDs without observing the DOM', () => {
    const d1 = directoryFixture()
    const d2 = directoryFixture()
    const original1 = d1.select
    const original2 = d2.select
    let main = 's1'
    let navigate!: () => void
    const unsubscribe = vi.fn()
    const cleanups = new Map<string, () => void>()
    const services: Record<string, unknown> = {
      uiSession: { adapter: { current: {
        getSnapshot: () => ({ key: main }),
        subscribe: (cb: () => void) => { navigate = cb; return unsubscribe },
      } } },
      sessions: {
        subagentAddress: (id: string) => id === 'read-only' ? { mode: 'readonly' } : undefined,
        scope: (id: string) => ({
          effect(setup: () => () => void) {
            const dispose = setup()
            cleanups.set(id, dispose)
            return dispose
          },
        }),
      },
      modelDirectories: { directoryFor: (id: string) => id === 's1' ? d1 : d2 },
    }
    const tracker = createSessionDirectoryTracker({
      ctx: { get: (name: string) => services[name] }, configuredEffort: async () => undefined,
    })
    tracker.ensure()
    expect(d1.select).not.toBe(original1)
    expect(d2.select).toBe(original2)
    main = 's2'
    navigate()
    expect(d2.select).not.toBe(original2)
    expect(tracker.ensure('s1')).toBe(d1)
    expect(tracker.ensure('read-only')).toBeUndefined()
    cleanups.get('s1')!()
    expect(d1.select).toBe(original1)
    expect(d2.select).not.toBe(original2)
    tracker.dispose()
    expect(unsubscribe).toHaveBeenCalledOnce()
    expect(d1.select).toBe(original1)
    expect(d2.select).toBe(original2)
  })
})
