import type { ClientContext } from '../types.js';
import type { ModelsPageInjection } from './models-page.js';
/** The footer owns the lifecycle of the model page and its row portals. */
export declare function registerSliderToggleSlot(ctx: ClientContext, page: ModelsPageInjection): () => void;
