/**
 * Host half of dsh-reasoning-controls.
 *
 * Apply explicit Responses modes per dispatch. Optional autofill uses verified
 * knowledge-base entries for models that lack a reasoningEfforts declaration.
 *
 * @module dsh-reasoning-controls
 */

import type { Context } from '@deepseek-ai/cordis'
// Type-only: the `declare module '@deepseek-ai/cordis'` merge that types
// `ctx.settings` as the profile-form service. `describe()` returns one
// descriptor per active entry: an ARRAY, not the wire `{namespaces}` envelope.
// The kernel ships no `settingsNamespace` value export (it is a private parse
// + a compile-time SettingsNamespaceInput); the brand is a compile-time
// concept, so a typed constant is enough.
import type { SettingsNamespace } from '@deepseek-ai/dsh-settings'
import Schema from '@deepseek-ai/schemastery'
import { AUTOFILL_CONFIG_PATH, HEADERS_CONFIG_PATH, PI_AI_NS, PLUGIN_ID, PROBE_PATH } from './constants.js'
import { suggestEfforts } from './knowledge.js'
import type { ReasoningEfforts } from './knowledge.js'
import { resolveGuardEffort } from './guard.js'
import { isRecord, looksLikeCompatRefusal, routeFactsOf } from './shared.js'
import { buildUserAgentIndex, emptyIndex, type UserAgentIndex } from './headers-core.js'
import { headerOverlayInstalled, installHeaderOverlay, type OverlaySource } from './headers-fetch.js'
import { detectHeaderConflicts, type HeaderConflictReport } from './headers-conflict.js'
import { modeForCall } from './openai-mode.js'
import { bindOpenAIModeWire } from './mode-wire.js'
import { assertCompatiblePlugins, conflictingPlugin } from './coexistence.js'
// The knowledge-base patch builder lives in its own module: the browser half
// builds the SAME patch from its own idle-time read, so one suggestion can
// never produce two different documents.
import { buildAutofillPatch, stripNewCompatKeysDeep } from './autofill.js'

/** Re-exported so the package entry keeps naming the patch builder. */
export { buildAutofillPatch }

/** Stable plugin id, matching the cordis.patch.yml row and the bundle id. */
export const name = PLUGIN_ID

/** Hard dependencies: the loader waits for these before calling apply. */
export const inject = ['settings']

/** The branded settings namespace this plugin reads and fills. */
const PI_NS = PI_AI_NS as SettingsNamespace

/**
 * Exponential backoff for the boot fill: llm-pi-ai may register its namespace
 * well after this plugin on a slow start, and registration emits no event of
 * its own — the schedule must outlast a realistically slow profile instead of
 * giving up after a few flat seconds.
 */
const BOOT_RETRY_DELAYS_MS = [1_000, 2_000, 4_000, 8_000, 16_000, 30_000] as const

/** Probe fetch budget: a gateway that cannot answer /models in 15s will not answer the composer either. */
const PROBE_TIMEOUT_MS = 15_000

/**
 * Plugin configuration, supplied through the profile's cordis layer
 * (the row's `config:` block). Every tunable two deployments may want
 * to set differently lives here rather than as a code constant.
 */
export interface Config {
  /** Auto-fill undeclared models with a verified knowledge-base match (default false). */
  autofill?: boolean
  /**
   * Whether the auto-fill above also fills the input-modality declaration
   * (default false). Effort auto-fill is governed by {@link autofill} alone.
   */
  modalityAutofill?: boolean
  /** Upstream fetch timeout for the raw /models probe route, in milliseconds (default 15000). */
  probeTimeoutMs?: number
  /**
   * Boot-fill retry backoff schedule in milliseconds; an empty list means
   * "try exactly once" (default [1000, 2000, 4000, 8000, 16000, 30000]).
   */
  bootRetryDelaysMs?: number[]
  /**
   * Rewrite effort-less calls to forced-thinking ladders into the ladder's
   * vendor default (default false). Only the request class that today becomes
   * `thinking: {type: disabled}` on a ladder that cannot switch thinking off
   * is rewritten (issue #2); everything else passes through byte-identical.
   */
  defaultGuard?: boolean
  /**
   * Take over `user-agent` at the fetch layer for every route whose `headers`
   * declare one (default false). The official adapter drops a profile
   * `user-agent` in favour of the harness attribution, so a gateway that
   * fingerprints the client identity never sees the configured value; this
   * overlay is the only seam that can send it (issue #12). Inert unless a route
   * actually declares a `user-agent`; turn it off to leave the wire to another
   * plugin that rewrites the same surface.
   */
  uaOverride?: boolean
}

