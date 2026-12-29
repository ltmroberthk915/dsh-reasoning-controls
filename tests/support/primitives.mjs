// Exercise DSH's published controls, including their real keyboard handlers.
// The client entry registers its chunks with the shell instead of exporting ESM.
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import * as React from 'react'
import * as jsx from 'react/jsx-runtime'
import * as dom from 'react-dom'
import * as store from '@deepseek-ai/dsh-client-store'

const name = '@deepseek-ai/dsh-client-ui-primitives'
const path = createRequire(import.meta.url).resolve(name + '/client')
const modules = new Map(Object.entries({
  react: React, 'react/jsx-runtime': jsx, 'react-dom': dom, '@deepseek-ai/dsh-client-store': store,
}))
function resolve(id) {
  if (!modules.has(id)) throw new Error('Unresolved DSH UI dependency ' + id)
  return modules.get(id)
}
const loader = {
  load({ id, chunk, factory }) {
    modules.set(chunk ? './' + chunk : id, factory(resolve))
  },
}
const browser = globalThis.window ?? new EventTarget()
const previous = browser.__ModuleLoader__
try {
  browser.__ModuleLoader__ = loader
  new Function('window', readFileSync(path, 'utf8'))(browser)
} finally {
  if (previous === undefined) delete browser.__ModuleLoader__
  else browser.__ModuleLoader__ = previous
}
export const { AnimatedRows, Checkbox, Tooltip, useRowDragPreview, IconChevronDownOutlineRegular, IconDragDotsFillRegular, Button, Input, Switch, SegmentedControl, MenuItemButton, IconChevronRightOutlineRegular, IconTrashOutlineRegular, IconPlusOutlineRegular } = resolve(name)
