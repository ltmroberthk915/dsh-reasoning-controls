// Offline integration with the target DSH installation. HTTP is captured
// in memory or sent to loopback, using a synthetic credential.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { after, test } from 'node:test'

assert.ok(process.env.DSH_WIRE_FIXTURE, 'set DSH_WIRE_FIXTURE to the extracted node_modules parent')
// Install the fail-closed default before importing any SDK that may cache fetch.
// Only the first fixture has access to the original fetch, with a literal local URL.
const loopbackFetch = globalThis.fetch
globalThis.fetch = async () => { throw new Error('Uncaptured fetch in offline wire fixture') }
after(() => { globalThis.fetch = loopbackFetch })
const plugin = await import(process.env.DSH_WIRE_PLUGIN
  ? pathToFileURL(resolve(process.env.DSH_WIRE_PLUGIN)).href
  : new URL('../lib/index.js', import.meta.url).href)
const load = async (path) => import(pathToFileURL(resolve(process.env.DSH_WIRE_FIXTURE, 'node_modules', path)).href)
const { Context } = await load('@deepseek-ai/cordis/lib/index.js')
const { streamSimple } = await load('@earendil-works/pi-ai/dist/api/openai-responses.js')
const { LlmRuntime } = await load('@deepseek-ai/dsh-llm/lib/index.js')
const adapter = await load('@deepseek-ai/dsh-llm-pi-ai/lib/index.js')
const official = 'https://api.openai.com/v1'
const model = {
  id: 'gpt-6.2-sol', name: 'GPT-6.2 Sol', api: 'openai-responses', provider: 'openai', baseUrl: official,
  reasoning: true, thinkingLevelMap: { off: null, low: 'low', medium: 'medium', high: 'high' }, input: ['text'],
  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 1_050_000, maxTokens: 128_000,
}

test('built host reads model mode on the next call and the installed SDK serializes both knobs', async () => {
  const captures = []
  const server = createServer(async (req, res) => {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    captures.push({ body: JSON.parse(Buffer.concat(chunks)), path: req.url })
    res.writeHead(400, { 'content-type': 'application/json' }).end('{"error":{"message":"fixture","type":"invalid_request_error"}}')
  })
  await new Promise((resolve, reject) => server.listen(0, '127.0.0.1', resolve).once('error', reject))
  const offlineDefault = globalThis.fetch
  const local = `http://127.0.0.1:${server.address().port}/v1/responses`
  const offlineFetch = (input, init) => {
    assert.equal(String(input), `${official}/responses`)
    return loopbackFetch(local, init)
  }
  globalThis.fetch = offlineFetch
  const ctx = new Context()
  let mode
  const overlay = { disabled: true, options: { name: '@zhourenke/dsh-reasoning-mode' } }
  ctx.provide('loader', { entries: () => [overlay] })
  ctx.provide('settings', {
    describe: () => [{ ns: 'llm-pi-ai', value: { providers: { openai: { models: [{ id: model.id, openaiReasoningMode: mode }] } } } }],
  })
  const setMode = (value) => { mode = value; ctx.emit('settings/document-updated', 'llm-pi-ai') }
  const call = async (effort, { provider = 'openai', verifiedBase = official } = {}) => {
    const request = Object.freeze({ provider, model: model.id })
    const output = ctx.waterfall({}, 'llm/stream', request, async function* () {
      const headers = new Headers()
      ctx.waterfall('llm-pi-ai/request-headers', { ...request, baseURL: verifiedBase }, headers, () => headers)
      yield* streamSimple(model, { messages: [{ role: 'user', content: 'fixture', timestamp: 0 }] }, {
        apiKey: 'fixture-never-sent-to-openai', ...(effort === undefined ? {} : { reasoning: effort }), maxRetries: 0,
      })
    })
    for await (const _ of output) { /* Drain the SDK stream. */ }
  }
  let fiber
  try {
    await call('medium')
    fiber = ctx.plugin(plugin, { autofill: false, modalityAutofill: false, uaOverride: false, defaultGuard: false })
    await fiber.await()
    await call('medium')
    setMode('pro')
    await call('medium')
    await call('high')
    await call(undefined)
    await call('medium', { verifiedBase: 'https://relay.invalid/v1' })
    await call('low', { provider: 'another-route' })
    setMode('standard')
    await call('high')
    setMode(undefined)
    await call('medium')
    setMode('pro')
    overlay.disabled = false
    await call('high')
    overlay.disabled = true
    await call('medium')
    await fiber.dispose()
    assert.equal(globalThis.fetch, offlineFetch)
    await call('medium')
    assert.deepEqual(captures.map(({ path }) => path), Array(12).fill('/v1/responses'))
    assert.deepEqual(captures.map(({ body }) => body.reasoning), [
      { effort: 'medium', summary: 'auto' }, { effort: 'medium', summary: 'auto' },
      { effort: 'medium', summary: 'auto', mode: 'pro' }, { effort: 'high', summary: 'auto', mode: 'pro' },
      { mode: 'pro' }, { effort: 'medium', summary: 'auto' }, { effort: 'low', summary: 'auto' },
      { effort: 'high', summary: 'auto', mode: 'standard' }, { effort: 'medium', summary: 'auto' },
      { effort: 'high', summary: 'auto' }, { effort: 'medium', summary: 'auto', mode: 'pro' },
      { effort: 'medium', summary: 'auto' },
    ])
  } finally {
    if (globalThis.fetch !== offlineFetch) await fiber?.dispose()
    globalThis.fetch = offlineDefault
    await new Promise((resolve) => server.close(resolve))
  }
})

