// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  localStorage.clear()
  vi.resetModules()
})

it('keeps the previous slider preference and only writes to the new namespace', async () => {
  const legacy = 'dsh-openai-reasoning-controls.slider.enabled'
  localStorage.setItem(legacy, 'false')
  const pref = await import('../src/client/slider-pref.js')
  expect(pref.sliderEnabled()).toBe(false)
  pref.setSliderEnabled(true)
  expect(localStorage.getItem(legacy)).toBe('false')
  expect(localStorage.getItem(pref.SLIDER_PREF_KEY)).toBe('true')
  vi.resetModules()
  expect((await import('../src/client/slider-pref.js')).sliderEnabled()).toBe(true)
})
