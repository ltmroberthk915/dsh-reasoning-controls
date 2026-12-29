/** Session-scoped contributions to the DSH 0.4 composer menu. */
import { createElement, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import type { PropsLocale, PropsRuntime, SlotCore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import { PLUGIN_ID, STORE_NS } from '../../constants.js'
import { ComposerSlider } from '../ComposerSlider.js'
import { sliderEnabled, subscribeSliderEnabled } from '../slider-pref.js'
import type { ClientContext, ModelDirectoryLike } from '../types.js'

const OPTIONS = 'conversation.input.model.options'

type OptionProps = {
  sessionId: string
  directory: ModelDirectoryLike | undefined
} & PropsLocale<typeof STORE_NS> & PropsRuntime<typeof OPTIONS>

function SliderOption({ sessionId, directory, t, locked, reportFailure, dismiss }: OptionProps): ReactNode {
  const enabled = useSyncExternalStore(subscribeSliderEnabled, sliderEnabled)
  if (!enabled || !directory) return null
  return createElement(ComposerSlider, { key: sessionId, directory, t, locked, reportFailure, dismiss })
}

/** Render directly after the native options in the current session's model menu. */
export function registerComposerMenu(
  ctx: ClientContext,
  ensure: (sessionId: string) => ModelDirectoryLike | undefined,
): () => void {
  type Slots = Pick<SlotCore, 'register'> & {
    inject(name: typeof OPTIONS, setup: () => () => void): () => void
  }
  const { slots } = ctx as unknown as { slots: Slots }
  const dispose = slots.inject(OPTIONS, () => slots.register({
    name: OPTIONS, id: PLUGIN_ID, locale: STORE_NS, order: 10000,
    inject: (sessionId: string) => ({ sessionId, directory: ensure(sessionId) }),
  }, SliderOption))
  return () => dispose?.()
}
