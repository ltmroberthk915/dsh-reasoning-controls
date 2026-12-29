import { AsyncLocalStorage } from 'node:async_hooks'
import type { Context } from '@deepseek-ai/cordis'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import type {} from '@deepseek-ai/dsh-llm-pi-ai'
import { emptyIndex, installHeaderOverlay, type HeaderOverlay } from './headers-fetch.js'
import {
  isOfficialOpenAIBaseURL, isOpenAIReasoningModeModel, OPENAI_RESPONSES_URL, type OpenAIWireMode,
} from './openai-mode.js'
import { isRecord } from './shared.js'

type Call = Pick<GenerateOptions, 'provider' | 'model'>
type Next = () => AsyncIterable<StreamChunk>
interface ScopedMode extends Call { mode: OpenAIWireMode; verified: boolean }

// GPT-6.2 Sol and Astra cannot turn reasoning off. For old custom ladders,
// leave the default to the endpoint and use the lowest supported explicit
// level for minimal. Never rewrite a future, unfamiliar SDK value.
function compatibleEffort(value: unknown): unknown {
  if (value === 'none' || value === 'off' || value === 'auto') return undefined
  return value === 'minimal' ? 'low' : value
}

// pi-ai pins the top-level effort to medium for dynamic effort models. The
// last update, after any replayed turns, carries the current wire value.
// Pro rejects these items. Only touch the exact SDK effort-only shape.
// Standard retains the dynamic updates, including their original order.
function normalizeEfforts(body: Record<string, unknown>, reasoning: Record<string, unknown>, pro: boolean): boolean {
  const input = body['input']
  let effort = reasoning['effort']
  let changed = false
  if (Array.isArray(input)) body['input'] = input.filter((item: unknown) => {
    if (!isRecord(item) || item['type'] !== 'configuration_update' || Object.keys(item).length !== 2) return true
    const update = item['reasoning']
    if (!isRecord(update) || Object.keys(update).length !== 1) return true
    const value = update['effort']
    if (typeof value !== 'string' || !value.trim()) return true
    if (pro) {
      effort = value
      changed = true
      return false
    }
    const next = compatibleEffort(value)
    if (next === value) return true
    changed = true
    if (next === undefined) return false
    update['effort'] = next
    return true
  })
  const next = compatibleEffort(effort)
  if (next === reasoning['effort']) return changed
  if (next === undefined) delete reasoning['effort']
  else reasoning['effort'] = next
  return true
}

// The shipped OpenAI Node SDK sends a URL and serialized JSON to fetch. Do
// not consume Request bodies or try to recognize other transports.
export function rewriteOpenAIResponses(input: RequestInfo | URL, init: RequestInit | undefined, rule: ScopedMode | null | undefined): RequestInit | undefined {
  if (!rule?.verified || !isOpenAIReasoningModeModel(rule.model) || (typeof input !== 'string' && !(input instanceof URL))
    || String(input) !== OPENAI_RESPONSES_URL || init?.method?.toUpperCase() !== 'POST'
    || typeof init.body !== 'string') return init
  let headers: Headers
  let body: unknown
  try {
    headers = new Headers(init.headers)
    if (!/^application\/json(?:\s*;|$)/i.test(headers.get('content-type') ?? '')) return init
    body = JSON.parse(init.body)
  } catch {
    return init
  }
  if (!isRecord(body) || body['model'] !== rule.model || body['stream'] !== true) return init
  const reasoning = body['reasoning']
  if (reasoning !== undefined && !isRecord(reasoning)) return init
  const next = reasoning ?? {}
  const override = rule.mode !== 'inherit' && next['mode'] !== rule.mode
  if (override) next['mode'] = rule.mode
  const repaired = normalizeEfforts(body, next, rule.mode === 'pro')
  if (!override && !repaired) return init
  if (Object.keys(next).length) body['reasoning'] = next
  else delete body['reasoning']
  headers.delete('content-length')
  return { ...init, headers, body: JSON.stringify(body) }
}

async function* scopedStream(scope: AsyncLocalStorage<ScopedMode | null>, state: ScopedMode | null, next: Next): AsyncIterable<StreamChunk> {
  const iterator = scope.run(state, () => next()[Symbol.asyncIterator]())
  let exhausted = false
  try {
    while (true) {
      const item = await scope.run(state, () => iterator.next())
      if (item.done) { exhausted = true; return }
      yield item.value
    }
  } finally {
    if (!exhausted && iterator.return) await scope.run(state, () => iterator.return!())
  }
}

/** DSH 0.4 exposes route verification, but no request payload hook. The
 * adapter builds each Responses client after the headers waterfall, so the
 * payload shim need only live while a selected request is in flight. */
export function bindOpenAIModeWire(ctx: Context, getMode: (request: Call) => OpenAIWireMode | undefined): void {
  const scope = new AsyncLocalStorage<ScopedMode | null>()
  const active = new Set<ScopedMode>()
  let overlay: HeaderOverlay | undefined
  const release = (): void => {
    overlay?.dispose()
    overlay = undefined
  }

  async function* selectedStream(state: ScopedMode, next: Next): AsyncIterable<StreamChunk> {
    active.add(state)
    try {
      yield* scopedStream(scope, state, next)
    } finally {
      state.verified = false
      active.delete(state)
      if (!active.size) release()
    }
  }

  ctx.on('llm/stream', (request, next) => {
    const mode = isOpenAIReasoningModeModel(request.model) ? getMode(request) : undefined
    // Unselected nested calls must not inherit an outer call's verified mode.
    if (mode === undefined) return scope.getStore() ? scopedStream(scope, null, next) : next()
    return selectedStream({ provider: request.provider, model: request.model, mode, verified: false }, next)
  }, { global: true, prepend: true })
  ctx.on('llm-pi-ai/request-headers', (request, _headers, next) => {
    const state = scope.getStore()
    if (state && active.has(state)) {
      state.verified = request.provider === state.provider && request.model === state.model && isOfficialOpenAIBaseURL(request.baseURL)
      if (state.verified) {
        overlay ??= installHeaderOverlay({
          current: emptyIndex(),
          rewrite: (input, init) => rewriteOpenAIResponses(input, init, scope.getStore()),
        })
      }
    }
    return next()
  }, { global: true })
  ctx.effect(() => () => {
    for (const state of active) state.verified = false
    active.clear()
    release()
  }, 'OpenAI reasoning mode')
}
