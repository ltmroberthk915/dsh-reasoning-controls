import type { Context } from '@deepseek-ai/cordis'
import { PREVIOUS_ID } from './constants.js'

// Inspect Cordis entries, not installed packages. Loader's disabled getter
// accounts for inactive parent groups and conditional profile patches.
interface Entry { options: { name?: string }; disabled: boolean }
interface Loader { entries(): Iterable<Entry> }
const conflicts = new Set([
  PREVIOUS_ID, 'dsh-better-reasoning-effort',
  '@zhourenke/dsh-reasoning-mode', 'dsh-openai-reasoning-mode',
])

export function conflictingPlugin(ctx: Context): string | undefined {
  const loader = ctx.get?.('loader') as Loader | undefined
  if (!loader?.entries) return
  for (const entry of loader.entries()) {
    const key = entry.options.name
    if (!key || !conflicts.has(key)) continue
    try {
      if (!entry.disabled) return key
    } catch {
      // DSH treats a failed disabled expression as an inactive entry.
    }
  }
}

export function assertCompatiblePlugins(ctx: Context): void {
  const other = conflictingPlugin(ctx)
  if (other) throw new Error(`高级推理控制与 ${other} 功能冲突。请先停用 ${other}，再启用高级推理控制。`)
}