/** Schemastery schema: Cordis validates the row config and fills defaults before apply(). */
export const Config: Schema<Config> = Schema.object({
  autofill: Schema.boolean().default(false),
  modalityAutofill: Schema.boolean().default(false),
  probeTimeoutMs: Schema.natural().min(1).default(PROBE_TIMEOUT_MS),
  bootRetryDelaysMs: Schema.array(Schema.natural().min(1)).default([...BOOT_RETRY_DELAYS_MS]),
  defaultGuard: Schema.boolean().default(false),
  uaOverride: Schema.boolean().default(false),
})

interface CredentialsService {
  resolve(ref: string): Promise<{ value?: string } | undefined>
}

/** Narrow view of DSH 0.4 HostConnectionFetch, supplied by the active profile. */
interface HostConnection {
  readonly fetch: {
    register(route: {
      path: string
      methods: readonly ['GET']
      requestBody: 'buffered'
      fetch(request: Request): Promise<Response>
    }): () => Promise<void>
  }
}

function json(status: number, body: unknown): Response {
  return Response.json(body, { status, headers: { 'cache-control': 'private, no-store' } })
}

class OversizedListingError extends Error {}

/**
 * A URL safe to echo in responses: a baseURL may carry userinfo
 * (https://user:pass@host), and failure messages must never repeat it.
 */
function displayUrl(raw: string): string {
  try {
    const url = new URL(raw)
    url.username = ''
    url.password = ''
    url.search = ''
    url.hash = ''
    return url.toString()
  } catch {
    return 'configured endpoint'
  }
}

/**
 * Probe-listing URL, mirroring the harness's own model discovery:
 * OpenAI-compatible protocols list at
 * `{baseURL}/models`; Anthropic Messages uses its native route at
 * `{root}/v1/models?limit=1000`, where the root is the base without trailing
 * slashes and without one trailing `/v1` segment (gateway documentation
 * publishes both spellings of the same root). Only this listing URL
 * normalizes that segment.
 */
function probeListingUrl(baseURL: string, api: string): string {
  const base = baseURL.replace(/\/+$/, '')
  if (api !== 'anthropic-messages') return `${base}/models`
  const root = base.endsWith('/v1') ? base.slice(0, -3) : base
  return `${root}/v1/models?limit=${String(ANTHROPIC_MODEL_LIMIT)}`
}

/** Protocols whose model listing this module can read (the harness discovery set). */
const LISTABLE_PROTOCOLS: ReadonlySet<string> = new Set([
  'anthropic-messages',
  'openai-completions',
  'openai-responses',
])

/** Stable API version required by Anthropic's model-listing endpoint. */
const ANTHROPIC_VERSION = '2023-06-01'

/** Largest model-list page accepted by Anthropic's public endpoint. */
const ANTHROPIC_MODEL_LIMIT = 1000

/**
 * Compose the raw-models probe request's headers, mirroring the discipline of
 * the harness's own model discovery: the provider
 * profile's configured request headers form the base (deployment-owned
 * credentials like `x-api-key` ride along), `accept` is always JSON, and a
 * resolved credential's Bearer overwrites a profile `authorization` — which
 * survives only when no credential resolves (a route may authenticate through
 * its configured headers alone). Anthropic Messages answers through
 * `x-api-key` plus a fixed `anthropic-version`, and its Bearer arm is never
 * used (a profile `authorization` survives untouched there, exactly as the
 * official discovery leaves it). Entries Fetch would refuse are dropped
 * rather than failing the probe. Harness attribution headers are deliberately
 * not sent — this is a same-origin diagnostic, not a harness request.
 * @param profileHeaders - the profile's raw `headers` dict (simply absent
 *   on older documents).
 * @param apiKey - the resolved credential, when one resolved.
 * @param api - the profile's wire protocol.
 */
