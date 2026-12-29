/** Observe only the Models section mounted by the official footer slot. */
import { createElement } from 'react'
import type { ReactNode } from 'react'
import { createPortal } from 'react-dom'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots'
import { PLUGIN_ID } from '../../constants.js'
import { EffortEditor } from '../EffortEditor.tsx'
import {
  createScanState, flushOnTeardown, flushOnUnload, reconcile,
  type HostLabels, type InjectorDeps, type ScanState,
} from './models-page-editor.js'
import { describeNamespace } from '../ops.ts'
import type { ClientContext, RemoteApi } from '../types.js'
import { EffortBoundary } from './mount.js'

/** Dictionary namespace owning the Models page's copy (ui-settings-models). */
const HOST_MODELS_NS = 'settings.models'

/**
 * The official Models-page controls this plugin anchors to, as
 * (dictionary key, English copy) pairs — the English copy is both the anchor
 * for a host that ships no such namespace and the language the host itself
 * falls back to, so it stays valid in every configuration. Resolved through
 * the host's own dictionary so a third language (or a late language pack)
 * relabels the page and the anchors together.
 */
const HOST_LABEL_KEYS = {
  // The disclosure copy was renamed `Capacities`/`容量` → `Model options`/
  // `模型选项` in 0.1.6-alpha.2, so the no-dictionary fallback carries BOTH
  // English labels (newest first). The dictionary key resolves first on every
  // host that ships one.
  capacity: ['modelAdvanced', 'Model options', 'Capacities'],
  modelId: ['modelId', 'Model ID'],
  modelName: ['modelName', 'Display name'],
  routeId: ['customRoute', 'Provider ID'],
  baseUrl: ['baseUrl', 'Base URL'],
  apiProtocol: ['customApi', 'API protocol'],
  // The editing card's action row. `apply` is the commit (en 'Apply' / zh
  // '保存'), `cancel` the dismiss; the busy copy is 'applying' and needs no
  // anchor of its own: the button keeps its position in the row.
  apply: ['apply', 'Apply'],
  cancel: ['cancel', 'Cancel'],
} as const satisfies Record<keyof HostLabels, readonly [string, string, ...string[]]>

/** What the Models-page injection needs from its host. */
export interface ModelsPageDeps {
  /** The client root context. */
  ctx: ClientContext
  /** The settings remote the editors read and write through. */
  api: RemoteApi
  /** The plugin's locale-bound translator. */
  t: Translate
  /** Run once per idle pass, after everything the session held back landed. */
  onIdle: () => void
  /** Wrap a subtree so it re-translates on a language switch. */
  refreshed: (children: () => ReactNode) => ReactNode
}

/** The Models-page injection's face. */
export interface ModelsPageInjection {
  /** The live scan state (the ledger teardown drains it). */
  readonly state: ScanState
  /** The host label anchors in the host's ACTIVE language. */
  labels: () => HostLabels
  attach: (section: HTMLElement) => () => void
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => ReactNode[]
  /** Land the held writes and unmount every editor; the fiber is going away. */
  teardown: () => void
  /** Land only the committed writes and discard the rest (page unload). */
  flushOnUnload: () => void
  /** Force a rescan (document update, connection reset, preference flip). */
  schedule: () => void
}

/**
 * Build the Models-page injection.
 * @param deps - context, settings remote, copy, idle hook and locale refresh.
 * @returns the injection's {@link ModelsPageInjection} face.
 */
