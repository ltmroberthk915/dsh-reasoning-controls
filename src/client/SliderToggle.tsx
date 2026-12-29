import { useId, useLayoutEffect, useRef, useSyncExternalStore } from 'react'
import { Switch } from '@deepseek-ai/dsh-client-ui-primitives/client'
import { setSliderEnabled, sliderEnabled, subscribeSliderEnabled } from './slider-pref.js'
import type { ModelsPageInjection } from './injection/models-page.js'

export interface SliderToggleProps {
  t: (key: string) => string
  page: ModelsPageInjection
}

export function SliderToggle({ t, page }: SliderToggleProps) {
  const root = useRef<HTMLDivElement>(null)
  const description = useId()
  const enabled = useSyncExternalStore(subscribeSliderEnabled, sliderEnabled)
  const editors = useSyncExternalStore(page.subscribe, page.getSnapshot)
  useLayoutEffect(() => {
    const section = root.current?.closest<HTMLElement>('[class*="_section"], .section')
    if (section) return page.attach(section)
  }, [page])
  return (
    <>
      <div ref={root} className="bre-slider-setting">
        <div className="bre-slider-setting-row">
          <div className="bre-slider-setting-copy">
            <div className="bre-slider-setting-title">{t('sliderToggleTitle')}</div>
            <div className="bre-slider-setting-description" id={description}>{t('sliderToggleDescription')}</div>
          </div>
          <Switch label={t('sliderToggleAria')} describedBy={description} checked={enabled} onChange={setSliderEnabled} />
        </div>
      </div>
      {editors}
    </>
  )
}
