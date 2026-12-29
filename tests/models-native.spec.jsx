// @vitest-environment jsdom
// Exercise the actual 0.4 row and sticky footer. The provider name is outside
// the editor, as it is for a saved row in the desktop Models section.
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { expect, it, vi } from 'vitest'
import { ModelRow } from '@deepseek-ai/dsh-client-ui-settings-models/src/client/ModelRow.tsx'
import { EditorFooter } from '@deepseek-ai/dsh-client-ui-settings-models/src/client/EditorFooter.tsx'
import { zh as host } from '@deepseek-ai/dsh-client-ui-settings-models/src/client/locales.ts'
import { apply } from '../src/client/index.js'
import { zh } from '../src/client/locales.js'
import { fakeApi, makeCtx, makeJoin, waitFor } from './support/composer-fixture.js'

async function withNativeCard(outcome, check, initial = {}) {
  const row = { id: 'gpt-6.2-sol', reasoningEfforts: { high: 'high' }, ...initial }
  const profiles = { openai: { models: [row] } }
  const api = fakeApi(async () => makeJoin(profiles, profiles))
  const h = makeCtx(api)
  const entries = new Map()
  h.ctx.locale.bind = ns => key => (ns === 'settings.models' ? host : zh)[key] ?? key
  h.ctx.slots.register = (options, component) => {
    entries.set(options.name, { component, props: { ...options.inject?.(), t: h.ctx.locale.bind(options.locale) } })
    return () => entries.delete(options.name)
  }
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  const t = key => host[key]
  const capacity = { value: '', placeholder: '', onChange: vi.fn() }
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: false })))
  try {
    apply(h.ctx)
    const { component: Footer, props } = entries.get('settings.models.footer')
    const { component: Extra, props: extra } = entries.get('settings.models.provider-card')
    let finishWrite
    function Section() {
      const [open, setOpen] = useState(true)
      const [expanded, setExpanded] = useState(true)
      const [status, setStatus] = useState('idle')
      const [draft, setDraft] = useState(row)
      const busy = status === 'saving'
      const submit = () => {
        if (outcome === 'saved') {
          profiles.openai.models[0] = draft
          return setOpen(false)
        }
        if (outcome === 'invalid') return setStatus('invalid')
        setStatus('saving')
        finishWrite = () => outcome === 'asyncSaved' ? setOpen(false) : setStatus('refused')
      }
      return (
        <div className="native_section">
          <ul><li className="native_rowCard">
            <span className="native_rowName">Custom name</span>
            <Extra {...extra} provider={{ provider: 'openai', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'openai'] }} />
            {open && <div className="native_editor" data-footer-note={status === 'refused' || undefined}>
              <ModelRow model={draft} rowKey={2} position={1} order={{}} inputField="input"
                reasoningLevels={['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']} disabled={busy}
                expanded={expanded} onToggle={() => setExpanded(value => !value)}
                failures={status === 'invalid' ? new Map([['contextWindow', 'modelContextInvalid']]) : new Map()}
                t={t} contextWindow={capacity} maxTokens={capacity} onChange={setDraft} />
              <EditorFooter t={t} busy={busy} submitDisabled={busy} submitLabelKey="apply"
                submitBusyLabelKey="applying" onSubmit={submit} onCancel={() => setOpen(false)}>
                {status === 'refused' && <p className="native_error">{host.conflict}</p>}
              </EditorFooter>
            </div>}
          </li></ul>
          <Footer {...props} />
        </div>
      )
    }
    flushSync(() => root.render(<Section />))
    await waitFor(() => !!document.querySelector('.bre-effort-editor'))
    const save = Array.from(document.querySelectorAll('button')).find(node => node.textContent === host.apply)
    await check({ api, row, save, root, state: props.page.state, stored: () => profiles.openai.models[0], finishWrite: () => finishWrite() })
  } finally {
    root.unmount()
    h.disposeAll()
    document.body.replaceChildren()
    vi.unstubAllGlobals()
  }
}

