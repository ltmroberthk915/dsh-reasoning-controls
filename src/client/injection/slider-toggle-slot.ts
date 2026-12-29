import { PLUGIN_ID, STORE_NS } from '../../constants.js'
import { SliderToggle } from '../SliderToggle.js'
import type { ClientContext, SlotRegistrarFace } from '../types.js'
import type { ModelsPageInjection } from './models-page.js'

/** The footer owns the lifecycle of the model page and its row portals. */
export function registerSliderToggleSlot(ctx: ClientContext, page: ModelsPageInjection): () => void {
  const { slots } = ctx as ClientContext & { slots: SlotRegistrarFace }
  const name = 'settings.models.footer'
  const dispose = slots.inject(name, () => slots.register({
    name, id: PLUGIN_ID + '-slider-toggle', order: 15, locale: STORE_NS, inject: () => ({ page }),
  }, SliderToggle))
  return typeof dispose === 'function' ? dispose as () => void : () => {}
}
