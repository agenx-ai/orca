import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { MenuItemBlockedReason } from './menu-item-blocked-reason'
import { TooltipProvider } from './tooltip'

it.each([
  ['Fetch', 'Fetch. Host offline.'],
  ['Create Branch…', 'Create Branch… Host offline.'],
  ['Fetch.', 'Fetch. Host offline.'],
  ['更新！', '更新！ Host offline.']
])('adds a separator to the accessible name for %s only when needed', (label, name) => {
  const html = renderToStaticMarkup(
    <TooltipProvider>
      <MenuItemBlockedReason
        label={label}
        reason="Host offline."
        side="left"
        render={(props) => <button {...props}>{label}</button>}
      />
    </TooltipProvider>
  )
  expect(html).toContain(`aria-label="${name}"`)
})
