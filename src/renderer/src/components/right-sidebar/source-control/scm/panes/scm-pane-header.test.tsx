// @vitest-environment happy-dom
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { compile } from '@tailwindcss/node'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ScmPaneHeader } from './scm-pane-header'

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback
}))

afterEach(cleanup)

const assetsDir = join(import.meta.dirname, '../../../../../assets')
const mainCss = readFileSync(join(assetsDir, 'main.css'), 'utf8')

type CssBlock = { prelude: string; body: string; parents: string[] }

function cssBlocks(css: string): CssBlock[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const blocks: CssBlock[] = []
  const open: { prelude: string; start: number }[] = []
  let preludeStart = 0
  for (let index = 0; index < source.length; index++) {
    const char = source[index]
    if (char === '{') {
      const prelude = source.slice(preludeStart, index).trim()
      open.push({ prelude, start: index + 1 })
      preludeStart = index + 1
    } else if (char === '}') {
      const block = open.pop()
      if (block) {
        blocks.push({
          prelude: block.prelude,
          body: source.slice(block.start, index),
          parents: open.map((parent) => parent.prelude)
        })
      }
      preludeStart = index + 1
    } else if (char === ';') {
      preludeStart = index + 1
    }
  }
  return blocks
}

function escapeClass(className: string): string {
  return className.replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`)
}

function escapingRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function rulesForClass(blocks: readonly CssBlock[], className: string): CssBlock[] {
  const selector = `.${escapeClass(className)}`
  const pattern = new RegExp(`${escapingRegex(selector)}(?![a-zA-Z0-9_-]|\\\\)`)
  return blocks.filter(
    (block) =>
      !block.parents.some((parent) => parent.startsWith('@keyframes')) &&
      pattern.test(block.prelude)
  )
}

function renderHeader(): HTMLElement {
  render(
    <TooltipProvider>
      <ScmPaneHeader
        title="Commits"
        collapsed={false}
        bodyId="pane-body"
        first
        hideActionsUntilRevealed
        persistentActions={<button type="button">Icons</button>}
        actions={<button type="button">Refresh</button>}
        menu={<div>Menu</div>}
        onToggleCollapsed={() => {}}
      />
    </TooltipProvider>
  )
  const actions = document.querySelector<HTMLElement>('[data-scm-pane-actions]')
  if (!actions) {
    throw new Error('Missing pane actions')
  }
  return actions
}

it('keeps hover-device title actions collapsed until focus, hover or menu and never collapses them without hover', async () => {
  const actions = renderHeader()
  const classes = [...actions.classList]
  expect(classes).toContain('can-hover:max-w-0')
  expect(classes).toContain('can-hover:overflow-clip')
  expect(classes).toContain('can-hover:opacity-0')
  expect(classes).toContain('group-focus-within/scm-pane:max-w-none')
  expect(classes).toContain('group-hover/scm-pane:max-w-none')
  expect(classes).toContain('has-[[aria-expanded=true]]:max-w-none')

  const buttons = [...actions.querySelectorAll<HTMLButtonElement>('button')]
  expect(buttons.map((button) => button.textContent)).toEqual(['Icons', 'Refresh', ''])
  for (const button of buttons) {
    expect(button.disabled).toBe(false)
    expect(button.tabIndex).toBe(0)
  }
  const refresh = screen.getByRole('button', { name: 'Refresh' })
  refresh.focus()
  expect(document.activeElement).toBe(refresh)
  expect(actions.contains(refresh)).toBe(true)
  const more = actions.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"]')
  expect(more?.getAttribute('aria-label')).toBe('More actions')
  more?.focus()
  expect(document.activeElement).toBe(more)

  const compiled = await compile(mainCss, { base: assetsDir, onDependency: () => {} })
  const blocks = cssBlocks(compiled.build(classes))
  const collapsed = ['can-hover:max-w-0', 'can-hover:overflow-clip', 'can-hover:opacity-0'].flatMap(
    (className) => rulesForClass(blocks, className)
  )
  expect(collapsed.length).toBeGreaterThanOrEqual(3)
  // Hover-capable devices: collapsed at rest, only under the hover media query.
  for (const block of collapsed) {
    expect(block.parents.some((parent) => parent.includes('(hover: hover)'))).toBe(true)
    expect(block.parents.some((parent) => parent.includes('(hover: none)'))).toBe(false)
  }
  expect(
    rulesForClass(blocks, 'can-hover:max-w-0').some((block) =>
      block.body.replace(/\s+/g, '').includes('max-width:0')
    )
  ).toBe(true)

  // Without hover the collapse rules never match, so only the reveal rules can affect size.
  const alwaysReveal = [
    'group-focus-within/scm-pane:max-w-none',
    'group-focus-within/scm-pane:overflow-visible',
    'group-focus-within/scm-pane:opacity-100',
    'has-[[aria-expanded=true]]:max-w-none',
    'has-[[aria-expanded=true]]:overflow-visible',
    'has-[[aria-expanded=true]]:opacity-100'
  ].flatMap((className) => rulesForClass(blocks, className))
  expect(alwaysReveal.length).toBeGreaterThanOrEqual(6)
  for (const block of alwaysReveal) {
    expect(block.parents.some((parent) => parent.includes('(hover: hover)'))).toBe(false)
  }
  expect(
    alwaysReveal.some((block) => block.body.replace(/\s+/g, '').includes('max-width:none'))
  ).toBe(true)
  expect(alwaysReveal.some((block) => block.body.replace(/\s+/g, '').includes('opacity:1'))).toBe(
    true
  )
  expect(rulesForClass(blocks, 'group-hover/scm-pane:max-w-none').length).toBeGreaterThan(0)
  expect(
    blocks.some(
      (block) =>
        block.parents.length === 0 &&
        block.prelude.includes('has-\\[\\[aria-expanded\\=true\\]\\]') === false &&
        block.body.includes('max-width:0')
    )
  ).toBe(false)
  expect(fireEvent.keyDown(refresh, { key: 'Enter' })).toBe(true)
})