it('auto-adapts the actual host draft, preserves manual changes and saves Pro alongside them', async () => {
  await withNativeCard('saved', async ({ api, row, save, stored }) => {
    const editor = document.querySelector('.bre-effort-editor')
    const byText = text => Array.from(editor.querySelectorAll('button')).find(node => node.textContent === text)
    const defaults = () => Array.from(editor.querySelectorAll('select[aria-label^="' + zh.defaultEffortLabel + '"] option'), option => option.value)
    byText('Pro').click()
    await waitFor(() => byText('Pro').getAttribute('aria-selected') === 'true')
    byText(zh.autoAdapt).click()
    await waitFor(() => editor.textContent.includes(zh.officialLevelsDriven))
    await waitFor(() => defaults().includes('max'))
    expect(defaults()).toEqual(['', 'low', 'medium', 'high', 'xhigh', 'max'])
    const image = document.querySelectorAll('fieldset input[type="checkbox"]')[1]
    expect(image.checked).toBe(true)
    image.click()
    const last = Array.from(document.querySelectorAll('.native_editor [class*="modelReasoningRow"] select')).at(-1)
    expect(last.value).toBe('max')
    last.parentElement.querySelector('button').click()
    await waitFor(() => !defaults().includes('max'))
    expect(stored()).toBe(row)
    expect(api.settings.mutate).not.toHaveBeenCalled()
    save.click()
    await waitFor(() => api.settings.mutate.mock.calls.length > 0)
    const expected = { id: row.id, input: ['text'], reasoningEfforts: { low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh' } }
    expect(stored()).toEqual(expected)
    const changes = api.settings.mutate.mock.calls[0][1]
    expect(changes.find(change => change.path.at(-1) === 'models').value[0]).toMatchObject({ ...expected, openaiReasoningMode: 'pro' })
  })
})

it('keeps the default picker in sync with a manual rename on a one-level host card', async () => {
  await withNativeCard('saved', async ({ api }) => {
    const select = document.querySelector('.native_editor [class*="modelReasoningRow"] select')
    select.value = 'low'
    select.dispatchEvent(new Event('change', { bubbles: true }))
    const options = () => Array.from(document.querySelectorAll('.bre-effort-editor select[aria-label^="' + zh.defaultEffortLabel + '"] option'), option => option.value)
    await waitFor(() => options().includes('low'))
    expect(options()).toEqual(['', 'low'])
    expect(api.settings.mutate).not.toHaveBeenCalled()
  })
})

const defaultPicker = () => document.querySelector(`.bre-effort-editor select[aria-label^="${zh.defaultEffortLabel}"]`)
const cardButton = text => Array.from(document.querySelectorAll('.native_editor button')).find(node => node.textContent === text)

function choose(select, value) {
  select.value = value
  select.dispatchEvent(new Event('change', { bubbles: true }))
}

async function reopenRow(state) {
  const toggle = () => document.querySelector(`button[aria-label="${host.modelAdvanced} 1"]`)
  toggle().click()
  // Wait for the plugin to dispose the old portal, not merely hide the select.
  await waitFor(() => state.mounted.size === 0 && !defaultPicker())
  toggle().click()
  await waitFor(() => !!defaultPicker())
}

async function saveRow(save, api) {
  expect(api.settings.mutate).not.toHaveBeenCalled()
  save.click()
  await waitFor(() => api.settings.mutate.mock.calls.length > 0)
  const changes = api.settings.mutate.mock.calls[0][1]
  return changes.find(change => change.path.at(-1) === 'models').value[0]
}

it('keeps a pending high default and Pro across folding the native row until Save', async () => {
  await withNativeCard('saved', async ({ state, api, row, save }) => {
    choose(defaultPicker(), 'high')
    cardButton('Pro').click()
    await waitFor(() => cardButton('Pro').getAttribute('aria-selected') === 'true')
    await reopenRow(state)
    expect(defaultPicker().value).toBe('high')
    expect(cardButton('Pro').getAttribute('aria-selected')).toBe('true')
    expect(await saveRow(save, api)).toEqual({ ...row, defaultEffort: 'high', openaiReasoningMode: 'pro' })
  })
})

it('keeps an explicit default clear across folding and removes the saved field', async () => {
  await withNativeCard('saved', async ({ state, api, save }) => {
    expect(defaultPicker().value).toBe('high')
    cardButton(zh.clearDefaultEffort).click()
    await waitFor(() => defaultPicker().value === '')
    await reopenRow(state)
    expect(defaultPicker().value).toBe('')
    expect(await saveRow(save, api)).not.toHaveProperty('defaultEffort')
  }, { defaultEffort: 'high' })
})

it('restores the default draft even on a model without the OpenAI mode picker', async () => {
  await withNativeCard('saved', async ({ state, api, save, row }) => {
    expect(document.querySelector('.bre-mode')).toBeNull()
    choose(defaultPicker(), 'high')
    await reopenRow(state)
    expect(defaultPicker().value).toBe('high')
    expect(await saveRow(save, api)).toEqual({ ...row, defaultEffort: 'high' })
  }, { id: 'gpt-5.6' })
})

it.each(['rename', 'remove'])('clears the selected default after native %s without losing a pending mode', async action => {
  await withNativeCard('saved', async ({ state, api, save }) => {
    expect(defaultPicker().value).toBe('high')
    cardButton('Pro').click()
    await waitFor(() => cardButton('Pro').getAttribute('aria-selected') === 'true')
    if (action === 'rename') {
      choose(document.querySelector(`select[aria-label="${host.modelReasoningLevel} 2"]`), 'low')
    } else {
      document.querySelector(`button[aria-label="${host.modelReasoningRemove} high"]`).click()
    }
    await waitFor(() => !Array.from(defaultPicker().options).some(option => option.value === 'high'))
    expect(defaultPicker().value).toBe('')
    await reopenRow(state)
    expect(defaultPicker().value).toBe('')
    const saved = await saveRow(save, api)
    expect(saved).not.toHaveProperty('defaultEffort')
    expect(saved.openaiReasoningMode).toBe('pro')
    expect(saved.reasoningEfforts).toEqual(action === 'rename' ? { medium: 'medium', low: 'low' } : { medium: 'medium' })
  }, { reasoningEfforts: { medium: 'medium', high: 'high' }, defaultEffort: 'high' })
})

it('reconciles a deleted native level when Save beats the next editor scan', async () => {
  await withNativeCard('saved', async ({ api, save }) => {
    flushSync(() => document.querySelector(`button[aria-label="${host.modelReasoningRemove} high"]`).click())
    const saved = await saveRow(save, api)
    expect(saved).not.toHaveProperty('defaultEffort')
    expect(saved.reasoningEfforts).toEqual({ medium: 'medium' })
  }, { reasoningEfforts: { medium: 'medium', high: 'high' }, defaultEffort: 'high' })
})

it('does not resurrect a deleted native level when discarding plugin changes', async () => {
  await withNativeCard('saved', async ({ api, save }) => {
    cardButton('Pro').click()
    await waitFor(() => cardButton('Pro').getAttribute('aria-selected') === 'true')
    document.querySelector(`button[aria-label="${host.modelReasoningRemove} high"]`).click()
    await waitFor(() => defaultPicker().value === '')
    flushSync(() => cardButton(zh.reset).click())
    expect(defaultPicker().value).toBe('')
    expect(cardButton(zh.reset).disabled).toBe(true)
    const saved = await saveRow(save, api)
    expect(saved).not.toHaveProperty('defaultEffort')
    expect(saved).not.toHaveProperty('openaiReasoningMode')
  }, { reasoningEfforts: { medium: 'medium', high: 'high' }, defaultEffort: 'high' })
})

it('withdraws a pending default when its level is deleted before the first save', async () => {
  await withNativeCard('saved', async ({ api, save }) => {
    choose(defaultPicker(), 'high')
    cardButton('Pro').click()
    await waitFor(() => cardButton('Pro').getAttribute('aria-selected') === 'true')
    document.querySelector(`button[aria-label="${host.modelReasoningRemove} high"]`).click()
    await waitFor(() => defaultPicker().value === '')
    const saved = await saveRow(save, api)
    expect(saved).not.toHaveProperty('defaultEffort')
    expect(saved.openaiReasoningMode).toBe('pro')
  }, { reasoningEfforts: { medium: 'medium', high: 'high' } })
})

it('can discard a restored default draft and cancel later edits without writing either', async () => {
  await withNativeCard('saved', async ({ state, api, row, stored }) => {
    choose(defaultPicker(), 'high')
    await reopenRow(state)
    expect(defaultPicker().value).toBe('high')
    cardButton(zh.reset).click()
    await waitFor(() => defaultPicker().value === 'medium')
    expect(state.queued.size).toBe(0)
    cardButton(zh.clearDefaultEffort).click()
    await waitFor(() => defaultPicker().value === '')
    cardButton(host.cancel).click()
    await waitFor(() => state.editing === false && !state.flushing)
    expect(state.queued.size).toBe(0)
    expect(stored()).toBe(row)
    expect(api.settings.mutate).not.toHaveBeenCalled()
  }, { reasoningEfforts: { medium: 'medium', high: 'high' }, defaultEffort: 'medium' })
})

it('ignores a suggestion that arrives after the official card closed', async () => {
  await withNativeCard('saved', async ({ api, state }) => {
    let resolveProbe
    fetch.mockImplementationOnce(() => new Promise(resolve => { resolveProbe = resolve }))
    const adapt = Array.from(document.querySelectorAll('.bre-effort-editor button')).find(node => node.textContent === zh.autoAdapt)
    adapt.click()
    await waitFor(() => !!resolveProbe)
    const cancel = Array.from(document.querySelectorAll('.native_editor button')).find(node => node.textContent === host.cancel)
    cancel.click()
    await waitFor(() => !adapt.isConnected)
    resolveProbe({ ok: false })
    await waitFor(() => state.editing === false && !state.flushing)
    expect(state.queued.size).toBe(0)
    expect(state.pending.size).toBe(0)
    expect(api.settings.mutate).not.toHaveBeenCalled()
  })
})

it.each(['saved', 'asyncSaved'])('keeps native controls and commits once after host success (%s)', async outcome => {
  await withNativeCard(outcome, async ({ api, row, save, finishWrite, state }) => {
    const editor = document.querySelector('.bre-effort-editor')
    expect(editor.querySelectorAll('input[type="checkbox"]')).toHaveLength(0)
    expect(document.querySelectorAll('fieldset input[type="checkbox"]')).toHaveLength(2)
    expect(document.querySelectorAll('.native_editor [role="switch"]')).toHaveLength(1)
    expect(document.querySelectorAll('.bre-slider-setting [role="switch"]')).toHaveLength(1)
    const tab = editor.querySelector('[role="tab"]')
    tab.focus()
    tab.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }))
    await waitFor(() => document.activeElement?.textContent === 'Pro')
    expect(api.settings.mutate).not.toHaveBeenCalled()
    save.click()
    if (outcome === 'asyncSaved') {
      await waitFor(() => save.disabled && save.textContent === host.applying)
      expect(state.committing.size).toBe(0)
      expect(api.settings.mutate).not.toHaveBeenCalled()
      finishWrite()
    }
    await waitFor(() => api.settings.mutate.mock.calls.length > 0)
    expect(api.settings.mutate).toHaveBeenCalledExactlyOnceWith('llm-pi-ai', [
      { op: 'set', path: ['providers', 'openai', 'models'], value: [{ ...row, openaiReasoningMode: 'pro' }] },
    ], 1)
  })
})

