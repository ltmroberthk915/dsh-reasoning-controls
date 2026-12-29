import type { ReactNode } from 'react';
import type { BreKey } from './locales.js';
import type { DirectoryCurrentLike, EffortLevelLike, ModelDirectoryLike, ModelDirectoryStateLike } from './types.js';
/** Whether the model exposes at least two effort levels (a slider is meaningful only then). */
export declare function sliderLevels(state: ModelDirectoryStateLike): readonly EffortLevelLike[];
/** The current model of a directory snapshot. */
export declare function currentModelOf(state: ModelDirectoryStateLike): DirectoryCurrentLike | null;
/**
 * Level index the slider should rest at: the session's current effort when
 * the model still offers it, else the adapter default, else the middle level.
 */
export declare function effectiveEffortIndex(levels: readonly EffortLevelLike[], state: ModelDirectoryStateLike): number;
/** Props of {@link ComposerSlider}. */
export interface ComposerSliderProps {
    /** The session's shared model directory (load + select ride the official seam). */
    directory: ModelDirectoryLike;
    /** Localized copy (the plugin's bound translator). */
    t: (key: BreKey, params?: Record<string, string | number>) => string;
    /** The owner blocks edits while the session is locked or a selection is pending. */
    locked?: boolean;
    /** Present refusals via ModelSelect's toast, even if the menu has closed. */
    reportFailure?: (message: string) => void;
    /** Return focus to the host trigger when tabbing out of the range. */
    dismiss?: () => void;
}
/**
 * Render the effort slider for the current model. The draft index is
 * held locally so dragging never flickers against the store; the commit
 * travels through {@link ModelDirectoryLike.select} (optimistic, rolled back
 * on refusal).
 */
export declare function ComposerSlider(props: ComposerSliderProps): ReactNode;
