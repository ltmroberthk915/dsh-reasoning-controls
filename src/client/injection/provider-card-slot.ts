/**
 * The provider-card slot registration: the seat the request-header editor
 * (issue #12) renders in.
 *
 * `settings.models.provider-card` is a KEYED slot declared by the official
 * Models section, dispatched on each card's owning settings namespace
 * (`ProviderDirectoryEntry.settingsNs`). Registering under `llm-pi-ai` is
 * therefore all it takes to receive every card of this adapter family — the
 * shipped routes, the ones the user adds, and the hand-declared ones alike —
 * without a DOM anchor, a mutation observer, or a label to match on.
 *
 * The ROUTE is not a registration-time fact: the section passes each occurrence
 * its directory row as owner props, so the route arrives on the component at
 * render time and one registration serves every card.
 *
 * @module dsh-better-reasoning-effort/client/injection/provider-card-slot
 */

import { createElement, useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { ProviderDirectoryEntry } from '@deepseek-ai/dsh-client-ui-settings-models/client'
import { PI_AI_NS, STORE_NS } from '../../constants.js'
import { HeadersEditor } from '../HeadersEditor.js'
import type { ClientContext, RemoteApi, SlotRegistrarFace } from '../types.js'

/** The keyed-slot key this plugin occupies: the adapter family it extends. */
const SLOT = 'settings.models.provider-card'

/**
 * The occurrence props the official Models section hands one provider-card
 * extension (its own `ProviderCardExtrasOwnerProps`). Declared structurally for
 * the same reason as {@link SlotRegistrarFace}: the plugin pins only what it
 * reads, so a field the section adds cannot break activation.
 */
interface ProviderCardOccurrence {
  /** The card's directory row; `provider` is the settings route key. */
  provider?: Partial<ProviderDirectoryEntry>
}

/** Props the occurrence component receives: the section's share plus ours. */
export type ProviderCardSlotProps = ProviderCardOccurrence & { api: RemoteApi; t: Translate }

/**
 * The occurrence component: resolve this card's route, render the editor, and
 * publish the card's open/closed state so the section reveals itself with the
 * official editor. Exported for its own tests (the registration below is the
 * production path).
 */
export function ProviderCardSlot({ provider, api, t }: ProviderCardSlotProps): ReactNode {
  const host = useRef<HTMLDivElement | null>(null)
  // Whether the official card currently shows its editor. Reported onto the
  // wrapper as `data-edit`, which is what the stylesheet keys the section's
  // visibility on.
  const [editing, setEditing] = useState(false)

  useEffect(() => {
    const wrapper = host.current
    // No card row around us (a bare render) means no card state to observe:
    // `false` keeps the section hidden, which is the only safe default.
    const card = wrapper?.closest('li, [role="tabpanel"], [class*="addCard"]') ?? null
    if (wrapper === null || card === null) return
    const observed = card as unknown as Node
    // The one edit-state signal the official row exposes. The section holds
    // its editor target in component state (ui-settings-models
    // ModelsSection's `editing`) and renders the editor with NO data
    // attribute and NO aria-expanded on the row's Edit button — the CSS-module
    // class of the mounted editor (word root `editor`, compiled to a
    // `_editor*` hash) is the only thing that exists iff the card is open.
    // This is a COUPLING, not a contract: if a future official build renames
    // that class root, `data-edit` degrades to a constant 0 — the section
    // stays hidden and the official page stays untouched, so the failure mode
    // is "the feature is gone", never "the page is broken". The upgrade path
    // is an official one: a data attribute on the editor or an `editing` field
    // on the slot occurrence replaces this probe one-for-one.
    const openEditor = (): boolean => Array.from(card.querySelectorAll('[class*="_editor"]'))
      .some(node => Array.from(node.classList).some(name => name.endsWith('_editor')))
    let pending = false
    const sync = (): void => {
      pending = false
      setEditing(openEditor())
    }
    const schedule = (): void => {
      // Coalesce a burst of mutations into one render on the next microtask:
      // the card toggles several children at once while opening, and a
      // microtask drains with the same batch the mutation arrived in.
      if (pending) return
      pending = true
      queueMicrotask(sync)
    }
    sync()
    const observer = new MutationObserver(schedule)
    // Child list only, and subtree: the editor element itself arrives as a
    // child of the row, and its own internals are irrelevant here.
    observer.observe(observed, { childList: true, subtree: true })
    return () => {
      pending = false
      observer.disconnect()
    }
  }, [])

  const route = provider?.provider
  // A card with no resolvable route is not this section's business: render
  // nothing rather than an editor that could not address a settings key.
  if (typeof route !== 'string' || route.length === 0) return null
  return createElement(
    'div',
    { ref: host, className: 'bre-headers-host', 'data-bre-route': route, 'data-edit': editing ? '1' : '0' },
    editing ? createElement(HeadersEditor, { route, api, t, key: route }) : null,
  )
}

/** Use the adapter's keyed slot. The host supplies the provider and translator. */
export function registerProviderCardSlot(ctx: ClientContext, api: RemoteApi): () => void {
  const { slots } = ctx as ClientContext & { slots: SlotRegistrarFace }
  const dispose = slots.inject(SLOT, () => slots.register({
    name: SLOT, key: PI_AI_NS, locale: STORE_NS, inject: () => ({ api }),
  }, ProviderCardSlot))
  return typeof dispose === 'function' ? dispose as () => void : () => {}
}
