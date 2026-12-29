/**
 * The official Reasoning levels block as Auto-adapt's writing surface.
 *
 * From 0.2.1-alpha.4 the Models page renders its own `ModelReasoningEfforts`
 * block in a model row's disclosure — on every pi-ai route from 0.3.0 on,
 * hand-declared and catalog alike. Its switch turns itself on with a generic
 * ladder that has nothing to do with the model, and the block is the single
 * ladder surface there: writing `reasoningEfforts` behind it would be
 * overwritten by the card's own draft, or overwrite what the user edits in it.
 * So Auto-adapt enters its suggestion the way a user would (issue #26): it
 * flips the switch, renames, fills, adds and deletes rows through the controls
 * themselves, and the official card's own Save carries the result.
 *
 * The block is read fresh before every single action and one action is taken
 * per round, because its rows are keyed by POSITION and its handlers close
 * over the entry they rendered with: two edits inside one render would each
 * compute from the same stale row and the second would undo the first. A
 * round whose action has not reached the DOM yet only waits — repeating an
 * action would click the switch a second time and flip it straight back.
 *
 * Adapted from HaoyueQin/dsh-better-reasoning-effort v0.5.6 (MIT).
 */
import { type ReasoningEfforts } from '../../knowledge.js';
export type OfficialLevelsResult = {
    status: 'driven';
    unmet: readonly string[];
} | {
    status: 'unavailable';
};
/** The official draft is authoritative even before the provider card is saved. */
export declare function officialLevelNames(container: HTMLElement): string[] | undefined;
/**
 * Enter a suggested ladder into a row's official Reasoning levels block.
 *
 * Every round re-reads the block and takes one action. Rows that already
 * stand as the suggestion wants are kept in place (a matching prefix of it);
 * the first row that does not is renamed when the level is free, filled when
 * only its value differs, deleted when another row holds the level or the
 * suggestion has no use for it; missing levels are appended. `false` closes
 * the switch. A switch this function opened is closed again if no suggested
 * thinking level can be declared on the route.
 * @param container - the row's disclosure, where the official block lives.
 * @param efforts - the ladder Auto-adapt suggests.
 * @param wait - one round's pause for the official card to re-render.
 * @param current - true while the same model still occupies the row.
 * @returns whether the block was driven, and which suggested values it could not take.
 */
export declare function driveOfficialReasoningLevels(container: HTMLElement, efforts: ReasoningEfforts | false, wait?: () => Promise<void>, current?: () => boolean): Promise<OfficialLevelsResult>;