export function composeProbeHeaders(
  profileHeaders: unknown,
  apiKey: string | undefined,
  api: string,
): Record<string, string> {
  const headers = new Headers()
  if (isRecord(profileHeaders)) {
    for (const [name, value] of Object.entries(profileHeaders)) {
      if (typeof value !== 'string') continue
      try {
        headers.set(name, value)
      } catch {
        // Unrepresentable as a Fetch header: skip the entry, keep probing.
      }
    }
  }
  headers.set('accept', 'application/json')
  if (api === 'anthropic-messages') {
    headers.set('anthropic-version', ANTHROPIC_VERSION)
    if (apiKey !== undefined) headers.set('x-api-key', apiKey)
  } else if (apiKey !== undefined) {
    headers.set('authorization', `Bearer ${apiKey}`)
  }
  return Object.fromEntries(headers.entries())
}

/**
 * Read a listing reply body, refusing one that outgrows the ceiling (the same
 * bound the official discovery applies). A declared length is checked first
 * so an honest server is turned away without transferring anything; the
 * accumulated total is what actually enforces the bound.
 */
async function readBounded(response: Response, url: string): Promise<string> {
  const declared = Number(response.headers.get('content-length') ?? Number.NaN)
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    await response.body?.cancel()
    throw new OversizedListingError(`${displayUrl(url)} overshoots the ${MAX_RESPONSE_BYTES}-byte listing ceiling`)
  }
  if (response.body === null) return ''
  const reader = response.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > MAX_RESPONSE_BYTES) throw new OversizedListingError(`${displayUrl(url)} overshoots the ${MAX_RESPONSE_BYTES}-byte listing ceiling`)
      chunks.push(value)
    }
  } finally {
    await reader.cancel().catch(() => {
      // Cancel after a drained read, or after this function walked away from
      // an oversized one, is cleanup; the reply is already decided either way.
    })
  }
  const body = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return new TextDecoder().decode(body)
}

/** Largest listing reply the probe accepts (same bound as official discovery). */
const MAX_RESPONSE_BYTES = 4 * 1024 * 1024

/**
 * Normalize a supported listing reply into one entry array, mirroring the
 * official parser: the standard `data` array takes precedence; the
 * enriched `models` map uses each property key as the endpoint-facing id
 * (the nested `id` only falls back for an empty key — gateways may put a
 * canonical identity there instead of the alias they accept on requests);
 * only object-valued map entries are models, and entries without a usable id
 * are dropped. Returns undefined when the listing names neither shape.
 */
function listingEntries(body: unknown): Record<string, unknown>[] | undefined {
  const listing = isRecord(body) ? body : {}
  const data = listing['data']
  if (Array.isArray(data)) return data.filter(isRecord)
  const models = listing['models']
  if (isRecord(models)) {
    return Object.entries(models)
      .filter(([, raw]) => isRecord(raw))
      .map(([key, raw]) => {
        // The map key is the endpoint-facing id, but an EMPTY key falls back
        // to the entry's own id exactly as the official parser's
        // label(key, entry.id) does — gateways may put the canonical identity
        // there instead of the alias they accept on requests.
        const entry = raw as Record<string, unknown>
        const ownId = typeof entry['id'] === 'string' && entry['id'].length > 0 ? entry['id'] : ''
        return { ...entry, id: key.length > 0 ? key : ownId }
      })
      .filter(entry => typeof entry['id'] === 'string' && entry['id'].length > 0)
  }
  return undefined
}

/**
 * The llm-service surface the default-guard wraps: only the two dispatch
 * entries, typed structurally so no new dependency is needed.
 */
