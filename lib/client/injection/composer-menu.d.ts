import type { ClientContext, ModelDirectoryLike } from '../types.js';
/** Render directly after the native options in the current session's model menu. */
export declare function registerComposerMenu(ctx: ClientContext, ensure: (sessionId: string) => ModelDirectoryLike | undefined): () => void;
