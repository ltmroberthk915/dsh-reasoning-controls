import type { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import { assertCompatiblePlugins } from '../src/coexistence.js'

function fixture(name: string, disabled = false) {
  return { get: () => ({ entries: () => [{ options: { name }, disabled }] }) } as unknown as Context
}

describe('Cordis plugin conflicts', () => {
  it.each(['dsh-openai-reasoning-controls', 'dsh-better-reasoning-effort', '@zhourenke/dsh-reasoning-mode'])('guards overlapping %s only while enabled', name => {
    expect(() => assertCompatiblePlugins(fixture(name))).toThrow(name)
    expect(() => assertCompatiblePlugins(fixture(name, true))).not.toThrow()
  })
  it('permits unrelated plugins and standalone SDK instances', () => {
    expect(() => assertCompatiblePlugins(fixture('dsh-codex-subscription'))).not.toThrow()
    expect(() => assertCompatiblePlugins({} as Context)).not.toThrow()
  })
})
