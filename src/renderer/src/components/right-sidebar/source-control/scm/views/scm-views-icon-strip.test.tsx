// @vitest-environment happy-dom

import React, { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ScmViewId } from './scm-view-registry'
import { ScmViewsIconStrip } from './scm-views-icon-strip'

let root: Root | null = null
let container: HTMLDivElement | null = null

function Strip({ unsupported }: { unsupported?: ReadonlyMap<ScmViewId, string> }) {
  const [current, setCurrent] = useState<ScmViewId>('commits')
  return (
    <TooltipProvider>
      <ScmViewsIconStrip
        current={current}
        defaultViewId="commits"
        canFilter
        unsupported={unsupported ?? new Map()}
        onSelect={setCurrent}
        onFilterRepositories={() => {}}
        onSetAsDefault={() => {}}
      />
    </TooltipProvider>
  )
}

async function mount(element: React.ReactElement): Promise<void> {
  container = document.createElement('div')
  document.body.append(container)
  root = createRoot(container)
  await act(async () => root!.render(element))
}

function icon(id: ScmViewId): HTMLButtonElement {
  return container!.querySelector<HTMLButtonElement>(`[data-scm-view-icon="${id}"]`)!
}

afterEach(() => {
  act(() => root?.unmount())
  container?.remove()
  root = null
  container = null
})

describe('ScmViewsIconStrip', () => {
  it('switches with a plain button and keeps focus on the new selection', async () => {
    await mount(<Strip />)
    expect(icon('commits').getAttribute('aria-haspopup')).toBe('menu')
    expect(icon('branches').hasAttribute('aria-haspopup')).toBe(false)

    icon('branches').focus()
    await act(async () => icon('branches').click())

    expect(icon('branches').getAttribute('aria-pressed')).toBe('true')
    expect(icon('branches').getAttribute('aria-haspopup')).toBe('menu')
    expect(icon('commits').hasAttribute('aria-haspopup')).toBe(false)
    expect(document.activeElement).toBe(icon('branches'))
  })

  it('disables views the host cannot show', async () => {
    await mount(<Strip unsupported={new Map([['tags', 'Update Orca on host to use Tags']])} />)
    expect(icon('tags').disabled).toBe(true)
    expect(icon('commits').disabled).toBe(false)
  })
})
