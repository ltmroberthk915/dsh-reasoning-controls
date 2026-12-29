/** Session-scoped contributions to the DSH 0.4 composer menu. */
import { createElement, useEffect, useSyncExternalStore } from 'react'
import type { ReactNode } from 'react'
import { IconChevronRightOutlineRegular, MenuItemButton } from '@deepseek-ai/dsh-client-ui-primitives/client'
import type { PropsLocale, PropsRuntime, SlotCore } from '@deepseek-ai/dsh-client-ui-slots/client'
import type {} from '@deepseek-ai/dsh-client-ui-model-selection/client'
import { PLUGIN_ID, STORE_NS } from '../../constants.js'
import { ComposerSlider, sliderLevels } from '../ComposerSlider.js'
import { sliderEnabled, subscribeSliderEnabled } from '../slider-pref.js'
import type { ClientContext, ModelDirectoryLike } from '../types.js'

const OPTIONS = 'conversation.input.model.options'
const PANE = 'conversation.input.model.pane'

type Injected = { directory: ModelDirectoryLike | undefined } & PropsLocale<typeof STORE_NS>
type OptionProps = Injected & PropsRuntime<typeof OPTIONS>
type PaneProps = Injected & PropsRuntime<typeof PANE>

function SliderOption({ directory, t, locked, openPane }: OptionProps): ReactNode {
  const enabled = useSyncExternalStore(subscribeSliderEnabled, sliderEnabled)
  const state = useSyncExternalStore(
    notify => directory?.store.subscribe(notify) ?? (() => {}),
    () => directory?.store.getSnapshot(),
  )
  if (!enabled || !state || sliderLevels(state).length === 0) return null
  const title = t('sliderToggleTitle')
  // ModelSelect uses this button attribute to restore focus on Escape.
  const row = {
    'data-model-menu-pane': PLUGIN_ID,
    disabled: locked,
    onSelect: () => openPane({ key: PLUGIN_ID, title }),
    children: createElement('span', { className: 'bre-model-option' },
      title, createElement(IconChevronRightOutlineRegular)),
  }
  return createElement(MenuItemButton, row)
}

function SliderPane({ directory, t, locked, reportFailure, dismiss }: PaneProps): ReactNode {
  const enabled = useSyncExternalStore(subscribeSliderEnabled, sliderEnabled)
  useEffect(() => {
    if (!enabled || !directory) dismiss()
  }, [enabled, directory, dismiss])
  if (!enabled || !directory) return null
  return createElement(ComposerSlider, { directory, t, locked, reportFailure })
}

/** Keep both registrations tied to their owner's slot declaration and session. */
export function registerComposerMenu(
  ctx: ClientContext,
  ensure: (sessionId: string) => ModelDirectoryLike | undefined,
): () => void {
  type Slots = Pick<SlotCore, 'register'> & {
    inject(name: typeof OPTIONS | typeof PANE, setup: () => () => void): () => void
  }
  const { slots } = ctx as unknown as { slots: Slots }
  const inject = (sessionId: string) => ({ directory: ensure(sessionId) })
  const disposePane = slots.inject(PANE, () => slots.register({
    name: PANE, key: PLUGIN_ID, locale: STORE_NS, inject,
  }, SliderPane))
  const disposeOption = slots.inject(OPTIONS, () => slots.register({
    name: OPTIONS, id: PLUGIN_ID, locale: STORE_NS, inject,
  }, SliderOption))
  return () => {
    disposeOption?.()
    disposePane?.()
  }
}
