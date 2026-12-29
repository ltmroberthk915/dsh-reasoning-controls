/** DSH 0.4 web entry. The settings footer owns the per-model portals. */
import type { ClientContext } from './types.js';
import { STORE_NS } from '../constants.js';
import { type BreKey } from './locales.ts';
/** Stable plugin id, matching the cordis.patch.yml row and the bundle id. */
export declare const name = "dsh-reasoning-controls";
/** Cordis fiber dependencies of the browser half. */
export declare const inject: string[];
declare module '@deepseek-ai/dsh-client-ui-slots/client' {
    interface LocaleNamespaceMap {
        /** This plugin's copy dictionaries. */
        [STORE_NS]: BreKey;
    }
}
/**
 * Apply the browser half.
 * @param ctx - client root context.
 */
export declare function apply(ctx: ClientContext): void;
export type { BreKey };
export { EffortEditor } from './EffortEditor.tsx';
export type { EffortEditorProps, EffortModel } from './EffortEditor.tsx';
export type { InjectorDeps, EditorMountProps, ScanState } from './injection/models-page-editor.js';
export * from './ops.ts';
export * from './types.ts';
