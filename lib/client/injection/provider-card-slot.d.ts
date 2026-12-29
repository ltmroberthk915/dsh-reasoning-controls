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
import type { ReactNode } from 'react';
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots/client';
import type { ProviderDirectoryEntry } from '@deepseek-ai/dsh-client-ui-settings-models/client';
import type { ClientContext, RemoteApi } from '../types.js';
/**
 * The occurrence props the official Models section hands one provider-card
 * extension (its own `ProviderCardExtrasOwnerProps`). Declared structurally for
 * the same reason as {@link SlotRegistrarFace}: the plugin pins only what it
 * reads, so a field the section adds cannot break activation.
 */
interface ProviderCardOccurrence {
    /** The card's directory row; `provider` is the settings route key. */
    provider?: Partial<ProviderDirectoryEntry>;
}
/** Props the occurrence component receives: the section's share plus ours. */
export type ProviderCardSlotProps = ProviderCardOccurrence & {
    api: RemoteApi;
    t: Translate;
};
/**
 * The occurrence component: resolve this card's route, render the editor, and
 * publish the card's open/closed state so the section reveals itself with the
 * official editor. Exported for its own tests (the registration below is the
 * production path).
 */
export declare function ProviderCardSlot({ provider, api, t }: ProviderCardSlotProps): ReactNode;
/** Use the adapter's keyed slot. The host supplies the provider and translator. */
export declare function registerProviderCardSlot(ctx: ClientContext, api: RemoteApi): () => void;
export {};