it.each(['invalid', 'refused'])('discards Pro on leaving Models after a failed host save (%s)', async outcome => {
  await withNativeCard(outcome, async ({ api, save, root, state, finishWrite }) => {
    const pro = Array.from(document.querySelectorAll('.bre-mode [role="tab"]')).find(tab => tab.textContent === 'Pro')
    pro.click()
    await waitFor(() => pro.getAttribute('aria-selected') === 'true')
    expect(state.editing).toBe(true)
    expect(api.settings.mutate).not.toHaveBeenCalled()
    save.click()
    if (outcome === 'invalid') {
      await waitFor(() => !!document.querySelector('.native_editor input[aria-invalid="true"]'))
    } else {
      await waitFor(() => save.disabled && save.textContent === host.applying)
      finishWrite()
      await waitFor(() => !save.disabled && document.querySelector('.native_error')?.textContent === host.conflict)
    }
    expect(save.isConnected).toBe(true)
    expect(state.committing.size).toBe(0)
    // Navigate away without clicking Cancel. Wait for the same idle pass that
    // would normally persist a mode after a successful close of this editor.
    flushSync(() => root.render(null))
    await waitFor(() => state.editing === false && !state.flushing)
    expect(api.settings.mutate).not.toHaveBeenCalled()
  })
})
