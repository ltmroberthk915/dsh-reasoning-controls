// @vitest-environment jsdom
import { act, createElement } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { EffortEditor } from '../src/client/EffortEditor.js'
import { createScanState, reconcile, type HostLabels, type InjectorDeps } from '../src/client/injection/models-page-editor.js'
import { en, zh } from '../src/client/locales.js'
import { baselineModelStoreOf, writeModelRows } from '../src/client/ops.js'
import type { RemoteApi, SettingsJoin, SettingsNamespaceView } from '../src/client/types.js'
import { PI_AI_NS } from '../src/constants.js'
import { MODE_FIELD, OPENAI_BASE_URL } from '../src/openai-mode.js'

;(globalThis as Record<string, unknown>)['IS_REACT_ACT_ENVIRONMENT'] = true

const sol = 'gpt-6.2-sol'
const astra = 'gpt-6.2-astra'
const officialFacts = { api: 'openai-responses', baseURL: OPENAI_BASE_URL }
const labels: HostLabels = {
  capacity: ['Model options'], modelId: ['Model ID'], modelName: ['Display name'],
  routeId: ['Provider ID'], baseUrl: ['Base URL'], apiProtocol: ['API protocol'],
  apply: ['Save'], cancel: ['Cancel'],
}

function namespace(user: Record<string, unknown>, value = user): SettingsNamespaceView {
  return {
    ns: PI_AI_NS, autoGenerate: true, applies: 'live', revision: 7, schema: {}, secrets: [],
    user: { providers: user } as SettingsNamespaceView['user'],
    value: { providers: value } as SettingsNamespaceView['value'],
  }
}

function fixture(initial: SettingsNamespaceView, locale = en as Record<string, string>) {
  const join: SettingsJoin = { namespace: initial, writable: true }
  const mutate = vi.fn<RemoteApi['settings']['mutate']>(async () => ({ ok: true, value: join.namespace! }))
  const api: RemoteApi = {
    settings: {
      describe: async () => ({ ok: true, value: { writable: true, hasDocument: true, namespaces: [join.namespace!] } }),
      mutate,
    },
  }
  const state = createScanState()
  const deps: InjectorDeps = {
    api, labels: () => labels, describeNamespace: async () => join,
    t: key => locale[key] ?? key,
    mount(container, props) {
      const slot = document.createElement('div')
      container.appendChild(slot)
      const root = createRoot(slot)
      root.render(createElement(EffortEditor, props))
      return {
        render: next => { root.render(createElement(EffortEditor, next)) },
        unmount: () => { root.unmount(); slot.remove() },
      }
    },
  }
  return {
    api, mutate, join, state,
    async scan() {
      await act(async () => {
        reconcile(document.body, deps, state)
        await state.describePromise
      })
    },
  }
}

function nativeCard(route: string, modelIds: string[], create = false): HTMLElement {
  const card = document.createElement('div')
  card.className = 'editor'
  card.innerHTML = `
    ${create ? `<input aria-label="Provider ID" value="${route}">
      <input aria-label="Base URL" value="${OPENAI_BASE_URL}">
      <select aria-label="API protocol"><option value="openai-responses">Responses</option></select>`
      : `<span class="editorTitle">Provider</span><span class="editorRoute">${route}</span>`}
    ${modelIds.map((id, index) => `<div class="modelEntry"><div class="modelRow">
      <input aria-label="Model ID ${index + 1}" value="${id}">
      <button aria-label="Model options ${index + 1}" aria-expanded="true"></button>
      <div class="modelAdvanced"><div class="modelInputTypes"></div></div>
    </div></div>`).join('')}
    <div class="editorActions"><button class="secondaryButton">Cancel</button><button class="primaryButton">Save</button></div>`
  document.body.appendChild(card)
  return card
}

function picker(card: HTMLElement, index = 0): HTMLElement {
  const found = card.querySelectorAll<HTMLElement>('.bre-mode[role="tablist"]')[index]
  if (found === undefined) throw new Error('Reasoning mode picker missing')
  return found
}