interface LlmDispatchLike {
  prepareCall(config: Record<string, unknown>, signal?: unknown): Promise<Record<string, unknown>>
  stream(options: Record<string, unknown>): AsyncIterable<unknown>
}

/**
 * What the default guard has done in this process, for the status route.
 *
 * The wrap is process-wide and leaves no trace in the settings document, so
 * "the feature is enabled" and "the feature ever fires" would otherwise be
 * indistinguishable -- which is what made this takeover hard to keep honest.
 */
export interface GuardReport {
  /** Whether the wrap is enabled by configuration. */
  enabled: boolean
  /** Whether the llm dispatch entries are currently wrapped. */
  installed: boolean
  /** Effort-less calls naming a route and a model that the guard examined. */
  inspected: number
  /** Calls it rewrote with the ladder's vendor default. */
  injected: number
  /** The most recent rewrite, so a reviewer can see that it fires at all. */
  lastInjection?: { provider: string; model: string; level: string }
}

/**
 * Fill one call config with the vendor default when it names no effort and
 * its declared ladder cannot switch thinking off (issue #2).
 *
 * Reads the resolved pi-ai section (never the user layer -- this only reads).
 * Fails open: any unreadable shape returns the config untouched, reproducing
 * today's behavior exactly.
 * @param report - the guard's running account of what it examined and rewrote.
 */
function guardCallConfig(cfg: Record<string, unknown>, section: unknown, report: GuardReport): Record<string, unknown> {
  try {
    if (typeof cfg['reasoningEffort'] !== 'undefined') return cfg
    const provider = cfg['provider']
    const modelId = cfg['model']
    if (typeof provider !== 'string' || typeof modelId !== 'string') return cfg
    // Counted from here on: an effort-less call that names what it talks to is
    // exactly the population this guard exists to judge. Every refusal below
    // (an unreadable section, an unlisted model, a ladder that can switch
    // thinking off) raises `inspected` without raising `injected`, so a
    // deployment where the guard never fires is visible instead of silent.
    report.inspected += 1
    if (!isRecord(section)) return cfg
    const providers = section['providers']
    if (!isRecord(providers)) return cfg
    const profile = providers[provider]
    if (!isRecord(profile)) return cfg
    const rawModels = profile['models']
    if (!Array.isArray(rawModels)) return cfg
    const row = rawModels.find((candidate): candidate is Record<string, unknown> =>
      isRecord(candidate) && candidate['id'] === modelId)
    if (row === undefined || !isRecord(row['reasoningEfforts'])) return cfg
    const profileDefault = typeof profile['reasoning'] === 'string' ? profile['reasoning'] : undefined
    const facts = routeFactsOf({ providers: { [provider]: profile } }, provider)
    const suggestion = suggestEfforts(modelId, facts)
    const level = resolveGuardEffort({
      declared: row['reasoningEfforts'] as ReasoningEfforts,
      vendorDefault: suggestion.defaultEffort,
      profileDefault,
      requested: undefined,
    })
    if (level === undefined) return cfg
    report.injected += 1
    report.lastInjection = { provider, model: modelId, level }
    return { ...cfg, reasoningEffort: level }
  } catch {
    return cfg
  }
}

/**
 * Bind the mode hooks, optional boot fill and settings routes.
 * @param ctx - host context.
 */
