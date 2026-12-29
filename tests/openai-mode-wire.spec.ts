import { Context } from '@deepseek-ai/cordis'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import type { SettingsNamespace } from '@deepseek-ai/dsh-settings'
import Schema from '@deepseek-ai/schemastery'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { apply, Config } from '../src/index.js'
import { suggestEfforts } from '../src/knowledge.js'
import { MODE_FIELD, OPENAI_BASE_URL, OPENAI_RESPONSES_URL, modeForCall, supportsOpenAIReasoningMode } from '../src/openai-mode.js'
import { rewriteOpenAIResponses } from '../src/mode-wire.js'

const sol = 'gpt-6.2-sol'
const astra = 'gpt-6.2-astra'
const rule = { provider: 'openai', model: sol, mode: 'pro', verified: true } as const
const body = { model: sol, stream: true, reasoning: { effort: 'medium', summary: 'auto', context: 'all_turns' }, tools: [] }
const init: RequestInit = { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': '300' }, body: JSON.stringify(body) }

describe('DSH 0.4 Cordis waterfalls', () => {
  const row = 'openai-row'
  const profile = Schema.object({ api: Schema.string(), baseURL: Schema.string(), models: Schema.array(Schema.any()), headers: Schema.dict(Schema.string()) })
  const adapterSchema = Schema.object({ providers: Schema.dict(profile).volatile() }).toJSON()
  const route = (mode?: string) => ({
    api: 'openai-responses', baseURL: OPENAI_BASE_URL,
    headers: { 'user-agent': 'unused-override' },
    models: [{ id: sol, [MODE_FIELD]: mode }],
  })
  const original = vi.fn(async (_url: RequestInfo | URL, options?: RequestInit) => {
    expect(new Headers(options?.headers).has('user-agent')).toBe(false)
    const payload = JSON.parse(String(options?.body))
    expect(payload.reasoning.effort).toBe('medium')
    return new Response(payload.reasoning.mode ?? 'inherit')
  })
  let ctx: Context
  let standalone: ReturnType<typeof route> | undefined
  let rowSchema: unknown
  let usesRow: boolean
  beforeEach(() => {
    vi.stubGlobal('fetch', original)
    ctx = new Context()
    standalone = route('pro')
    rowSchema = profile.toJSON()
    usesRow = true
    ctx.provide('llm', {
      listConfigurableProviders: () => usesRow
        ? [{ provider: 'openai', settingsNs: row, settingsPath: [], declared: false }]
        : [{ provider: 'openai', settingsNs: 'llm-pi-ai', settingsPath: ['providers', 'openai'], declared: false }],
    })
    ctx.provide('settings', {
      describe: () => [
        { ns: 'llm-pi-ai', schema: adapterSchema, value: { providers: { openai: route('standard'), alias: route('standard'), unset: route() } } },
        ...(standalone ? [{ ns: row, schema: rowSchema, value: standalone }] : []),
      ],
    })
    apply(ctx)
  })
  afterEach(async () => {
    await ctx.fiber.dispose()
    vi.unstubAllGlobals()
  })

  const readMode = async () => (await fetch(OPENAI_RESPONSES_URL, init)).text()
  function stream(provider: string, beforeSend?: () => Promise<void>, baseURL = OPENAI_BASE_URL) {
    return ctx.waterfall('llm/stream', { provider, model: sol, messages: [] }, async function* (): AsyncIterable<StreamChunk> {
      const headers = new Headers()
      ctx.waterfall('llm-pi-ai/request-headers', { provider, model: sol, baseURL }, headers, () => headers)
      await beforeSend?.()
      yield { type: 'text-delta', index: 0, text: await readMode() }
    })[Symbol.asyncIterator]()
  }
  const result = async (iterator: AsyncIterator<StreamChunk>) => {
    const first = await iterator.next()
    await iterator.next()
    return first.value.text
  }

  it('leaves UA, unrelated requests and automatic writes alone by default', async () => {
    expect(Config({})).toMatchObject({ autofill: false, modalityAutofill: false, defaultGuard: false, uaOverride: false })
    expect(fetch).toBe(original)
    expect(await result(stream('missing', async () => { expect(fetch).toBe(original) }))).toBe('inherit')
    expect(await result(stream('unset'))).toBe('inherit')
    expect(original.mock.calls.at(-1)?.[1]).toBe(init)
    expect(fetch).toBe(original)
    expect(await result(stream('openai', async () => { expect(fetch).toBe(original) }, 'https://relay.invalid/v1'))).toBe('inherit')
  })

  it('reads the active standalone row and follows settings and directory invalidations', async () => {
    expect(await result(stream('openai'))).toBe('pro')
    expect(fetch).toBe(original)
    rowSchema = Schema.object({ api: Schema.string() }).toJSON()
    ctx.emit('settings/document-updated', row as SettingsNamespace, 1)
    expect(await result(stream('openai'))).toBe('inherit')
    standalone = undefined
    ctx.emit('settings/document-updated', row as SettingsNamespace, 2)
    expect(await result(stream('openai'))).toBe('inherit')
    usesRow = false
    ctx.emit('llm/adapters-updated')
    expect(await result(stream('openai'))).toBe('standard')
  })

  it('isolates parallel and nested calls and releases the last stream on cancellation', async () => {
    const first = stream('openai', async () => {
      expect(await result(stream('unset'))).toBe('inherit')
    })
    expect((await first.next()).value.text).toBe('pro')
    expect(await readMode()).toBe('inherit')
    expect(await result(stream('alias'))).toBe('standard')
    expect(fetch).not.toBe(original)
    await first.return!()
    expect(fetch).toBe(original)
  })

  it('disposes the overlay on exceptions and plugin unload during a stream', async () => {
    await expect(stream('openai', async () => { throw new Error('cancelled') }).next()).rejects.toThrow('cancelled')
    expect(fetch).toBe(original)
    const pending = stream('openai')
    expect((await pending.next()).value.text).toBe('pro')
    await ctx.fiber.dispose()
    expect(fetch).toBe(original)
    await pending.return!()
  })
})

describe('OpenAI mode route and settings', () => {
  it('supports an inherited stock route or an explicitly official Responses alias', () => {
    expect(supportsOpenAIReasoningMode(sol, undefined, undefined, 'openai')).toBe(true)
    expect(supportsOpenAIReasoningMode(astra, 'openai-responses', OPENAI_BASE_URL + '/', 'alias')).toBe(true)
    expect(supportsOpenAIReasoningMode(astra, undefined, OPENAI_BASE_URL, 'alias')).toBe(false)
    expect(supportsOpenAIReasoningMode(sol, 'openai-completions', OPENAI_BASE_URL, 'openai')).toBe(false)
    expect(supportsOpenAIReasoningMode(sol, 'openai-responses', 'https://relay.invalid/v1', 'openai')).toBe(false)
    expect(supportsOpenAIReasoningMode('gpt-5.5', 'openai-responses', OPENAI_BASE_URL, 'openai')).toBe(false)
  })

  it('reads only the exact saved model from the appropriate storage form', () => {
    const providers = { openai: { models: [{ id: sol, [MODE_FIELD]: 'pro' }, { id: astra, [MODE_FIELD]: 'inherit' }] },
      official: { api: 'openai-responses', baseURL: OPENAI_BASE_URL, modelOverrides: { [sol]: { [MODE_FIELD]: 'standard' } } } }
    expect(modeForCall({ providers }, 'openai', sol)).toBe('pro')
    expect(modeForCall({ providers }, 'openai', astra)).toBe('inherit')
    expect(modeForCall({ providers }, 'official', astra)).toBeUndefined()
    expect(modeForCall({ providers }, 'official', sol)).toBe('standard')
    expect(modeForCall({ providers }, 'constructor', sol)).toBeUndefined()
    expect(modeForCall({ providers }, 'unconfigured', sol)).toBeUndefined()
  })

  it('recommends supported 6.2 effort levels with no none/off and no Responses compat pollution', () => {
    for (const model of [sol, astra]) {
      const suggestion = suggestEfforts(model, { api: 'openai-responses', baseURL: OPENAI_BASE_URL })
      expect(suggestion.efforts).toEqual({ low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh', max: 'max' })
      expect(suggestion.compat).toBeUndefined()
    }
  })
})

describe('Responses wire patch', () => {
  const update = (effort: unknown) => ({ type: 'configuration_update', reasoning: { effort } })

  it.each(['inherit', 'standard', 'pro'] as const)('repairs only legacy effort spellings in %s mode', mode => {
    for (const model of [sol, astra]) {
      for (const effort of ['none', 'off', 'auto', 'minimal']) {
        const payload = { ...body, model, reasoning: { summary: 'auto', effort } }
        const request = { ...init, body: JSON.stringify(payload) }
        const selected = { ...rule, model, mode }
        const patched = rewriteOpenAIResponses(OPENAI_RESPONSES_URL, request, selected)
        expect(JSON.parse(String(patched?.body))).toEqual({
          ...payload, reasoning: {
            summary: 'auto',
            ...(mode === 'inherit' ? {} : { mode }),
            ...(effort === 'minimal' ? { effort: 'low' } : {}),
          },
        })
        expect(rewriteOpenAIResponses(OPENAI_RESPONSES_URL, patched, selected)).toBe(patched)
      }
    }
  })

  it('omits an empty reasoning object when the endpoint should choose both defaults', () => {
    const { reasoning: _, ...payload } = body
    const request = { ...init, body: JSON.stringify({ ...payload, reasoning: { effort: 'none' } }) }
    const patched = rewriteOpenAIResponses(OPENAI_RESPONSES_URL, request, { ...rule, mode: 'inherit' })
    expect(JSON.parse(String(patched?.body))).toEqual(payload)
  })

  it.each(['inherit', 'standard', 'pro'] as const)('normalizes replayed and current dynamic updates for %s', mode => {
    const call = { type: 'function_call', call_id: 'a', name: 'lookup', arguments: '{}' }
    const result = { type: 'function_call_output', call_id: 'a', output: 'ok' }
    const payload = { ...body, input: [update('none'), call, update('high'), result, update('minimal')] }
    const request = { ...init, body: JSON.stringify(payload) }
    const patched = rewriteOpenAIResponses(OPENAI_RESPONSES_URL, request, { ...rule, mode })
    expect(JSON.parse(String(patched?.body))).toEqual({
      ...payload, input: mode === 'pro' ? [call, result] : [call, update('high'), result, update('low')],
      reasoning: {
        ...body.reasoning,
        ...(mode === 'inherit' ? {} : { mode }),
        ...(mode === 'pro' ? { effort: 'low' } : {}),
      },
    })
  })

  it('never forwards an earlier Pro level when the latest dynamic effort is none', () => {
    const payload = { ...body, input: [update('high'), { role: 'user', content: 'next' }, update('none')] }
    const patched = rewriteOpenAIResponses(OPENAI_RESPONSES_URL, { ...init, body: JSON.stringify(payload) }, rule)
    expect(JSON.parse(String(patched?.body))).toEqual({
      ...payload, input: [payload.input[1]], reasoning: { summary: 'auto', context: 'all_turns', mode: 'pro' },
    })
  })

  it('leaves valid inherited requests byte-for-byte intact and never repairs a different model', () => {
    const inherited = { ...rule, mode: 'inherit' } as const
    for (const mode of [undefined, 'standard', 'pro']) {
      const payload = { ...body, reasoning: { ...body.reasoning, mode }, input: [update('high')] }
      const valid = { ...init, body: JSON.stringify(payload, null, 2) }
      expect(rewriteOpenAIResponses(OPENAI_RESPONSES_URL, valid, inherited)).toBe(valid)
    }
    const model = 'gpt-5.5'
    const unrelated = { ...init, body: JSON.stringify({ ...body, model, reasoning: { effort: 'none' } }) }
    expect(rewriteOpenAIResponses(OPENAI_RESPONSES_URL, unrelated, { ...rule, model })).toBe(unrelated)
  })

  it('adds only mode, preserving effort, SDK reasoning metadata and other fields', () => {
    const rewritten = rewriteOpenAIResponses(new URL(OPENAI_RESPONSES_URL), init, rule)
    expect(JSON.parse(String(rewritten?.body))).toEqual({ ...body, reasoning: { ...body.reasoning, mode: 'pro' } })
    expect(new Headers(rewritten?.headers).get('content-length')).toBeNull()
    expect(new Headers(init.headers).get('content-length')).toBe('300')
  })

  it('moves the latest pi-ai effort into Pro and preserves the rest of a multi-turn request', () => {
    const user = { role: 'user', content: 'question' }
    const call = { type: 'function_call', call_id: 'a', name: 'lookup', arguments: '{}' }
    const result = { type: 'function_call_output', call_id: 'a', output: 'ok' }
    const payload = {
      ...body, tools: [{ type: 'function', name: 'lookup' }],
      input: [user, update('low'), call, result, update('xhigh')],
    }
    const request = { ...init, body: JSON.stringify(payload) }
    const patched = rewriteOpenAIResponses(OPENAI_RESPONSES_URL, request, rule)
    expect(JSON.parse(String(patched?.body))).toEqual({
      ...payload, input: [user, call, result], reasoning: { ...body.reasoning, mode: 'pro', effort: 'xhigh' },
    })
    expect(request.body).toBe(JSON.stringify(payload))
    expect(rewriteOpenAIResponses(OPENAI_RESPONSES_URL, patched, rule)).toBe(patched)
  })

  it('normalizes an existing Pro payload without swallowing malformed or unrelated settings', () => {
    const other = [
      update(''), update(null), { type: 'configuration_update', reasoning: { effort: 'low', summary: 'auto' } },
      { ...update('high'), tools: [] }, { type: 'configuration_update', settings: {} },
    ]
    const payload = { ...body, reasoning: { ...body.reasoning, mode: 'pro' }, input: [update('max'), ...other] }
    const patched = rewriteOpenAIResponses(OPENAI_RESPONSES_URL, { ...init, body: JSON.stringify(payload) }, rule)
    expect(JSON.parse(String(patched?.body))).toEqual({
      ...payload, input: other, reasoning: { ...payload.reasoning, effort: 'max' },
    })
  })

  it('preserves dynamic efforts in Standard and never flattens an unverified or third-party request', () => {
    const payload = { ...body, input: [update('low'), { role: 'user', content: 'next' }, update('high')] }
    const request = { ...init, body: JSON.stringify(payload) }
    const standard = { ...rule, mode: 'standard' } as const
    const patched = rewriteOpenAIResponses(OPENAI_RESPONSES_URL, request, standard)
    expect(patched?.body).toBe(JSON.stringify({ ...payload, reasoning: { ...body.reasoning, mode: 'standard' } }))
    expect(rewriteOpenAIResponses(OPENAI_RESPONSES_URL, request, { ...rule, verified: false })).toBe(request)
    expect(rewriteOpenAIResponses('https://relay.invalid/v1/responses', request, rule)).toBe(request)
  })

  it('does nothing for unverified, unrelated, or malformed requests', () => {
    expect(rewriteOpenAIResponses(OPENAI_RESPONSES_URL, init, { ...rule, verified: false })).toBe(init)
    expect(rewriteOpenAIResponses(OPENAI_BASE_URL + '/chat/completions', init, rule)).toBe(init)
    for (const input of ['malformed', JSON.stringify({ ...body, model: astra }), JSON.stringify({ ...body, reasoning: 'unknown' })]) {
      const modified = { ...init, body: input }
      expect(rewriteOpenAIResponses(OPENAI_RESPONSES_URL, modified, rule)).toBe(modified)
    }
  })
})
