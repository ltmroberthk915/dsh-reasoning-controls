/**
 * The thinking-effort + input-modality editor injected into the official
 * Models page's model rows. Rendered with ReactDOM.createRoot into a DOM
 * container the injector creates, it needs no harness services of its own:
 * everything arrives through a plain props face, so it stays testable in
 * isolation. The draft/intent rules live in the client/effort module.
 *
 * Suggestion feedback is ZONED: provenance + confidence form their own line;
 * capacity references render as a separate read-only block explicitly marked
 * "never auto-filled" -- the official capacity inputs above stay untouched.
 * The apply/reset actions sit at the very bottom and own every section.
 *
 * @module dsh-better-reasoning-effort/EffortEditor
 */

import { Button, SegmentedControl } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { useEffect, useId, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { PLUGIN_ID } from '../constants.js'
import { parseOpenAIReasoningMode, supportsOpenAIReasoningMode, type OpenAIReasoningMode } from '../openai-mode.js'
import type {
  CompatSuggestion,
  InputModalities,
  InputSource,
  ReasoningEfforts,
} from '../knowledge.js'
import {
  buildIntent,
  draftFrom,
  LEVEL_ORDER,
  sameEfforts,
  type DraftLevels,
} from './effort.js'
import { defaultWireRisk } from './wire-preview.js'
import type { OfficialLevelsResult } from './injection/official-reasoning.js'
import { suggestEfforts } from '../knowledge.js'
import type { EffortEditorApi, PendingWrite, ReasoningModeIntent } from './types.js'

/** Thousands-grouped token counts, matching the official capacity inputs. */
const COUNT = new Intl.NumberFormat('en-US')

/** One model row's data the editor needs. */
export interface EffortModel {
  /** Model id (the settings key). */
  id: string
  /** Display name, when one is set. */
  name?: string
  /** The model's current reasoningEfforts declaration. */
  efforts?: false | ReasoningEfforts
}

/** Props of {@link EffortEditor}. */
export interface EffortEditorProps {
  /** Route key. */
  route: string
  /**
   * Route display name. Part of the mount contract but never rendered here:
   * this editor lives inside ONE model row, whose provider card already
   * carries the name, so the component does not even destructure it. The
   * injector keeps it in the prop set and its sameProps diff compares it, which
   * is what catches a provider rename under an already-mounted editor.
   */
  routeDisplayName: string
  /** Route wire protocol, when configured. */
  routeApi?: string
  /** Route endpoint, when configured. */
  routeBaseURL?: string
  /** Model id. */
  modelId: string
  /** Model display name, when one is set. */
  modelName?: string
  /** The model's current reasoningEfforts declaration. */
  efforts?: false | ReasoningEfforts
  /** The model's current input-modality declaration. */
  input?: InputModalities
  /** The model's stored compat block (passthrough; suggestions merge over it). */
  compat?: CompatSuggestion
  /** The model's stored per-model default-effort pick, when one is set. */
  defaultEffort?: string
  openaiReasoningMode?: OpenAIReasoningMode
  pendingWrite?: PendingWrite
  modeAvailable?: boolean
  /** Model row index (for aria labels). */
  index: number
  /**
   * The model row is not saved yet (a create card's draft route, or a new
   * model row on a saved route). Apply then stages the declaration instead
   * of writing settings; the injector applies staged declarations
   * automatically once the row is saved.
   */
  staged?: boolean
  /**
   * Whether the official Models page owns input types for this row (the
   * 0.1.6-alpha.2 `ModelInputTypes` control was sniffed in the disclosure).
   * True hides the modality section: the official editor is the single
   * surface, so showing a second one would be duplicate UI. Older kernels
   * have no such control and keep the section.
   */
  officialInputTypes?: boolean
  /**
   * Push a suggested modality set into the official Input-types control. The
   * injector owns the DOM call; the editor only decides WHEN (an Auto-adapt
   * that actually carried modalities, on a row the official editor owns).
   */
  syncOfficialInput?: (input: InputModalities) => void
  /**
   * Whether the official Models page owns reasoning levels for this row (the
   * 0.2.1-alpha.4 `ModelReasoningEfforts` block was sniffed in the disclosure).
   * True hides the ladder controls and keeps `reasoningEfforts` out of every
   * write. Auto-adapt can still populate its draft through the official controls.
   */
  officialReasoning?: boolean
  officialLevels?: readonly string[]
  syncOfficialLevels?: (efforts: ReasoningEfforts | false) => Promise<OfficialLevelsResult>
  isCurrentRow?: () => boolean
  /** The write seam (settings.mutate plus the suggestion engine). */
  api: EffortEditorApi
  /** Read-only (settings document not writable). */
  readOnly: boolean
  /** Localized copy. */
  t: (key: string, params?: Record<string, string | number>) => string
}

/** Draft state of the modality part: declared or inheriting, image or not. */
interface DraftModality {
  declared: boolean
  image: boolean
}

/** Read the stored declaration into a draft. Empty mirrors undefined: the
 * resolved settings layer materializes absent arrays as [], and core reads
 * that as "no answer here" -- never as a phantom text-only declaration. */
function modalityFrom(input: InputModalities | undefined): DraftModality {
  if (input === undefined || input.length === 0) return { declared: false, image: false }
  return { declared: true, image: input.includes('image') }
}

/** Resolve a modality draft to the write intent (null = durably unset). */
function buildModalityIntent(draft: DraftModality): InputModalities | null {
  if (!draft.declared) return null
  return draft.image ? ['text', 'image'] : ['text']
}

/**
 * The compat fields this editor can SET, per protocol — which is also the set
 * it may clear. A key from neither list survives an apply untouched: a
 * hand-tuned field the UI never showed is not this editor's to drop. Clearing
 * a picker means unset, not "keep whatever was chosen last".
 */
export const OWNED_COMPAT_KEYS: Readonly<Record<string, readonly string[]>> = {
  'openai-completions': ['thinkingTokenBudgetField', 'supportsThinkingTokenBudget', 'vllmPriority'],
  'openai-responses': ['supportsMaxOutputTokens'],
}

/**
 * The compat fields the EDITOR renders a control for, i.e. what a user can
 * change. `supportsThinkingTokenBudget` is a knowledge-base inference the commit
 * adds on migration, never a draft the UI shows, so it does not participate in
 * the modified flag. Listed for both protocols on purpose: a protocol flip
 * keeps a stale pick visible instead of silently marking the row edited.
 */
const COMPARED_COMPAT_KEYS = ['thinkingTokenBudgetField', 'vllmPriority', 'supportsMaxOutputTokens'] as const

/** The compat fields clearable on one protocol (empty = this edit owns none). */
export function ownedCompatKeys(routeApi: string | undefined): readonly string[] {
  return OWNED_COMPAT_KEYS[(routeApi ?? '').toLowerCase()] ?? []
}

/** The owned compat fields the draft actually left EMPTY. */
export function clearedCompatKeys(routeApi: string | undefined, draft: CompatSuggestion | undefined): readonly string[] {
  const owned = ownedCompatKeys(routeApi)
  if (owned.length === 0) return []
  const set = new Set<string>(draft === undefined ? [] : Object.keys(draft))
  return owned.filter(key => !set.has(key))
}

/**
 * The `clearCompatKeys` part of a commit, derived from the draft.
 *
 * A DEFINED draft always reports (an empty array is meaningful: every owned
 * field it shows is set). An EMPTY draft must still clear the fields the
 * protocol OWNS -- dropping the last owned pick is a user decision to unset --
 * but only when there is something to clear: an unrelated route keeps the
 * shape it always had (no `clearCompatKeys` at all).
 * @param routeApi - the route's wire protocol.
 * @param writeCompat - the compat bytes this commit writes, if any.
 * @returns the clear part to spread into the commit payload.
 */
export function compatClearIntent(
  routeApi: string | undefined,
  writeCompat: CompatSuggestion | undefined,
): { clearCompatKeys?: readonly string[] } {
  if (writeCompat !== undefined) return { clearCompatKeys: clearedCompatKeys(routeApi, writeCompat) }
  const owned = clearedCompatKeys(routeApi, undefined)
  return owned.length === 0 ? {} : { clearCompatKeys: owned }
}

/** Semantic equality between a modality draft and a stored declaration. */
function sameModality(draft: DraftModality, stored: InputModalities | undefined): boolean {
  if (!draft.declared) return stored === undefined
  if (stored === undefined) return false
  return draft.image ? stored.includes('image') : !stored.includes('image')
}

/**
 * The suggested ladder as one line: a bare level sends nothing, a level whose
 * wire spelling differs reads `level=wire`. Used where the plugin cannot write
 * the ladder and can only report it.
 */
function effortSummary(efforts: ReasoningEfforts | false): string {
  if (efforts === false) return 'false'
  const entries = Object.entries(efforts)
  return entries.length === 0
    ? '—'
    : entries.map(([level, wire]) => (wire === null || wire === level ? level : `${level}=${wire}`)).join(', ')
}

/**
 * Render one model's thinking-effort + input-modality editor: the level
 * checkboxes, the modality toggle, the auto-adapt action, and the
 * apply/reset actions that own both sections.
 */
export function EffortEditor({
  route, routeApi, routeBaseURL, modelId, modelName, efforts: initialEfforts, input: initialInput,
  compat: initialCompat, defaultEffort: initialDefaultEffort, openaiReasoningMode: initialMode, pendingWrite,
  modeAvailable = supportsOpenAIReasoningMode(modelId, routeApi, routeBaseURL, route), index, staged = false,
  officialInputTypes = false, officialReasoning = false, officialLevels, syncOfficialLevels, isCurrentRow,
  syncOfficialInput, api, readOnly, t,
}: EffortEditorProps): ReactNode {
  const [draft, setDraft] = useState<DraftLevels>(() => draftFrom(initialEfforts))
  const [modality, setModality] = useState<DraftModality>(() => modalityFrom(initialInput))
  // The per-model default-effort pick (issue #4), as the level id or '' for
  // "follow the memory chain". The pick lives in the same Apply as the ladder
  // so one mutate carries both.
  // Folding a native model row unmounts the editor. The ledger survives.
  // null is a pending clear, whereas undefined follows the saved baseline.
  const [defaultEffort, setDefaultEffort] = useState<string>(() =>
    pendingWrite?.defaultEffort === undefined ? initialDefaultEffort ?? '' : pendingWrite.defaultEffort ?? '')
  // Undefined means this editor never touched the mode; always display the
  // latest saved value in that case, even while another part of the row is dirty.
  const [modeDraft, setModeDraft] = useState<ReasoningModeIntent>(pendingWrite?.openaiReasoningMode)
  const modeId = useId()
  const modeValue = modeDraft === undefined ? (initialMode ?? '') : (modeDraft ?? '')
  const modeIntent = (draft: ReasoningModeIntent): ReasoningModeIntent =>
    !modeAvailable || draft === (initialMode ?? null) ? undefined : draft
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<{ kind: 'success' | 'error' | 'info'; text: string } | undefined>(undefined)
  const [suggested, setSuggested] = useState<ReasoningEfforts | false | undefined>(undefined)
  const [levelsOutcome, setLevelsOutcome] = useState<OfficialLevelsResult | undefined>()
  const [suggestedSource, setSuggestedSource] = useState('')
  const [suggestedConfidence, setSuggestedConfidence] = useState<'high' | 'medium' | 'low'>('low')
  // The compat block the applied suggestion carries, kept in a REF on purpose:
  // it describes the wire format, not the level set, so level/image tweaks must
  // NOT clear it -- markDirty() resets the user-facing draft context, and a
  // state here would wipe the very bytes Apply/stage needs to reproduce what
  // the host autofill writes. Only a fresh Auto-adapt replaces it; Reset
  // discards it along with everything else.
  const appliedCompatRef = useRef<CompatSuggestion | undefined>(undefined)
  // Modality + capacity parts of the applied suggestion. Capacities are
  // DISPLAY-ONLY: they render in the reference block and never touch the
  // official capacity inputs.
  const [budgetField, setBudgetField] = useState<string>(() => initialCompat?.thinkingTokenBudgetField ?? '')
  const [priorityText, setPriorityText] = useState<string>(() => initialCompat?.vllmPriority === undefined ? '' : String(initialCompat.vllmPriority))
  const [maxOutput, setMaxOutput] = useState<string>(() => initialCompat?.supportsMaxOutputTokens === undefined ? '' : String(initialCompat.supportsMaxOutputTokens))
  const previousCompat = useRef<CompatSuggestion | undefined>(initialCompat)
  const [suggestedInputSource, setSuggestedInputSource] = useState<InputSource | undefined>(undefined)
  const [referenceContext, setReferenceContext] = useState<number | undefined>(undefined)
  const [referenceMaxTokens, setReferenceMaxTokens] = useState<number | undefined>(undefined)
  // Once the user edits, the drafts own the row: a re-render that changes
  // the initial props (the official page re-renders on its own edits and on
  // apply) must not overwrite in-flight input. Before any edit the drafts
  // simply follow the props.
  const dirtyRef = useRef(pendingWrite?.defaultEffort !== undefined)
  const previousEfforts = useRef<false | ReasoningEfforts | undefined>(initialEfforts)
  const previousInput = useRef<InputModalities | undefined>(initialInput)
  const previousDefaultEffort = useRef<string | undefined>(initialDefaultEffort)

  useEffect(() => {
    if (!sameEfforts(previousEfforts.current, initialEfforts)) {
      previousEfforts.current = initialEfforts
      if (!dirtyRef.current) setDraft(draftFrom(initialEfforts))
    }
    if (previousInput.current !== initialInput) {
      previousInput.current = initialInput
      // A push that lands while the user is mid-edit must not clobber the
      // draft -- same contract as the level grid above.
      if (!dirtyRef.current) setModality(modalityFrom(initialInput))
    }
    if (previousDefaultEffort.current !== initialDefaultEffort) {
      previousDefaultEffort.current = initialDefaultEffort
      if (!dirtyRef.current) setDefaultEffort(initialDefaultEffort ?? '')
    }
    if (JSON.stringify(previousCompat.current ?? null) !== JSON.stringify(initialCompat ?? null)) {
      previousCompat.current = initialCompat
      if (!dirtyRef.current) {
        setBudgetField(initialCompat?.thinkingTokenBudgetField ?? '')
        setPriorityText(initialCompat?.vllmPriority === undefined ? '' : String(initialCompat.vllmPriority))
        setMaxOutput(initialCompat?.supportsMaxOutputTokens === undefined ? '' : String(initialCompat.supportsMaxOutputTokens))
      }
    }
    // The pick participates in the same sync discipline as the other three
    // parts — its token MUST ride the dependency array, or a pick-only push
    // (another tab, a hand-edited document) never reaches this draft, and a
    // later unrelated Apply writes the stale pick back over the document.
  }, [initialEfforts, initialInput, initialCompat, initialDefaultEffort])

  /**
   * Build the compat bytes from the current draft, optionally replacing one
   * field with the value that a just-fired controlled input is about to set.
   * React batches state updates, so event handlers must pass their next value
   * explicitly instead of asking this function to read the still-old state.
   */
  const compatDraft = (override?: {
    budgetField?: string
    priorityText?: string
    maxOutput?: string
  }): CompatSuggestion | undefined => {
    const out: CompatSuggestion = {}
    const nextBudgetField = override?.budgetField ?? budgetField
    const nextPriorityText = override?.priorityText ?? priorityText
    const nextMaxOutput = override?.maxOutput ?? maxOutput
    if (nextBudgetField !== '') out.thinkingTokenBudgetField = nextBudgetField as CompatSuggestion['thinkingTokenBudgetField']
    const pruned = nextPriorityText.trim()
    if (pruned !== '' && /^-?\d+$/.test(pruned)) out.vllmPriority = Number.parseInt(pruned, 10)
    if (nextMaxOutput === 'true') out.supportsMaxOutputTokens = true
    else if (nextMaxOutput === 'false') out.supportsMaxOutputTokens = false
    return Object.keys(out).length === 0 ? undefined : out
  }
  const compatChanged = (): boolean => {
    // The official page materializes a `compat` object with unrelated keys
    // (chatTemplateKwargs / chatTemplateArgs) as soon as a custom model is
    // saved. Only the fields this editor renders are its business: comparing
    // the whole object reads that empty envelope as a user edit and keeps the
    // row pending forever.
    const pick = (source: CompatSuggestion | undefined): Record<string, unknown> => {
      const record = (source ?? {}) as Record<string, unknown>
      const entries: Array<[string, unknown]> = COMPARED_COMPAT_KEYS
        .filter(key => record[key] !== undefined)
        .map(key => [key, record[key]])
      return Object.fromEntries(entries)
    }
    return JSON.stringify(pick(compatDraft())) !== JSON.stringify(pick(initialCompat))
  }
  // The declared levels of this draft: the pick's value domain.
  // The host draft includes manual edits and excludes levels the provider refused.
  const armedLevels = LEVEL_ORDER.filter(level => officialLevels?.includes(level) ?? draft[level].on)
  const inputInCard = officialInputTypes && syncOfficialInput !== undefined
  // Reset discards only plugin edits. It cannot restore a level removed from
  // the native draft, so keep that draft's corresponding clear until Save.
  const removedDefault = !!(officialReasoning && initialDefaultEffort && initialEfforts
    && Object.hasOwn(initialEfforts, initialDefaultEffort) && officialLevels
    && !officialLevels.includes(initialDefaultEffort))
  const resetDefault = removedDefault ? '' : initialDefaultEffort ?? ''
  const defaultEffortIntent = defaultEffort === resetDefault
    ? undefined
    : defaultEffort === '' ? null : defaultEffort

  // The ladder is not this editor's to change when the official block owns it,
  // so a ladder difference must not make the row read as modified.
  const changed = (!officialReasoning && !sameEfforts(buildIntent(draft), initialEfforts))
    || (!inputInCard && !sameModality(modality, initialInput))
    || compatChanged()
    || defaultEffortIntent !== undefined
    || modeIntent(modeDraft) !== undefined

  /**
   * What this editor last handed the injector, serialized for idempotency.
   *
   * The editor has no commit action of its own since C2: every change reports
   * itself, and the injector decides where the intent lands. React's state
   * updates are asynchronous, so each change point computes its OWN next value
   * and passes it down — nothing here reads a state value the current event has
   * not yet committed to. The ref then collapses repeat reports: a controlled
   * text input fires on every keystroke, and the wire value only moves on some
   * of them.
   */
  const lastCommitRef = useRef<string | undefined>(undefined)
  const otherPendingRef = useRef<PendingWrite | undefined>(undefined)
  const pendingRestored = useRef(false)
  if (!pendingRestored.current) {
    pendingRestored.current = true
    if (pendingWrite !== undefined) {
      const { openaiReasoningMode: _mode, ...other } = pendingWrite
      if (other.efforts !== 'keep' || other.compat !== undefined || other.input !== undefined
          || other.clearCompatKeys?.length || other.defaultEffort !== undefined) otherPendingRef.current = other
    }
  }

  const markDirty = (): void => {
    dirtyRef.current = true
    setSuggested(undefined)
    setSuggestedSource('')
    setSuggestedConfidence('low')
    setSuggestedInputSource(undefined)
    // appliedCompatRef deliberately SURVIVES this (see its declaration) --
    // the commit still has to write the applied suggestion's compat bytes.
    // Reference capacities SURVIVE tweaks too: they are read-only context about
    // the model, not part of the applied suggestion -- only Reset or a fresh
    // Auto-adapt replaces them.
  }

  /**
   * Report the row's complete pending edit to the injector.
   *
   * The whole intent is recomputed from the values handed in, never from the
   * stored state: the caller has just computed them, and reading `draft` here
   * would see the pre-update value on the reporting turn.
   *
   * The ladder part travels as `'keep'` when nothing is armed and nothing is
   * stored: that is a no-op, NOT an unset -- sending `undefined` would stamp
   * the durable unset marker onto a never-declared model and silence host
   * auto-fill.
   */
  const commitPending = (
    nextDraft: DraftLevels,
    nextModality: DraftModality,
    nextDefaultEffort: string,
    compatOverride?: Parameters<typeof compatDraft>[0],
  ): void => {
    const next = buildIntent(nextDraft)
    // The official reasoning block owns the ladder when it is present: every
    // write this editor makes then carries 'keep' for it, so a compat, modality
    // or default-effort edit can never overwrite the official declaration.
    const effortsIntent = officialReasoning
      ? 'keep' as const
      : next === undefined && initialEfforts === undefined ? 'keep' as const : next
    // The modality part travels ONLY when this edit actually changed it: an
    // untouched row must omit the intent entirely -- a null would stamp the
    // durable inputUnset marker onto modalities the user never decided about.
    // Let the official card save its own checkboxes. A second write here
    // would restore the suggestion even after the user edited it by hand.
    const nextInput = inputInCard || sameModality(nextModality, initialInput) ? undefined : buildModalityIntent(nextModality)
    const manualCompat = compatDraft(compatOverride)
    const baseCompat = appliedCompatRef.current
    let writeCompat = baseCompat !== undefined ? { ...baseCompat, ...(manualCompat ?? {}) } : manualCompat
    if (initialCompat?.supportsThinkingTokenBudget === true && initialCompat?.thinkingTokenBudgetField === undefined && writeCompat?.thinkingTokenBudgetField === undefined && (routeApi ?? '').toLowerCase() === 'openai-completions') {
      writeCompat = { ...(writeCompat ?? {}), thinkingTokenBudgetField: 'thinking_token_budget' }
    }
    const defaultEffortOut = nextDefaultEffort === (initialDefaultEffort ?? '')
      ? undefined
      : nextDefaultEffort === '' ? null : nextDefaultEffort
    otherPendingRef.current = {
      efforts: effortsIntent,
      ...(writeCompat === undefined ? {} : { compat: writeCompat }),
      ...(nextInput === undefined ? {} : { input: nextInput }),
      ...compatClearIntent(routeApi, writeCompat),
      ...(defaultEffortOut === undefined ? {} : { defaultEffort: defaultEffortOut }),
    }
    reportPending(modeDraft)
  }

  function reportPending(nextMode: ReasoningModeIntent): void {
    const mode = modeIntent(nextMode)
    const other = otherPendingRef.current
    const write: PendingWrite = {
      ...(other ?? { efforts: 'keep' }),
      ...(mode === undefined ? {} : { openaiReasoningMode: mode }),
    }
    const signature = JSON.stringify(write)
    if (lastCommitRef.current === signature) return
    lastCommitRef.current = signature
    if (other === undefined && mode === undefined) api.withdraw(route, modelId)
    else api.commit(route, modelId, write)
    // "Modified" is DERIVED, never messaged: every handler below clears the
    // message in the same batch, so a pending-save message set here would be
    // overwritten on the very turn it became true (React folds both updates).
    // It renders from `changed` instead — see the message block.
  }

  const patchLevel = (level: (typeof LEVEL_ORDER)[number], on: boolean): void => {
    markDirty()
    // Disarming the level the pick names clears the pick with it: the pick is
    // a level of the declared ladder, and a stale one must not survive.
    const nextDefaultEffort = !on && defaultEffort === level ? '' : defaultEffort
    if (nextDefaultEffort !== defaultEffort) setDefaultEffort(nextDefaultEffort)
    setDraft(current => {
      const next = { ...current, [level]: { ...current[level], on } }
      // Enabling a thinking level pre-fills the conventional spelling.
      if (on && level !== 'off' && next[level].wire.trim().length === 0) {
        next[level] = { ...next[level], wire: level }
      }
      commitPending(next, modality, nextDefaultEffort)
      return next
    })
    setMessage(undefined)
  }

  const patchWire = (level: (typeof LEVEL_ORDER)[number], wire: string): void => {
    markDirty()
    setDraft(current => {
      const next = { ...current, [level]: { ...current[level], wire } }
      commitPending(next, modality, defaultEffort)
      return next
    })
    setMessage(undefined)
  }

  const patchImage = (on: boolean): void => {
    markDirty()
    const nextModality = { declared: true, image: on }
    setModality(nextModality)
    commitPending(draft, nextModality, defaultEffort)
    setMessage(undefined)
  }

  const clearModality = (): void => {
    markDirty()
    const nextModality = { declared: false, image: false }
    setModality(nextModality)
    commitPending(draft, nextModality, defaultEffort)
    setMessage(undefined)
  }

  // Each text field reports on its own change: a controlled input fires per
  // keystroke, and commitPending collapses the ones that do not move the value.
  const patchBudgetField = (value: string): void => {
    markDirty()
    setBudgetField(value)
    commitPending(draft, modality, defaultEffort, { budgetField: value })
    setMessage(undefined)
  }

  const patchPriority = (value: string): void => {
    markDirty()
    setPriorityText(value)
    commitPending(draft, modality, defaultEffort, { priorityText: value })
    setMessage(undefined)
  }

  const patchMaxOutput = (value: string): void => {
    markDirty()
    setMaxOutput(value)
    commitPending(draft, modality, defaultEffort, { maxOutput: value })
    setMessage(undefined)
  }

  const patchDefaultEffort = (value: string): void => {
    markDirty()
    setDefaultEffort(value)
    commitPending(draft, modality, value)
    setMessage(undefined)
  }

  // A removal or rename in DSH's own picker bypasses our checkbox handler.
  // Only drop a level that actually disappeared from this draft. A previously
  // unknown value from an external document must survive opening the card.
  const previousLevels = useRef(officialLevels)
  useEffect(() => {
    // Auto-adapt edits several native rows before the final ladder settles.
    if (busy) return
    const before = previousLevels.current
    previousLevels.current = officialLevels
    if (!officialReasoning || !officialLevels || !defaultEffort || !before?.includes(defaultEffort)
        || officialLevels.includes(defaultEffort) || isCurrentRow?.() === false) return
    patchDefaultEffort('')
  }, [officialLevels, officialReasoning, defaultEffort, busy])

  const patchMode = (value: string): void => {
    const nextMode = parseOpenAIReasoningMode(value) ?? null
    setModeDraft(nextMode === (initialMode ?? null) ? undefined : nextMode)
    reportPending(nextMode)
    setMessage(undefined)
  }

  const applySuggestion = (
    parts: {
      efforts: ReasoningEfforts | false
      source: string
      confidence: 'high' | 'medium' | 'low'
      compat?: CompatSuggestion
      input?: InputModalities
      inputSource?: InputSource
      contextWindow?: number
      maxTokens?: number
    },
    official?: OfficialLevelsResult,
  ): void => {
    markDirty()
    const nextDraft = draftFrom(parts.efforts)
    // Only the host card writes its own ladder (commitPending forces 'keep').
    if (!officialReasoning) setDraft(nextDraft)
    // The suggestion's own modality, when it carries one; else the draft's.
    const nextModality = parts.input === undefined ? modality : modalityFrom(parts.input)
    if (parts.input !== undefined) {
      setModality(nextModality)
      if (officialInputTypes) syncOfficialInput?.(parts.input)
    }
    setSuggested(parts.efforts)
    setLevelsOutcome(official)
    setSuggestedSource(parts.source)
    setSuggestedConfidence(parts.confidence)
    appliedCompatRef.current = parts.compat
    setSuggestedInputSource(parts.inputSource)
    setReferenceContext(parts.contextWindow)
    setReferenceMaxTokens(parts.maxTokens)
    if (!officialReasoning) {
      setMessage({
        kind: 'info',
        text: t('appliedHint', { source: parts.source, confidence: t('confidence_' + parts.confidence) }),
      })
    }
    // One commit for the whole suggestion, so the ledger never holds the
    // ladder without the compat block that makes its wire spellings work. A
    // row the official block owns commits only the parts this plugin still
    // holds (compat / modalities); with neither, there is nothing to write.
    if (!officialReasoning || parts.compat !== undefined || (!inputInCard && parts.input !== undefined)) {
      commitPending(officialReasoning ? draft : nextDraft, nextModality, defaultEffort)
    }
  }

  const autoAdapt = async (): Promise<void> => {
    setBusy(true)
    setMessage(undefined)
    try {
      // A staged route has no stored profile yet; the card's own typed
      // protocol/endpoint are the facts inference has to work with.
      const reply = staged
        ? await api.suggest(route, modelId, modelName, { ...(routeApi === undefined ? {} : { api: routeApi }), ...(routeBaseURL === undefined ? {} : { baseURL: routeBaseURL }) })
        : await api.suggest(route, modelId, modelName)
      if (!reply.ok) {
        setMessage({ kind: 'error', text: reply.error === 'no-suggestion' ? t('noSuggestion') : reply.error })
        return
      }
      if (isCurrentRow?.() === false) return
      const official = officialReasoning ? await syncOfficialLevels?.(reply.suggestion.efforts) : undefined
      if (isCurrentRow?.() === false) return
      applySuggestion(reply.suggestion, official)
    } catch (error) {
      setMessage({ kind: 'error', text: t('writeError', { message: String(error) }) })
    } finally {
      setBusy(false)
    }
  }

  const reset = (): void => {
    // Back to the SAVED declarations, not to "everything off": Reset means
    // "discard my edits". Clearing a declaration is still one flow away --
    // uncheck everything (the unset intent).
    dirtyRef.current = false
    // The ledger outlives this component's state: without withdrawing, the
    // discard is cosmetic and the official Save writes the edits anyway.
    const resetWrite: PendingWrite | undefined = removedDefault ? { efforts: 'keep', defaultEffort: null } : undefined
    if (resetWrite) api.commit(route, modelId, resetWrite)
    else api.withdraw(route, modelId)
    setDraft(draftFrom(initialEfforts))
    setModality(modalityFrom(initialInput))
    setDefaultEffort(resetDefault)
    setModeDraft(undefined)
    otherPendingRef.current = resetWrite
    setBudgetField(initialCompat?.thinkingTokenBudgetField ?? '')
    setPriorityText(initialCompat?.vllmPriority === undefined ? '' : String(initialCompat.vllmPriority))
    setMaxOutput(initialCompat?.supportsMaxOutputTokens === undefined ? '' : String(initialCompat.supportsMaxOutputTokens))
    setSuggested(undefined)
    setSuggestedSource('')
    setSuggestedConfidence('low')
    appliedCompatRef.current = undefined
    setSuggestedInputSource(undefined)
    setReferenceContext(undefined)
    setReferenceMaxTokens(undefined)
    setMessage(undefined)
    // Let the next edit report itself again: the collapsed signature belongs
    // to the intent that was just withdrawn.
    lastCommitRef.current = undefined
  }

  // Default-wire warning (issue #2): a stored forced-thinking ladder sends
  // an off-equivalent on Default/test calls. The format prefers the just
  // applied suggestion, else the knowledge base for this route.
  const wireFormat = appliedCompatRef.current?.thinkingFormat
    ?? suggestEfforts(modelId, {
      ...(routeApi === undefined ? {} : { api: routeApi }),
      ...(routeBaseURL === undefined ? {} : { baseURL: routeBaseURL }),
    }).compat?.thinkingFormat
  const wireRisk = defaultWireRisk(initialEfforts, wireFormat)

  const disabled = readOnly || busy

  return (
    <div className="bre-effort-editor" data-plugin={PLUGIN_ID}>
      <div className="bre-effort-head">
        <span className="bre-effort-title">{t('reasoningEffort')}</span>
        <Button size="sm"
          type="button"
          className="bre-link-button"
          disabled={disabled}
          onClick={() => { void autoAdapt() }}
        >
          {t('autoAdapt')}
        </Button>
      </div>
      {officialReasoning ? <p className="bre-effort-note">{t('officialLevelsNote')}</p> : null}
      {officialReasoning
        ? null
        : (
          <div className="bre-effort-grid">
            {LEVEL_ORDER.map(level => {
              const cell = draft[level]
              return (
                <label key={level} className="bre-effort-row">
                  <input
                    type="checkbox"
                    checked={cell.on}
                    disabled={disabled}
                    aria-label={t('level_' + level) + ' ' + String(index + 1)}
                    onChange={(event) => { patchLevel(level, event.target.checked) }}
                  />
                  <span className="bre-effort-level">{t('level_' + level)}</span>
                  {/* Every armed level takes a wire input, off included: a
                      non-null off spelling is what some formats send to close
                      thinking (OpenAI's none spelling, or the deepseek/zai
                      explicit disabled object); an empty one sends nothing. */}
                  {cell.on
                    ? (
                      <input
                        type="text"
                        className="bre-effort-wire"
                        value={cell.wire}
                        disabled={disabled}
                        placeholder={t('wirePlaceholder')}
                        aria-label={t('level_' + level) + ' ' + t('wireValue')}
                        onChange={(event) => { patchWire(level, event.target.value) }}
                      />
                    )
                    : <span className="bre-effort-empty" />}
                </label>
              )
            })}
          </div>
        )}
      {modeAvailable ? (
        <div className="bre-modality">
          <span className="bre-effort-title">{t('reasoningMode')}</span>
          <SegmentedControl
            id={modeId}
            className="bre-mode"
            label={t('reasoningMode') + ' ' + String(index + 1)}
            disabled={disabled}
            value={modeValue || 'inherit'}
            options={[
              { value: 'inherit', label: t('reasoningModeInherit') },
              { value: 'standard', label: t('reasoningModeStandard') },
              { value: 'pro', label: t('reasoningModePro') },
            ]}
            onChange={value => { patchMode(value === 'inherit' ? '' : value) }}
          />
          {(['inherit', 'standard', 'pro'] as const).map(mode => (
            <p
              key={mode}
              className="bre-modality-note"
              role="tabpanel"
              id={modeId + '-' + mode + '-panel'}
              aria-labelledby={modeId + '-' + mode}
              hidden={mode !== (modeValue || 'inherit')}
            >
              {t(mode === 'inherit' ? 'reasoningModeHint' : mode === 'pro' ? 'reasoningProHint' : 'reasoningStandardHint')}
            </p>
          ))}
        </div>
      ) : null}
      {armedLevels.length > 0 ? (
        <div className="bre-modality">
          <span className="bre-effort-title">{t('defaultEffortLabel')}</span>
          <label className="bre-modality-row">
            <select
              className="bre-select"
              disabled={disabled}
              aria-label={t('defaultEffortLabel') + ' ' + String(index + 1)}
              value={defaultEffort}
              onChange={(event) => { patchDefaultEffort(event.target.value) }}
            >
              <option value="">{t('defaultEffortUnset')}</option>
              {/* A pick pushed from outside the draft (a hand-edited
                  document) can name a level this draft no longer declares:
                  render it anyway, so the select shows the real state
                  instead of silently blanking to the first option. */}
              {(defaultEffort !== '' && !armedLevels.includes(defaultEffort as (typeof LEVEL_ORDER)[number])
                ? [...armedLevels, defaultEffort as (typeof LEVEL_ORDER)[number]]
                : armedLevels
              ).map(level => (
                <option key={level} value={level}>{t('level_' + level)}</option>
              ))}
            </select>
            {defaultEffort !== '' ? (
              <Button size="sm"
                type="button"
                className="bre-link-button bre-modality-clear"
                disabled={disabled}
                onClick={() => { patchDefaultEffort('') }}
              >
                {t('clearDefaultEffort')}
              </Button>
            ) : null}
          </label>
          <p className="bre-modality-note">{t('defaultEffortHint')}</p>
        </div>
      ) : null}
      {/* The official page owns input types from 0.1.6-alpha.2 on (its
          ModelInputTypes control was sniffed in this row's disclosure): the
          official editor is the single surface then, so this section stands
          down. Older kernels keep it. */}
      {officialInputTypes ? null : (
        <div className="bre-modality">
          <span className="bre-effort-title">{t('inputModality')}</span>
          <label className="bre-modality-row">
            <input
              type="checkbox"
              checked={modality.declared && modality.image}
              disabled={disabled}
              aria-label={t('modalityImage') + ' ' + String(index + 1)}
              onChange={(event) => { patchImage(event.target.checked) }}
            />
            <span className="bre-effort-level">{t('modalityImage')}</span>
            {modality.declared
              ? (
                <Button size="sm"
                  type="button"
                  className="bre-link-button bre-modality-clear"
                  disabled={disabled}
                  onClick={clearModality}
                >
                  {t('clearDeclaration')}
                </Button>
              )
              : null}
          </label>
          {!modality.declared ? <p className="bre-modality-note">{t('modalityInherit')}</p> : null}
        </div>
      )}
      {(routeApi ?? '').toLowerCase() === 'openai-completions' ? (
        <div className="bre-compat">
          <span className="bre-effort-title">{t('compatTitle')}</span>
          <label className="bre-compat-row">
            <span className="bre-compat-label">{t('budgetFieldLabel')}</span>
            <select
              className="bre-select"
              disabled={disabled}
              aria-label={t('budgetFieldLabel') + ' ' + String(index + 1)}
              value={budgetField}
              onChange={(event) => { patchBudgetField(event.target.value) }}
            >
              <option value="">{t('budgetUnset')}</option>
              <option value="thinking_token_budget">thinking_token_budget</option>
              <option value="thinking_budget">thinking_budget</option>
              <option value="thinking_budget_tokens">thinking_budget_tokens</option>
            </select>
            <span className="bre-compat-hint">{t('budgetFieldHint')}</span>
          </label>
          <div className="bre-compat-row">
            <label className="bre-compat-field">
              <span className="bre-compat-label">{t('priorityLabel')}</span>
              <input
                type="text"
                inputMode="numeric"
                className="bre-text-input"
                value={priorityText}
                disabled={disabled}
                placeholder={t('priorityPlaceholder')}
                aria-label={t('priorityLabel') + ' ' + String(index + 1)}
                onChange={(event) => { patchPriority(event.target.value) }}
              />
            </label>
            <span className="bre-compat-hint">{t('priorityHint')}</span>
            {priorityText.trim() !== '' && !/^-?\d+$/.test(priorityText.trim()) ? <p className="bre-effort-note bre-error">{t('priorityInvalid')}</p> : null}
          </div>
          {initialCompat?.supportsThinkingTokenBudget === true && initialCompat?.thinkingTokenBudgetField === undefined ? <p className="bre-effort-note">{t('aliasMigrated')}</p> : null}
        </div>
      ) : null}
      {(routeApi ?? '').toLowerCase() === 'openai-responses' ? (
        <div className="bre-compat">
          <span className="bre-effort-title">{t('compatTitle')}</span>
          <label className="bre-compat-row">
            <span className="bre-compat-label">{t('maxOutputLabel')}</span>
            <select
              className="bre-select"
              disabled={disabled}
              aria-label={t('maxOutputLabel') + ' ' + String(index + 1)}
              value={maxOutput}
              onChange={(event) => { patchMaxOutput(event.target.value) }}
            >
              <option value="">{t('maxOutputUnset')}</option>
              <option value="true">{t('maxOutputOn')}</option>
              <option value="false">{t('maxOutputOff')}</option>
            </select>
            <span className="bre-compat-hint">{t('maxOutputHint')}</span>
          </label>
        </div>
      ) : null}
      {staged ? <p className="bre-effort-note">{t('stagedHint')}</p> : null}
      {initialEfforts === false ? <p className="bre-effort-note">{t('reasoningDisabled')}</p> : null}
      {wireRisk === undefined
        ? null
        : <p className="bre-effort-note">{t(wireRisk === 'thinking-disabled' ? 'defaultRiskDisabled' : 'defaultRiskQwen')}</p>}
      {/* Unsetting says what it does: the save path below turns an
          all-off draft over a stored declaration into the durable unset
          marker, i.e. bare provider-default requests (the relay-compat
          mode of issue #2). Never-declared rows map to keep, so the hint
          stays hidden there exactly as the write does. */}
      {!officialReasoning && buildIntent(draft) === undefined && initialEfforts !== undefined
        ? <p className="bre-effort-note">{t('bareHint')}</p> : null}
      {suggested !== undefined ? (
        <div className="bre-suggestion">
          <p className="bre-effort-note">
            {officialReasoning && levelsOutcome?.status !== 'driven'
              ? t('officialLevelsSuggest', { levels: effortSummary(suggested) })
              : t('appliedHint', { source: suggestedSource, confidence: t('confidence_' + suggestedConfidence) })}
          </p>
          {officialReasoning && levelsOutcome?.status === 'driven' ? (
            <p className="bre-effort-note">
              {t('officialLevelsDriven')}
              {levelsOutcome.unmet.length > 0 ? ' ' + t('officialLevelsUnmet', { items: levelsOutcome.unmet.join(', ') }) : null}
            </p>
          ) : null}
          {suggestedInputSource === undefined
            ? null
            : (
              <p className="bre-effort-note">
                {suggestedInputSource === 'endpoint'
                  ? t('inputHintEndpoint')
                  : suggestedInputSource === 'knowledge'
                    ? t('inputHintKnowledge')
                    : t('inputHintHeuristic')}
              </p>
            )}
          {referenceContext === undefined && referenceMaxTokens === undefined
            ? null
            : (
              <div className="bre-reference">
                <span className="bre-reference-title">{t('referenceTitle')}</span>
                <span className="bre-reference-values">
                  {referenceContext === undefined ? null : (
                    <span>{t('contextWindowLabel')} <b>{COUNT.format(referenceContext)}</b></span>
                  )}
                  {referenceMaxTokens === undefined ? null : (
                    <span>{t('maxTokensLabel')} <b>{COUNT.format(referenceMaxTokens)}</b></span>
                  )}
                </span>
              </div>
            )}
        </div>
      ) : null}
      {message === undefined ? null : (
        <p className={'bre-effort-message bre-' + message.kind} role={message.kind === 'error' ? 'alert' : 'status'}>
          {message.text}
        </p>
      )}
      {!changed
        ? null
        : (
          <p className="bre-effort-message bre-info" role="status">
            {t('pendingSave')}
          </p>
        )}
      {!changed ? null : <p className="bre-effort-note">{t('pendingHint')}</p>}
      {/* No commit button since C2: the row's edits land with the official
          card's own Save (issue #7), so the only action left is discarding
          them. A card-level commit would ride the frozen revision baseline
          that made that Save fail in the first place. */}
      <div className="bre-effort-actions">
        <Button size="sm"
          type="button"
          variant="outline" className="bre-secondary-button"
          disabled={disabled || !changed}
          onClick={reset}
        >
          {t('reset')}
        </Button>
      </div>
    </div>
  )
}

export type { DraftLevels }
