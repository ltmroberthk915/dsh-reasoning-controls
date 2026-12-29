import type { ReactNode } from 'react';
import type { Translate } from '@deepseek-ai/dsh-client-ui-slots';
import { type HostLabels, type ScanState } from './models-page-editor.js';
import type { ClientContext, RemoteApi } from '../types.js';
/** What the Models-page injection needs from its host. */
export interface ModelsPageDeps {
    /** The client root context. */
    ctx: ClientContext;
    /** The settings remote the editors read and write through. */
    api: RemoteApi;
    /** The plugin's locale-bound translator. */
    t: Translate;
    /** Run once per idle pass, after everything the session held back landed. */
    onIdle: () => void;
    /** Wrap a subtree so it re-translates on a language switch. */
    refreshed: (children: () => ReactNode) => ReactNode;
}
/** The Models-page injection's face. */
export interface ModelsPageInjection {
    /** The live scan state (the ledger teardown drains it). */
    readonly state: ScanState;
    /** The host label anchors in the host's ACTIVE language. */
    labels: () => HostLabels;
    attach: (section: HTMLElement) => () => void;
    subscribe: (listener: () => void) => () => void;
    getSnapshot: () => ReactNode[];
    /** Land the held writes and unmount every editor; the fiber is going away. */
    teardown: () => void;
    /** Land only the committed writes and discard the rest (page unload). */
    flushOnUnload: () => void;
    /** Force a rescan (document update, connection reset, preference flip). */
    schedule: () => void;
}
/**
 * Build the Models-page injection.
 * @param deps - context, settings remote, copy, idle hook and locale refresh.
 * @returns the injection's {@link ModelsPageInjection} face.
 */
export declare function createModelsPage(deps: ModelsPageDeps): ModelsPageInjection;