// The real catalog enables supportsMidConvoEffort, unlike the plain model
// above. Exercise the entire adapter and observe the final serialized request.
test('DSH catalog keeps Standard dynamic and sends the current effort directly for Pro', async () => {
  const ladder = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max']
  const levels = Object.fromEntries(ladder.map(level => [level, level]))
  const models = [
    { id: 'gpt-6.2-sol', reasoningEfforts: { off: null, ...levels } },
    { id: 'gpt-6.2-astra', reasoningEfforts: levels },
  ]
  const profile = { baseURL: official, apiKeyEnv: 'DSH_OFFLINE_FIXTURE', models }
  const section = { providers: { openai: profile } }
  const ctx = new Context()
  const key = 'sk-offline-fixture'
  ctx.provide('credentials', { resolve: async ref => ref === profile.apiKeyEnv ? { value: key, source: 'env' } : undefined })
  ctx.provide('settings', {
    describe: () => [{ ns: 'llm-pi-ai', value: section }],
    configure: () => () => {},
  })
  const fibers = []
  const mount = async (mod, config = {}) => {
    const fiber = ctx.plugin(mod, config)
    fibers.unshift(fiber)
    await fiber.await()
  }
  const original = globalThis.fetch
  const captured = []
  const capture = async (url, init) => {
    assert.equal(String(url), official + '/responses')
    assert.equal(init.method, 'POST')
    assert.ok(new Headers(init.headers).get('authorization') === 'Bearer ' + key)
    captured.push(init.body)
    return Response.json({ error: { type: 'invalid_request_error', message: 'offline' } }, { status: 400 })
  }
  globalThis.fetch = capture
  const send = async (row, level, mode) => {
    if (mode === undefined) delete row.openaiReasoningMode
    else row.openaiReasoningMode = mode
    ctx.emit('settings/document-updated', 'llm-pi-ai')
    const request = {
      provider: 'openai', model: row.id,
      ...(level === undefined ? {} : { reasoningEffort: level }),
      messages: [{ role: 'user', content: [{ type: 'text', text: 'test' }] }],
      maxTokens: 16,
    }
    for await (const _ of ctx.llm.stream(request)) { /* Drain the offline failure. */ }
    assert.equal(globalThis.fetch, capture)
    assert.equal(captured.length, 1, [row.id, level, mode].join(' '))
    return JSON.parse(captured.pop())
  }
  try {
    await mount(LlmRuntime)
    await mount(adapter, structuredClone(section))
    await mount(plugin, { autofill: false, modalityAutofill: false, uaOverride: false, defaultGuard: false })
    for (const row of models) {
      for (const level of [undefined, ...Object.keys(row.reasoningEfforts)]) {
        const base = await send(row, level, undefined)
        const standard = await send(row, level, 'standard')
        const pro = await send(row, level, 'pro')
        const updates = base.input.filter(item => item.type === 'configuration_update')
        const dynamic = ladder.includes(level)
        // Both models reject "none". A legacy minimal choice maps to low.
        const expected = dynamic ? level === 'minimal' ? 'low' : level : undefined
        assert.equal(base.model, row.id)
        assert.equal(base.reasoning?.mode, undefined)
        assert.deepEqual(updates.map(item => item.reasoning.effort), dynamic ? [expected] : [])
        assert.equal(base.reasoning?.effort, dynamic ? 'medium' : undefined)
        assert.deepEqual(standard, { ...base, reasoning: { ...base.reasoning, mode: 'standard' } })
        assert.deepEqual(pro, {
          ...base,
          input: base.input.filter(item => item.type !== 'configuration_update'),
          reasoning: { ...base.reasoning, mode: 'pro', ...(expected === undefined ? {} : { effort: expected }) },
        })
      }
    }
  } finally {
    try {
      for (const fiber of fibers) await fiber.dispose()
    } finally {
      globalThis.fetch = original
    }
  }
})