async function pick(list: HTMLElement, value: string): Promise<void> {
  const tab = list.querySelector<HTMLButtonElement>('[id$="-' + (value || 'inherit') + '"]')
  if (!tab) throw new Error('Missing mode tab')
  await act(async () => { tab.click() })
  expect(tab.getAttribute('aria-selected')).toBe('true')
  expect(document.getElementById(tab.getAttribute('aria-controls')!)?.hidden).toBe(false)
}

async function close(card: HTMLElement, reason: 'Save' | 'Cancel' | 'Navigate'): Promise<void> {
  await act(async () => {
    if (reason !== 'Navigate') Array.from(card.querySelectorAll('button')).find(button => button.textContent === reason)!.click()
    card.remove()
  })
}

beforeEach(() => { sessionStorage.clear() })
afterEach(() => { document.body.replaceChildren(); sessionStorage.clear() })

describe('OpenAI mode in the upstream model card', () => {
  it('offers localized modes without an effort declaration; Save batches manual rows without taking over unrelated fields', async () => {
    const rows = [{ id: sol, contextWindow: 999, compat: { supportsMaxOutputTokens: true } },
      { id: astra, name: 'Astra', reasoningEfforts: { high: 'high' } }]
    const f = fixture(namespace({ openai: { models: rows } }, {
      openai: { models: rows.map(row => ({ input: [], ...row })) },
    }), zh)
    const card = nativeCard('openai', [sol, astra])
    await f.scan()
    const select = picker(card)
    expect(select.getAttribute('aria-label')).toBe('推理模式 1')
    expect(Array.from(select.querySelectorAll('[role="tab"]')).map(option => option.textContent)).toEqual(['继承默认', 'Standard', 'Pro'])
    await pick(select, 'pro')
    await pick(picker(card, 1), 'standard')
    expect(card.textContent).toContain(zh.pendingSave)
    expect(f.mutate).not.toHaveBeenCalled()
    await close(card, 'Save')
    await f.scan()
    await vi.waitFor(() => expect(f.mutate).toHaveBeenCalledTimes(1))
    expect(f.mutate).toHaveBeenCalledWith(PI_AI_NS, [{ op: 'set', path: ['providers', 'openai', 'models'], value: [
      { ...rows[0], [MODE_FIELD]: 'pro' }, { ...rows[1], [MODE_FIELD]: 'standard' },
    ] }], 7)
  })

  it('reads the raw choice, drops Cancel, and removes the field on an explicit Inherit save', async () => {
    const raw = { openai: { models: [{ id: sol, [MODE_FIELD]: 'pro', name: 'Sol' }] } }
    const f = fixture(namespace(raw, { openai: { models: [{ id: sol, input: [] }] } }))
    const canceled = nativeCard('openai', [sol])
    await f.scan()
    expect(picker(canceled).querySelector('[aria-selected="true"]')?.textContent).toBe('Pro')
    await pick(picker(canceled), '')
    await close(canceled, 'Cancel')
    await f.scan()
    expect(f.mutate).not.toHaveBeenCalled()
    expect(f.state.queued.size).toBe(0)

    const saved = nativeCard('openai', [sol])
    await f.scan()
    expect(picker(saved).querySelector('[aria-selected="true"]')?.textContent).toBe('Pro')
    await pick(picker(saved), '')
    await close(saved, 'Save')
    await f.scan()
    await vi.waitFor(() => expect(f.mutate).toHaveBeenCalledTimes(1))
    expect(f.mutate).toHaveBeenCalledWith(PI_AI_NS, [{ op: 'set', path: ['providers', 'openai', 'models'], value: [{ id: sol, name: 'Sol' }] }], 7)
  })

  it('stages mode for an explicitly official new route, but only a native Save authorizes landing', async () => {
    const f = fixture(namespace({}))
    const card = nativeCard('direct', [astra], true)
    await f.scan()
    await pick(picker(card), 'standard')
    expect(f.state.pending.get('direct')?.get(astra)).toEqual({ efforts: 'keep', [MODE_FIELD]: 'standard' })
    expect(f.mutate).not.toHaveBeenCalled()
    await close(card, 'Save')
    f.join.namespace = namespace({ direct: { ...officialFacts, models: [{ id: astra }] } })
    await f.scan()
    await vi.waitFor(() => expect(f.mutate).toHaveBeenCalledTimes(1))
    expect(f.mutate).toHaveBeenCalledWith(PI_AI_NS, [{ op: 'set', path: ['providers', 'direct', 'models'], value: [{ id: astra, [MODE_FIELD]: 'standard' }] }], 7)
  })

  it('does not land a staged mode when the same row appears without an official Save', async () => {
    const f = fixture(namespace({}))
    const card = nativeCard('direct', [astra], true)
    await f.scan()
    await pick(picker(card), 'pro')
    await close(card, 'Navigate')
    f.join.namespace = namespace({ direct: { ...officialFacts, models: [{ id: astra }] } })
    await f.scan()
    expect(f.state.pending.size).toBe(0)
    expect(f.mutate).not.toHaveBeenCalled()
  })

  it('does not show the picker for a proxy, a partly implicit alias, or a different model', async () => {
    const f = fixture(namespace({
      openai: { ...officialFacts, baseURL: 'https://relay.example/v1', models: [{ id: sol }] },
      alias: { api: officialFacts.api, models: [{ id: sol }] },
      direct: { ...officialFacts, models: [{ id: 'gpt-6.2-other' }] },
    }))
    for (const [route, id] of [['openai', sol], ['alias', sol], ['direct', 'gpt-6.2-other']] as const) {
      const card = nativeCard(route, [id])
      await f.scan()
      expect(card.querySelector('.bre-effort-editor')).not.toBeNull()
      expect(card.querySelector('.bre-mode')).toBeNull()
      await close(card, 'Cancel')
      await f.scan()
    }
  })
})

