// @vitest-environment jsdom
// Adapted from the upstream v0.5.6 scenarios against DSH 0.4's published
// ModelReasoningEfforts, including the host Switch and controlled wire inputs.
import React, { useState } from 'react'
import { createRoot } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { afterEach, expect, it } from 'vitest'
import { ModelReasoningEfforts } from '@deepseek-ai/dsh-client-ui-settings-models/src/client/ModelReasoningEfforts.tsx'
import { driveOfficialReasoningLevels, officialLevelNames } from '../src/client/injection/official-reasoning.js'

const preset = { low: 'low', medium: 'medium', high: 'high' }
const fixed = { levels: ['minimal', 'low', 'medium', 'high', 'xhigh'], levelsOnly: true }
const full = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
let root

function mount(initial, options = {}) {
  const container = document.body.appendChild(document.createElement('div'))
  const drafts = []
  function Card() {
    const [model, setModel] = useState({ id: 'test-model', reasoningEfforts: initial })
    return <ModelReasoningEfforts model={model} levels={full} levelsOnly={false} position={1}
      t={key => key} onChange={next => { drafts.push(next); setModel(next) }} {...options} />
  }
  root = createRoot(container)
  flushSync(() => root.render(<Card />))
  return { container, drafts }
}

afterEach(() => {
  root?.unmount()
  root = undefined
  document.body.replaceChildren()
})

it.each([
  ['opens and arranges levels in escalation order', undefined, { max: 'max', off: null, high: 'high' }, { off: null, high: 'high', max: 'max' }],
  ['changes the default ladder', preset, { high: 'high', max: 'max' }, { high: 'high', max: 'max' }],
  ['fills custom spellings', preset, { low: 'slow', high: 'fast' }, { low: 'slow', high: 'fast' }],
  ['fills an explicit Off value', preset, { off: 'none', high: 'high' }, { off: 'none', high: 'high' }],
  ['removes the explicit Off value', { off: 'none', high: 'high' }, { off: null, high: 'high' }, { off: null, high: 'high' }],
  ['repairs an empty enabled ladder', {}, { max: 'max' }, { max: 'max' }],
  ['closes the block for a non-reasoning model', preset, false, undefined],
])('%s', async (_name, initial, suggested, expected) => {
  const { container, drafts } = mount(initial)
  expect(await driveOfficialReasoningLevels(container, suggested)).toEqual({ status: 'driven', unmet: [] })
  const saved = drafts.at(-1)
  expect(saved.id).toBe('test-model')
  expect(saved.reasoningEfforts).toEqual(expected)
  expect(officialLevelNames(container)).toEqual(Object.keys(expected ?? {}))
})

it('honours fixed protocol values and names excluded levels and spellings', async () => {
  const { container, drafts } = mount(undefined, fixed)
  expect(await driveOfficialReasoningLevels(container, { off: 'none', low: 'slow', high: 'high', max: 'max' }))
    .toEqual({ status: 'driven', unmet: ['off=none', 'low=slow', 'max'] })
  expect(drafts.at(-1).reasoningEfforts).toEqual({ low: 'low', high: 'high' })
})

it('closes a switch it opened if no suggested levels are allowed', async () => {
  const { container, drafts } = mount(undefined, fixed)
  expect(await driveOfficialReasoningLevels(container, { off: null, max: 'max' })).toEqual({ status: 'unavailable' })
  expect(drafts).toHaveLength(2)
  expect(drafts.at(-1)).not.toHaveProperty('reasoningEfforts')
})

it.each([
  ['a matching ladder', preset, {}, 'driven'],
  ['a read-only control', { max: 'max' }, { disabled: true }, 'unavailable'],
  ['an unsupported ladder', { max: 'max' }, fixed, 'unavailable'],
  ['an empty suggestion', {}, {}, 'unavailable'],
  ['an invalid Off-only suggestion', { off: null }, {}, 'unavailable'],
])('does not modify %s', async (_name, suggested, options, status) => {
  const { container, drafts } = mount(preset, options)
  expect((await driveOfficialReasoningLevels(container, suggested)).status).toBe(status)
  expect(drafts).toHaveLength(0)
})

it('stops after the first edit if the host reuses the row for a different model', async () => {
  const { container, drafts } = mount(preset)
  const result = await driveOfficialReasoningLevels(container, { max: 'max' }, undefined, () => drafts.length === 0)
  expect(result.status).toBe('unavailable')
  expect(drafts).toHaveLength(1)
})

it('does not flip a stalled switch twice', async () => {
  const container = document.body.appendChild(document.createElement('div'))
  container.innerHTML = '<div class="modelReasoning" role="group"><button role="switch" aria-checked="false"></button></div>'
  let clicks = 0
  container.querySelector('button').onclick = () => { clicks++ }
  expect((await driveOfficialReasoningLevels(container, preset)).status).toBe('unavailable')
  expect(clicks).toBe(1)
})
