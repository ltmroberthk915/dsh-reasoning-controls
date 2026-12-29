/** DSH 0.4 web entry. The settings footer owns the per-model portals. */
import type {
  ClientContext, ConfigFormsLike, RemoteApi, SettingsScopeBinderLike,
} from './types.js'
// Type-only: pulls the shell's locale/remote context merges into this program.
import type {} from '@deepseek-ai/dsh-client-ui-settings/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import { createElement } from 'react'
import type { ReactNode } from 'react'
import { PI_AI_NS, PLUGIN_ID, STORE_NS } from '../constants.js'
import { LocaleRefresh, type LocaleFace } from './LocaleRefresh.tsx'
import { en, zh, type BreKey } from './locales.ts'
import { SLIDER_PREF_KEY, syncSliderEnabled } from './slider-pref.js'
import { STYLES } from './styles.ts'
import { registerComposerMenu } from './injection/composer-menu.js'
import { createConfiguredEfforts } from './injection/configured-efforts.js'
import { createIdleAutofill } from './injection/autofill-run.js'
import { createModelsPage } from './injection/models-page.js'
import { createSessionDirectoryTracker } from './injection/session-directory.js'
import { registerProviderCardSlot } from './injection/provider-card-slot.js'
import { registerSliderToggleSlot } from './injection/slider-toggle-slot.js'

/** Stable plugin id, matching the cordis.patch.yml row and the bundle id. */
export const name = PLUGIN_ID

/** Cordis fiber dependencies of the browser half. */
export const inject = ['slots', 'locale', 'remote', 'remote:settings', 'remote:llm', 'configForms', 'settingsSchema']

declare module '@deepseek-ai/dsh-client-ui-slots/client' {
  interface LocaleNamespaceMap {
    /** This plugin's copy dictionaries. */
    [STORE_NS]: BreKey
  }
}

/**
 * Apply the browser half.
 * @param ctx - client root context.
 */
export function apply(ctx: ClientContext): void {
  ctx.effect(() => ctx.locale.register(STORE_NS, { zh, en }), PLUGIN_ID + ': dictionaries')

  const style = document.createElement('style')
  style.dataset['pluginStyles'] = PLUGIN_ID
  style.textContent = STYLES
  document.head.appendChild(style)
  ctx.effect(() => () => style.remove(), PLUGIN_ID + ': stylesheet')

  const forms = ctx.get?.('configForms') as ConfigFormsLike | undefined
  const settingsApi: RemoteApi = {
    settings: ctx.remote.settings,
    directory: ctx.remote.llm,
    schema: ctx.get?.('settingsSchema') as RemoteApi['schema'],
    mirror: forms?.describe?.(),
  }
  if (!settingsApi.mirror) {
    // Lightweight shells may expose only a single bound form.
    try { settingsApi.scope = forms?.get(PI_AI_NS) } catch { /* use the wire */ }
    if (!settingsApi.scope) {
      const binder = ctx.get?.('settingsScope') as SettingsScopeBinderLike | undefined
      settingsApi.scope = binder?.bind?.({ namespace: PI_AI_NS })
    }
  }
  // The shell's Translate is `(key: string, params?: Record<string, unknown>)`;
  // our components take a string-keyed face, so the bound translator narrows.
  const t = ctx.locale.bind(STORE_NS) as Translate

  // The locale service is also its own LocaleFace (getSnapshot/subscribe).
  // Without those two members a language switch cannot reach copy
  // that is already on screen — the pre-existing behaviour, not a failure.
  const localeFace = (): LocaleFace | undefined => {
    const locale = ctx.locale
    return typeof locale.subscribe === 'function' && typeof locale.getSnapshot === 'function'
      ? locale as LocaleFace
      : undefined
  }

  /**
   * Wrap a subtree so it re-translates on a language switch. The thunk is
   * rebuilt per render by {@link LocaleRefresh}; without the seat the subtree
   * renders exactly as it did before.
   */
  const refreshed = (children: () => ReactNode): ReactNode => {
    const face = localeFace()
    return face === undefined ? children() : createElement(LocaleRefresh, { locale: face, children })
  }

  const configuredEfforts = createConfiguredEfforts({ api: settingsApi })
  const autofill = createIdleAutofill({ api: settingsApi })
  const modelsPage = createModelsPage({ ctx, api: settingsApi, t, onIdle: autofill.run, refreshed })
  ctx.effect(() => () => modelsPage.teardown(), PLUGIN_ID + ': model editors')
  ctx.effect(() => registerSliderToggleSlot(ctx, modelsPage), PLUGIN_ID + ': models footer')
  ctx.effect(() => registerProviderCardSlot(ctx, settingsApi), PLUGIN_ID + ': provider cards')

  // The settings surface also runs in windows without a conversation.
  const attachComposer = (scope: ClientContext): void => {
    const tracker = createSessionDirectoryTracker({ ctx: scope, configuredEffort: configuredEfforts.of })
    scope.effect(() => () => tracker.dispose(), PLUGIN_ID + ': model directory')
    tracker.ensure()
    scope.effect(() => registerComposerMenu(scope, tracker.ensure), PLUGIN_ID + ': model menu')
  }
  if (ctx.inject) ctx.inject(['modelDirectories', 'uiSession', 'sessions'], attachComposer)
  else attachComposer(ctx)

  // A page unload is the last moment the committed ledgers can be landed, and
  // the moment the rest must be DISCARDED: a reload drops the official card's
  // own draft, so the plugin's uncommitted edits go with it. (The dispose
  // effect above keeps the ledger for a same-document fiber cycle, where the
  // card survives.)
  ctx.effect(() => {
    const onPageHide = (): void => { modelsPage.flushOnUnload() }
    window.addEventListener('pagehide', onPageHide)
    return () => { window.removeEventListener('pagehide', onPageHide) }
  }, PLUGIN_ID + ': ledger flush on unload')

  // Refresh the injection when the settings document changes (an apply from
  // either the official page or this plugin re-renders the rows). The folded
  // describe snapshot is invalidated first: without that, every later scan —
  // and every editor mounted from it — would keep reading the revision and
  // providers as of the very first scan, making Apply conflict forever until
  // a full page reload.
  ctx.effect(() => {
    const refresh = (): void => {
      modelsPage.state.describePromise = undefined
      // The configured-pick cache rides the same invalidations: a document
      // update (or a fresh connection) must not leave stale picks behind.
      configuredEfforts.invalidate()
      modelsPage.schedule()
    }
    const disposers = [
      ctx.remote.$on('settings/document-updated', (ns: unknown) => {
        if (settingsApi.directory || ns === PI_AI_NS) refresh()
      }),
      ctx.remote.$on('llm/adapters-updated', refresh),
      ctx.on('connection/reset', refresh),
    ]
    return () => { for (const dispose of disposers) dispose() }
  }, PLUGIN_ID + ': pushed invalidations')

  // Same-window changes flow through useSyncExternalStore.
  ctx.effect(() => {
    const onStorage = (event: StorageEvent): void => {
      if (event.key === SLIDER_PREF_KEY) syncSliderEnabled(event.newValue !== 'false')
    }
    window.addEventListener('storage', onStorage)
    return () => { window.removeEventListener('storage', onStorage) }
  }, PLUGIN_ID + ': slider preference')
}

export type { BreKey }
export { EffortEditor } from './EffortEditor.tsx'
export type { EffortEditorProps, EffortModel } from './EffortEditor.tsx'
export type { InjectorDeps, EditorMountProps, ScanState } from './injection/models-page-editor.js'
export * from './ops.ts'
export * from './types.ts'
