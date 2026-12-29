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

/** Host-owned menu, controls and session injection. Use the published MenuItemButton. */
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

describe('DSH 0.4 composer menu slots', () => {
  it('appends a localized button with the pane focus key, leaving all native rows intact', () => {
    const h = setup()
    expect(h.entries.get(OPTIONS)?.options).toMatchObject({ id: PLUGIN_ID, locale: STORE_NS })
    expect(h.entries.get(PANE)?.options).toMatchObject({ key: PLUGIN_ID, locale: STORE_NS })
    h.render(OPTIONS)
    const button = h.target.querySelector<HTMLButtonElement>('button[role="menuitem"]')!
    expect(button.dataset.modelMenuPane).toBe(PLUGIN_ID)
    expect(button.textContent).toContain('sliderToggleTitle')
    expect(button.querySelector('svg')).not.toBeNull()
    expect([...document.querySelectorAll<HTMLButtonElement>('[role="menu"] > button')].map(b => [b.textContent, b.style.display]))
      .toEqual([['Model', ''], ['Effort', ''], ['Team', '']])
    button.click()
    expect(h.openPane).toHaveBeenCalledWith({ key: PLUGIN_ID, title: 'sliderToggleTitle' })
    h.render(PANE)
    const slider = h.target.querySelector<HTMLInputElement>('input[type="range"]')!
    expect(document.activeElement).toBe(slider)
    expect(slider.value).toBe('2')
    expect(h.ensure.mock.calls).toEqual([['s2'], ['s2']])
    expect(h.directory.load).not.toHaveBeenCalled()
    h.dispose()
    expect(h.entries.size).toBe(0)
  })

  it('obeys the host lock and hides unavailable sessions and unsupported models', () => {
    const h = setup()
    h.render(OPTIONS, false, 'unavailable')
    expect(h.target.children).toHaveLength(0)
    h.render(OPTIONS, true)
    h.target.querySelector('button')!.click()
    expect(h.openPane).not.toHaveBeenCalled()
    h.render(PANE, true)
    expect(h.target.querySelector('input')!.disabled).toBe(true)
    h.render(OPTIONS)
    flushSync(() => h.directory.update({ ...h.directory.store.getSnapshot(), groups: [] }))
    expect(h.target.children).toHaveLength(0)
  })

  it('reports refusals through the menu owner, rolls back and dismisses on preference changes', async () => {
    const h = setup()
    vi.mocked(h.directory.select).mockRejectedValueOnce(new Error('refused'))
    h.render(PANE)
    const input = h.target.querySelector('input')!
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    await vi.waitFor(() => {
      expect(h.reportFailure).toHaveBeenCalledWith('refused')
      expect(input.value).toBe('2')
    })
    flushSync(() => setSliderEnabled(false))
    expect(h.dismiss).toHaveBeenCalledOnce()
    expect(h.target.children).toHaveLength(0)
    h.render(OPTIONS)
    expect(h.target.children).toHaveLength(0)
    flushSync(() => setSliderEnabled(true))
    expect(h.target.querySelector('button')).not.toBeNull()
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