describe('OpenAI mode raw model storage', () => {
  it('creates the first catalog override without switching a configured built-in route to a manual list', async () => {
    const view = namespace({ openai: { displayName: 'Stock' } }, { openai: { displayName: 'Stock', models: [], modelOverrides: {} } })
    expect(baselineModelStoreOf(view, 'openai')).toEqual({ kind: 'modelOverrides', overrides: {} })
    const f = fixture(view)
    expect(await writeModelRows(f.api, 'openai', [{ modelId: astra, efforts: 'keep', [MODE_FIELD]: 'pro' }])).toEqual([{ ok: true }])
    expect(f.mutate).toHaveBeenCalledWith(PI_AI_NS, [{ op: 'set', path: ['providers', 'openai', 'modelOverrides'], value: { [astra]: { [MODE_FIELD]: 'pro' } } }], 7)
  })

  it('clears a mode-only catalog override without leaving an empty model entry', async () => {
    const view = namespace({ openai: { modelOverrides: { [astra]: { [MODE_FIELD]: 'pro' } } } })
    const f = fixture(view)
    expect(await writeModelRows(f.api, 'openai', [{ modelId: astra, efforts: 'keep', [MODE_FIELD]: null }])).toEqual([{ ok: true }])
    expect(f.mutate).toHaveBeenCalledWith(PI_AI_NS, [{ op: 'set', path: ['providers', 'openai', 'modelOverrides'], value: {} }], 7)
  })

  it('does not take over a mode already declared on the newly saved row or write mode to a route that has become a relay', async () => {
    const f = fixture(namespace({
      openai: { models: [{ id: sol, [MODE_FIELD]: 'standard' }] },
      relay: { api: 'openai-responses', baseURL: 'https://relay.example/v1', models: [{ id: sol }] },
    }))
    await writeModelRows(f.api, 'openai', [{ modelId: sol, efforts: 'keep', [MODE_FIELD]: 'pro', modeOnlyIfAbsent: true }])
    await writeModelRows(f.api, 'relay', [{ modelId: sol, efforts: 'keep', [MODE_FIELD]: 'pro' }])
    expect(f.mutate).not.toHaveBeenCalled()
  })
})