export function createModelsPage(deps: ModelsPageDeps): ModelsPageInjection {
  const { ctx, api, t, onIdle, refreshed } = deps

  /**
   * The official controls' aria-labels in the host's ACTIVE language.
   *
   * A thunk, never a cached value: the host renders those labels from its own
   * dictionary through its own fallback chain, so re-reading per scan is what
   * keeps a language switch (or a late language pack) from stranding the
   * anchors on words the page no longer prints.
   */
  const labels = (): HostLabels => {
    const translate = ctx.locale.bind(HOST_MODELS_NS) as (key: string) => string
    const resolve = ([key, ...fallbacks]: readonly [string, string, ...string[]]): readonly string[] => {
      const value = translate(key)
      // A host with no such namespace makes translate() echo the key back.
      return value === key || value.trim() === '' ? fallbacks : [value, ...fallbacks]
    }
    return {
      capacity: resolve(HOST_LABEL_KEYS.capacity),
      modelId: resolve(HOST_LABEL_KEYS.modelId),
      modelName: resolve(HOST_LABEL_KEYS.modelName),
      routeId: resolve(HOST_LABEL_KEYS.routeId),
      baseUrl: resolve(HOST_LABEL_KEYS.baseUrl),
      apiProtocol: resolve(HOST_LABEL_KEYS.apiProtocol),
      apply: resolve(HOST_LABEL_KEYS.apply),
      cancel: resolve(HOST_LABEL_KEYS.cancel),
    }
  }

  /** Debounce window for DOM-mutation scans (one scan per render burst). */
  const SCAN_DEBOUNCE_MS = 120
  const scanState = createScanState()
  let scanTimer: number | undefined
  let retryTimer: number | undefined
  let observer: MutationObserver | undefined
  let panel: HTMLElement | undefined
  let pendingSave: { submit: HTMLElement; cancel: HTMLElement; commit: () => void } | undefined
  let saveTimer: number | undefined
  let stopped = false
  const listeners = new Set<() => void>()
  const portals = new Map<HTMLElement, ReactNode>()
  let snapshot: ReactNode[] = []
  let serial = 0
  function publish(): void {
    snapshot = Array.from(portals.values())
    for (const listener of listeners) listener()
  }

  // DSH 0.4 validates after the click. A refusal leaves the editor open,
  // whereas a successful apply removes it from the still-mounted Models page.
  // Cancel is disabled precisely while the provider write is outstanding.
  function inspectSave(): void {
    const attempt = pendingSave
    if (!attempt || !panel?.isConnected) return
    const closed = !panel.contains(attempt.submit) && !panel.contains(attempt.cancel)
    if (!closed && (saveTimer !== undefined || attempt.cancel.matches(':disabled'))) return
    clearSaveAttempt()
    if (closed) {
      attempt.commit()
      // Do not leave an accepted write in the debounce window, where a
      // quick reopen and Cancel could otherwise discard the previous Save.
      reconcile(panel, injectorDeps, scanState)
    }
  }

  function clearSaveAttempt(): void {
    if (saveTimer !== undefined) window.clearTimeout(saveTimer)
    saveTimer = undefined
    pendingSave = undefined
  }

  /**
   * The injector's dependencies, built ONCE outside the debounced scan: the
   * teardown path (plugin dispose, page unload) drains the ledgers through the
   * very same seam a live scan uses, so a landing write can never take a
   * different path than an in-session one.
   */
  const injectorDeps: InjectorDeps = {
    api,
    activePanel: () => panel,
    confirmSave(submit, cancel, commit) {
      clearSaveAttempt()
      pendingSave = { submit, cancel, commit }
      // Give React the rest of this event to render validation or enter busy.
      saveTimer = window.setTimeout(() => {
        saveTimer = undefined
        inspectSave()
      }, 0)
    },
    describeNamespace: () => describeNamespace(api),
    t,
    labels,
    // The idle pass landed everything the session held back; the caller's
    // complement rides the same moment.
    onIdle,
    // A refused held write arms a backoff; nothing on a settled page would
    // schedule the retry scan, so the injector asks for a timer.
    onBackoff: (delayMs) => { scheduleRetry(delayMs) },
    mount(container, props) {
      // This portal remains in the shell's React tree. A separate root would
      // lose the renderer's context and require independent locale teardown.
      const key = String(++serial)
      const render = (p: typeof props): void => {
        const children = refreshed(() => createElement(EffortEditor, { ...p, key: JSON.stringify([p.route, p.modelId]) }))
        portals.set(container, createPortal(
          createElement('div', { className: 'bre-effort-slot', 'data-plugin': PLUGIN_ID },
            createElement(EffortBoundary, { fallbackText: t('renderFailed'), children })),
          container, key,
        ))
        publish()
      }
      render(props)
      return { render, unmount: () => { if (portals.delete(container)) publish() } }
    },
  }

  /**
   * Wake the injector when a failed idle pass's backoff expires: a settled
   * settings page emits no DOM mutation, so without this the held intent would
   * wait for a scan that never comes. One timer at a time; the fired timer
   * re-runs the scan, which re-arms the next backoff if the write is refused.
   */
  function scheduleRetry(delayMs: number): void {
    if (stopped || retryTimer !== undefined) return
    retryTimer = window.setTimeout(() => {
      retryTimer = undefined
      schedule()
    }, delayMs)
  }

  function schedule(): void {
    if (stopped || scanTimer !== undefined) return
    // Debounce: the official page re-renders in bursts (typing, expanding,
    // applying); one scan per frame keeps the editor stable mid-keystroke.
    scanTimer = window.setTimeout(() => {
      scanTimer = undefined
      // A closed page can still have an acknowledged Save awaiting a retry.
      if (panel || scanState.editing || scanState.pending.size || scanState.queued.size) {
        reconcile(panel ?? document.body, injectorDeps, scanState)
      }
    }, SCAN_DEBOUNCE_MS)
  }

  // React's controlled fields can change their DOM value without changing any
  // child nodes. Refresh the default picker even on single-level cards where
  // a manual change leaves the select's options unchanged.
  const onCardInput = (event: Event): void => {
    const target = event.target
    if (!(target instanceof HTMLInputElement || target instanceof HTMLSelectElement)
        || target.closest('[class*="editor"], [class*="addCard"]') === null) return
    if (target instanceof HTMLSelectElement && target.closest('[class*="modelReasoningRow"]')) return schedule()
    const aria = target.getAttribute('aria-label')
    if (aria === null) return
    const host = labels()
    if ([...host.modelId, ...host.routeId, ...host.apiProtocol, ...host.baseUrl].some(label => aria.startsWith(label))) schedule()
  }

  const detach = (): void => {
    clearSaveAttempt()
    observer?.disconnect()
    observer = undefined
    panel?.removeEventListener('input', onCardInput, true)
    panel?.removeEventListener('change', onCardInput, true)
    panel = undefined
    scanState.describePromise = undefined
    scanState.mounted.clear()
    portals.clear()
    publish()
    schedule()
  }

  const attach = (section: HTMLElement): (() => void) => {
    if (stopped) return () => {}
    if (panel) detach()
    panel = section
    observer = new MutationObserver(() => {
      inspectSave()
      schedule()
    })
    observer.observe(section, { childList: true, subtree: true, attributeFilter: ['disabled'] })
    section.addEventListener('input', onCardInput, true)
    section.addEventListener('change', onCardInput, true)
    schedule()
    return () => { if (panel === section) detach() }
  }

  const teardown = (): void => {
    stopped = true
    if (scanTimer !== undefined) window.clearTimeout(scanTimer)
    if (retryTimer !== undefined) window.clearTimeout(retryTimer)
    flushOnTeardown(scanState, injectorDeps)
    detach()
  }

  const flushOnUnloadNow = (): void => { flushOnUnload(scanState, injectorDeps) }

  return {
    state: scanState,
    labels,
    attach,
    subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener) } },
    getSnapshot: () => snapshot,
    teardown,
    flushOnUnload: flushOnUnloadNow,
    schedule,
  }
}