export function apply(ctx: Context, config: Config = {}): void {
  assertCompatiblePlugins(ctx)
  // Cordis fills schema defaults; direct calls (tests) may omit fields.
  const resolved = {
    autofill: config.autofill === true,
    modalityAutofill: config.modalityAutofill === true,
    probeTimeoutMs: config.probeTimeoutMs ?? PROBE_TIMEOUT_MS,
    bootRetryDelaysMs: config.bootRetryDelaysMs ?? [...BOOT_RETRY_DELAYS_MS],
    defaultGuard: config.defaultGuard === true,
    uaOverride: config.uaOverride === true,
  }

  // The guard's own account of what it did. The wrap is process-wide, so this
  // is the only place a deployment can tell "installed" from "ever fired"; the
  // status route below serves it.
  const guardReport: GuardReport = {
    enabled: resolved.defaultGuard,
    installed: false,
    inspected: 0,
    injected: 0,
  }

  // Module-level `inject` already guarantees the settings service; using it
  // directly (instead of a redundant inner ctx.inject) keeps one dependency
  // declaration as the single source of truth.
  const settings = ctx.settings
  const otherOwners = () => (ctx.get('llm', false)?.listConfigurableProviders() ?? [])
    .filter(entry => entry.settingsNs !== PI_NS)

  // The guard and probe route read the pi-ai section through this cached
  // closure slot. Describing every active form on every model call is both
  // needless work and, on 0.1.7+, can publish revision invalidation; retain the
  // last resolved section until the settings document reports that it moved.
  let piSectionCache: unknown
  let piSectionCached = false
  const watchedNamespaces = new Set<string>([PI_NS])
  const piSection = (): unknown => {
    if (piSectionCached) return piSectionCache
    try {
      const sections = new Map(settings.describe().map(entry => [String(entry.ns), entry]))
      const adapter = sections.get(PI_NS)
      const section = adapter?.value
      const providers = new Map(Object.entries(isRecord(section) && isRecord(section.providers) ? section.providers : {}))
      // The 0.4 directory decides which provider row wins over an adapter
      // dictionary entry. Its flat form omits the non-volatile provider id.
      // Match the Models page's schema check before accepting a standalone
      // row. A different adapter must not supply a probe URL or credentials.
      const fields = (schema?: Schema) => Object.keys(schema?.dict ?? {}).sort().join('\n')
      const profileFields = isRecord(adapter?.schema)
        ? fields(Schema(adapter.schema).dict?.providers?.inner)
        : ''
      watchedNamespaces.clear()
      watchedNamespaces.add(PI_NS)
      for (const entry of otherOwners()) {
        providers.delete(entry.provider)
        if (entry.settingsPath.length || !profileFields) continue
        watchedNamespaces.add(entry.settingsNs)
        const row = sections.get(entry.settingsNs)
        if (isRecord(row?.schema) && fields(Schema(row.schema)) === profileFields && isRecord(row.value)) {
          providers.set(entry.provider, row.value)
        }
      }
      if (section === undefined && !providers.size) return undefined
      piSectionCache = { providers: Object.fromEntries(providers) }
      piSectionCached = true
      return piSectionCache
    } catch {
      // The guard and probe are advisory: an unavailable settings form must
      // not turn a model call into a plugin failure.
      return undefined
    }
  }

  if (resolved.autofill) {
    /** One autofill pass; resolves false while the pi-ai namespace is unregistered. */
    const autofillOnce = async (): Promise<boolean> => {
      const descriptor = settings.describe().find(entry => entry.ns === PI_NS)
      if (!isRecord(descriptor?.value)) return false
      // Build the patch from the RAW USER layer, never the resolved value:
      // the fill merges into the user document, and building from the
      // resolved view would materialize schema defaults / composition-base
      // models into it wholesale the moment pi-ai grows such layers for its
      // profile. A namespace whose user section holds no providers has
      // nothing this plugin may fill.
      const user = descriptor?.user
      const userProviders = isRecord(user) && isRecord(user['providers']) ? user['providers'] : undefined
      if (userProviders === undefined) return true
      const shadowed = new Set(otherOwners().map(entry => entry.provider))
      const fullPatch = buildAutofillPatch(userProviders, route => !shadowed.has(route), { modalities: resolved.modalityAutofill }, descriptor?.revision ?? 0)
      if (fullPatch === undefined) return true
      // Optimistic lock: only write while the namespace has not moved past
      // this read. The fill is a background suggestion -- losing the race to a
      // user edit is fine; a later boot, or the browser half's idle pass,
      // simply fills whatever is still undeclared. Without the lock every fill
      // would bump the revision and invalidate the one the settings page read,
      // surfacing as SettingsConflictError on the next user save.
      try {
        await settings.update(PI_NS, fullPatch, descriptor?.revision)
      } catch (error) {
        const msg = String(error instanceof Error ? error.message : error)
        if (!looksLikeCompatRefusal(msg)) throw error
        const stripped = stripNewCompatKeysDeep(fullPatch)
        if (stripped === undefined) throw error
        await settings.update(PI_NS, stripped, settings.describe().find(entry => entry.ns === PI_NS)?.revision)
      }
      return true
    }

    /** Auto-fill must never break the settings pipeline; log and move on. */
    const logFailure = (error: unknown): void => {
      console.error(`[${PLUGIN_ID}] autofill failed: ${error instanceof Error ? error.message : String(error)}`)
    }

    // Pending boot-retry timers, cleared with the fiber (a disposed plugin
    // must not fire into a torn-down service graph).
    const timers = new Set<ReturnType<typeof setTimeout>>()
    ctx.effect(() => () => {
      for (const timer of timers) clearTimeout(timer)
      timers.clear()
    }, `${PLUGIN_ID}: boot-fill retries`)

    // Fill once at boot for models declared before this plugin was installed,
    // backing off exponentially while llm-pi-ai has not registered yet.
    const bootFill = (attempt: number): void => {
      void autofillOnce().then((ready) => {
        if (ready || attempt >= resolved.bootRetryDelaysMs.length) return
        const timer = setTimeout(() => {
          timers.delete(timer)
          bootFill(attempt + 1)
        }, resolved.bootRetryDelaysMs[attempt])
        timers.add(timer)
      }, logFailure)
    }
    bootFill(0)

    // Deliberately NOT re-run on `settings/document-updated`. The boot pass is safe
    // (no settings surface is open yet); a fill the moment a commit lands is
    // not: the official Models card freezes its own revision baseline while it
    // is open, so a background write there makes the user's very next save in
    // that card fail with `settings/conflict` and their edit reads as lost
    // (issue #7). The browser half carries the running complement instead: it
    // builds this SAME patch and writes it on its idle pass, once no card is
    // open. A headless composition has no editing surface to break and no
    // browser half either -- boot covers it.
  }

  // Default-guard (issue #2): wrap the llm dispatch entries so effort-less
  // calls to forced-thinking ladders ride the ladder's vendor default instead
  // of the wire's off-equivalent. Deferred inject: the wrap lands whenever
  // the llm service registers, and ctx.effect restores the originals on
  // dispose (disable/HMR leaves no trace).
  if (resolved.defaultGuard) {
    ctx.inject(['llm'], (llmCtx) => {
      const llm = (llmCtx as unknown as { llm?: unknown }).llm as LlmDispatchLike | undefined
      if (llm === undefined || typeof llm.prepareCall !== 'function' || typeof llm.stream !== 'function') return
      // Unbound originals: restore assigns back the exact references, and
      // dispatch keeps the service as receiver through .call.
      const origPrepare = llm.prepareCall
      const origStream = llm.stream
      llm.prepareCall = (callConfig, signal) => origPrepare.call(llm, guardCallConfig(callConfig, piSection(), guardReport), signal)
      llm.stream = (options) => origStream.call(llm, guardCallConfig(options, piSection(), guardReport))
      guardReport.installed = true
      ctx.effect(() => () => {
        llm.prepareCall = origPrepare
        llm.stream = origStream
        guardReport.installed = false
      }, `${PLUGIN_ID}: default-guard`)
    })
  }

  // user-agent takeover (issue #12): the official adapter drops a profile
  // `user-agent` and merges the harness attribution over the route's own
  // headers, so a fingerprinting gateway (agentrouter and claude-code-router
  // style relays) never sees the identity the user configured. Nothing in the
  // configuration layer can express that override, so the plugin performs it at
  // the fetch layer — the only public seam below the adapter's header merge.
  //
  // The index is keyed by the endpoint's ORIGIN and rebuilt from the live
  // settings section, so a route added, edited, or removed on the Models page
  // reaches the next request with no reload. Mode selection has an independent,
  // request-scoped lifetime and does not enable this opt-in header override.
  bindOpenAIModeWire(ctx, ({ provider, model }) => {
    const mode = modeForCall(piSection(), provider, model)
    return mode && !conflictingPlugin(ctx) ? mode : undefined
  })
  const overlaySource: OverlaySource = { current: emptyIndex() }
  const refreshHeaders = (): void => {
    if (!resolved.uaOverride) return
    const section = piSection()
    const providers = isRecord(section) && isRecord(section['providers'])
      ? (section['providers'] as Record<string, Record<string, unknown>>)
      : {}
    overlaySource.current = buildUserAgentIndex(providers)
  }
  const invalidate = (): void => {
    piSectionCached = false
    refreshHeaders()
  }
  ctx.on('settings/document-updated', (ns) => {
    if (watchedNamespaces.has(ns)) invalidate()
  })
  ctx.on('llm/adapters-updated', invalidate)
  if (resolved.uaOverride) {
    refreshHeaders()
    const overlay = installHeaderOverlay(overlaySource)
    ctx.effect(() => () => { overlay.dispose() }, `${PLUGIN_ID}: fetch header overlay`)
  }
  // Read once: what sits on disk changes only when the user installs or patches
  // something, and a restart is the honest moment to re-read it.
  const headerConflicts: HeaderConflictReport = detectHeaderConflicts()

  // Use the same exact /api routes as DSH's plugin manager. Connection
  // verifies the origin and credentials at the carrier, then dispatches
  // registered methods to owner peers only. Without Connection no route
  // is published, including on headless profiles.
  ctx.inject(['connection'], (scope) => {
    const connection = scope.get('connection') as HostConnection
    const get = (path: string, fetch: (request: Request) => Promise<Response>): void => {
      scope.effect(() => connection.fetch.register({
        path, methods: ['GET'], requestBody: 'buffered', fetch,
      }), `${PLUGIN_ID}: GET ${path}`)
    }

    // Auto-adapt needs capability signals that the SDK strips from /models.
    // Resolve only a saved route and keep its credentials on the host.
    get(PROBE_PATH, async request => {
      const url = new URL(request.url)
      const route = url.searchParams.get('route') ?? ''
      const section = piSection()
      const profile = isRecord(section) && isRecord(section['providers'])
        ? section['providers'][route]
        : undefined
      if (!isRecord(profile)) {
        return json(400, { ok: false, error: `no llm-pi-ai provider route "${route}"` })
      }
      const baseURL = typeof profile['baseURL'] === 'string' ? profile['baseURL'] : ''
      if (baseURL.length === 0) {
        return json(400, { ok: false, error: `provider route "${route}" has no baseURL` })
      }
      // The profile's wire protocol selects the listing route and the
      // credential arm, exactly as the official discovery decides them:
      // only the protocols whose listing this mirror can read are
      // interrogated; everything else reports that it cannot.
      const api = typeof profile['api'] === 'string' ? profile['api'] : ''
      if (api.length === 0) {
        return json(400, {
          ok: false,
          error: `provider route "${route}" names no API protocol to interrogate`,
        })
      }
      if (!LISTABLE_PROTOCOLS.has(api)) {
        return json(400, {
          ok: false,
          error: `protocol "${api}" cannot be interrogated; enter this provider's models by hand`,
        })
      }
      const apiKeyEnv = typeof profile['apiKeyEnv'] === 'string' ? profile['apiKeyEnv'] : undefined
      const listingURL = probeListingUrl(baseURL, api)
      let apiKey: string | undefined
      if (apiKeyEnv !== undefined) {
        try {
          const credentials = ctx.get('credentials') as CredentialsService | undefined
          const hit = credentials === undefined ? undefined : await credentials.resolve(apiKeyEnv)
          apiKey = hit !== undefined && typeof hit.value === 'string' && hit.value.length > 0
            ? hit.value
            : undefined
        } catch {
          // Unresolvable credential: probe unauthenticated rather than fail.
        }
      }
      try {
        const upstream = await fetch(listingURL, {
          method: 'GET',
          // Header composition mirrors the harness's own model discovery:
          // the profile's configured request headers ride
          // along, so a deployment that authenticates through a custom
          // header probes here exactly as it lists officially — and an
          // Anthropic endpoint answers through x-api-key + a fixed
          // anthropic-version instead of a Bearer.
          headers: composeProbeHeaders(profile['headers'], apiKey, api),
          // A probe carries the user's stored credential, so it must
          // reach exactly the authority the profile names: Fetch's
          // default would FOLLOW a cross-origin redirect, and the
          // headers composed here (`x-api-key`, a profile's own auth
          // header) are not stripped on that hop the way `authorization`
          // is. Official discovery keeps the default; this route is
          // stricter on purpose, and the cost is bounded — a gateway
          // that lists only behind a redirect yields no endpoint
          // evidence, so Auto-adapt falls back to the knowledge base /
          // protocol inference, the path every unanswerable endpoint
          // takes.
          redirect: 'error',
          signal: AbortSignal.any([request.signal, AbortSignal.timeout(resolved.probeTimeoutMs)]),
        })
        if (!upstream.ok) {
          const hint = upstream.status === 401 || upstream.status === 403 ? '; check the API key' : ''
          return json(502, { ok: false, error: `${displayUrl(listingURL)} answered ${upstream.status}${hint}` })
        }
        const text = await readBounded(upstream, listingURL)
        let body: unknown
        try {
          body = JSON.parse(text) as unknown
        } catch {
          return json(502, { ok: false, error: `${displayUrl(listingURL)} answered with a malformed JSON body` })
        }
        // The official parser accepts the standard `data` array and the
        // enriched `models` map; entries are passed through verbatim so
        // the browser half sees the raw capability signals the sanctioned
        // wire call strips.
        const entries = listingEntries(body)
        if (entries === undefined) {
          return json(502, {
            ok: false,
            error: `${displayUrl(listingURL)} model listing has neither a "data" array nor a "models" object`,
          })
        }
        return json(200, { ok: true, url: displayUrl(listingURL), data: entries })
      } catch (error) {
        return json(502, {
          ok: false,
          error: error instanceof OversizedListingError ? error.message : `could not reach ${displayUrl(listingURL)}`,
        })
      }
    })

    get(AUTOFILL_CONFIG_PATH, async () => json(200, {
      ok: true,
      data: { autofill: resolved.autofill, modalityAutofill: resolved.modalityAutofill },
    }))

    get(HEADERS_CONFIG_PATH, async () => {
      const index = overlaySource.current
      return json(200, {
        ok: true,
        data: {
          /** Whether the fetch-layer takeover is enabled in this deployment. */
          enabled: resolved.uaOverride,
          /** Whether this plugin's wrapper currently owns the global fetch. */
          installed: resolved.uaOverride && headerOverlayInstalled(),
          /** Routes whose `user-agent` the plugin is sending, by origin. */
          overrides: [...index.byOrigin.values()].map(entry => ({
            origin: entry.origin,
            route: entry.route,
            userAgent: entry.userAgent,
          })),
          /**
           * Origins two routes claim with different values: the fetch seam
           * cannot tell their requests apart, so the first declaration is
           * the one sent.
           */
          conflicts: index.conflicts,
          /** What was found of the plugins that rewrite the same surface. */
          environment: headerConflicts,
          /**
           * What the other process-wide takeover did (issue #2). It
           * reports HERE because both are this plugin's reach into the
           * request path: one status read has to answer "is anything of
           * mine rewriting requests, and did it ever fire".
           */
          guard: {
            enabled: guardReport.enabled,
            installed: guardReport.installed,
            inspected: guardReport.inspected,
            injected: guardReport.injected,
            ...(guardReport.lastInjection === undefined
              ? {}
              : { lastInjection: { ...guardReport.lastInjection } }),
          },
        },
      })
    })
  })
}
