import type { ClientContext, ModelDirectoryLike } from '../types.js';
/** Keep both registrations tied to their owner's slot declaration and session. */
export declare function registerComposerMenu(ctx: ClientContext, ensure: (sessionId: string) => ModelDirectoryLike | undefined): () => void;
