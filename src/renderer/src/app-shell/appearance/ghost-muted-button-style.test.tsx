// @vitest-environment happy-dom

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { compile } from '@tailwindcss/node'
import { cleanup, render } from '@testing-library/react'
import { RefreshCw } from 'lucide-react'
import { afterEach, expect, it } from 'vitest'
import { contrastRatio, hexToRgb, over } from '../../../../shared/color/rgba-contrast'
import { SourceControlHeaderIconButton } from '@/components/right-sidebar/source-control/panel/header-icon-button'
import { TooltipProvider } from '@/components/ui/tooltip'

afterEach(cleanup)

const assetsDir = join(import.meta.dirname, '../../assets')
const mainCss = readFileSync(join(assetsDir, 'main.css'), 'utf8')

type CssBlock = { prelude: string; body: string; parents: string[] }

/** Every `prelude { body }` block in the stylesheet, comments removed, outermost first. */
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

function declarations(body: string): Record<string, string> {
  const result: Record<string, string> = {}
  for (const statement of body.split(';')) {
    const separator = statement.indexOf(':')
    if (separator === -1) {
      continue
    }
    const name = statement.slice(0, separator).trim()
    const value = statement.slice(separator + 1).trim()
    if (name && value) {
      result[name] = value
    }
  }
  return result
}

function themeTokens(theme: 'light' | 'dark'): Record<string, string> {
  const tokens: Record<string, string> = {}
  for (const block of cssBlocks(mainCss)) {
    if (block.parents.length > 0) {
      continue
    }
    const selectors = block.prelude.split(',').map((selector) => selector.trim())
    const matches =
      theme === 'light'
        ? selectors.some(
            (selector) =>
              selector === ':root' ||
              selector === ".native-chat-appearance[data-native-chat-scheme='light']"
          )
        : selectors.some(
            (selector) =>
              selector === '.dark' ||
              selector === ".native-chat-appearance[data-native-chat-scheme='dark']"
          )
    if (!matches) {
      continue
    }
    for (const [name, value] of Object.entries(declarations(block.body))) {
      if (name.startsWith('--')) {
        tokens[name] = value
      }
    }
  }
  return tokens
}

function escapeClass(className: string): string {
  return className.replace(/[^a-zA-Z0-9_-]/g, (char) => `\\${char}`)
}

function escapingRegex(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function blockMatchesClass(block: CssBlock, className: string): boolean {
  if (block.parents.some((parent) => parent.startsWith('@keyframes'))) {
    return false
  }
  const selector = `.${escapeClass(className)}`
  const pattern = new RegExp(`${escapingRegex(selector)}(?![a-zA-Z0-9_-]|\\\\)`)
  return pattern.test(block.prelude)
}

it('ghost-muted SCM header button has muted rest text, hover accent contrast, and a visible focus ring', async () => {
  const { container } = render(
    <TooltipProvider>
      <SourceControlHeaderIconButton icon={RefreshCw} label="Refresh" onClick={() => {}} />
    </TooltipProvider>
  )
  const button = container.querySelector('button')
  if (!(button instanceof HTMLButtonElement)) {
    throw new Error('Expected the SCM header button')
  }
  expect(button.getAttribute('data-variant')).toBe('ghost-muted')
  expect(button.getAttribute('data-size')).toBe('icon-xs')
  const classes = [...button.classList]
  expect(classes).toContain('text-muted-foreground')
  expect(classes).toContain('hover:bg-accent')
  expect(classes).toContain('hover:text-accent-foreground')
  expect(classes).toContain('focus-visible:border-ring')
  expect(classes).not.toContain('bg-accent')
  expect(classes.filter((name) => name.startsWith('bg-'))).toEqual([])

  // happy-dom does not apply Tailwind utility classes or :hover/:focus-visible states, so the
  // assertions below read Tailwind's real generated rules for the classes this button renders,
  // compiled from main.css with the workspace's Tailwind version.
  const compiled = await compile(mainCss, {
    base: assetsDir,
    onDependency: () => {}
  })
  const builtCss = compiled.build(classes)
  const blocks = cssBlocks(builtCss)
  const rulesFor = (className: string): CssBlock[] =>
    blocks.filter((block) => blockMatchesClass(block, className))

  // Rest: the muted body text, with no background fill from any rest-state utility on the button.
  const restColorRules = rulesFor('text-muted-foreground')
  expect(restColorRules.length).toBeGreaterThan(0)
  expect(
    restColorRules.some((block) => declarations(block.body).color === 'var(--muted-foreground)')
  ).toBe(true)
  for (const className of classes.filter((name) => !name.includes(':'))) {
    for (const block of rulesFor(className)) {
      const style = declarations(block.body)
      expect(style['background-color'], className).toBeUndefined()
      expect(style.background, className).toBeUndefined()
    }
  }

  const light = themeTokens('light')
  const dark = themeTokens('dark')
  for (const theme of [light, dark]) {
    const muted = hexToRgb(theme['--muted-foreground'])
    const foreground = hexToRgb(theme['--foreground'])
    const background = hexToRgb(theme['--background'])
    // The body is present but quieter than full foreground text on the resting surface.
    expect(contrastRatio(muted, background)).toBeLessThan(contrastRatio(foreground, background))
  }

  // Rest computed style from the generated rule plus main.css's light theme token.
  const style = document.createElement('style')
  const restRule = restColorRules[0]
  if (!restRule) {
    throw new Error('Expected a text-muted-foreground rule')
  }
  style.textContent = `:root { --muted-foreground: ${light['--muted-foreground']}; } .text-muted-foreground { ${restRule.body} }`
  document.head.append(style)
  try {
    expect(getComputedStyle(button).color).toBe(light['--muted-foreground'])
  } finally {
    style.remove()
  }

  // Hover: accent fill and accent-foreground text, gated behind a hover-capable pointer.
  const hoverBackground = rulesFor('hover:bg-accent')
  const hoverText = rulesFor('hover:text-accent-foreground')
  expect(
    hoverBackground.some(
      (block) =>
        block.prelude.includes(':hover') &&
        block.parents.some((parent) => parent.includes('@media (hover: hover)')) &&
        declarations(block.body)['background-color'] === 'var(--accent)'
    )
  ).toBe(true)
  expect(
    hoverText.some(
      (block) =>
        block.prelude.includes(':hover') &&
        block.parents.some((parent) => parent.includes('@media (hover: hover)')) &&
        declarations(block.body).color === 'var(--accent-foreground)'
    )
  ).toBe(true)
  const darkHover = rulesFor('dark:hover:bg-accent/50')
  expect(
    darkHover.some(
      (block) =>
        block.prelude.includes('.dark') &&
        block.prelude.includes(':hover') &&
        block.parents.some((parent) => parent.includes('@media (hover: hover)')) &&
        declarations(block.body)['background-color'] === 'var(--accent)'
    )
  ).toBe(true)
  expect(
    darkHover.some(
      (block) =>
        block.parents.some((parent) => parent.includes('@supports')) &&
        declarations(block.body)['background-color']?.includes('var(--accent) 50%') === true
    )
  ).toBe(true)

  expect(
    contrastRatio(hexToRgb(light['--accent']), hexToRgb(light['--accent-foreground']))
  ).toBeGreaterThanOrEqual(4.5)
  const darkAccent = hexToRgb(dark['--accent'])
  const darkHoverFill = over(
    [darkAccent[0], darkAccent[1], darkAccent[2], 0.5],
    hexToRgb(dark['--background'])
  )
  expect(
    contrastRatio(darkHoverFill, hexToRgb(dark['--accent-foreground']))
  ).toBeGreaterThanOrEqual(4.5)

  // Focus: the focus-visible ring stays visible with the theme ring color and a 3px ring shadow.
  const focusBorder = rulesFor('focus-visible:border-ring')
  const focusRingWidth = rulesFor('focus-visible:ring-[3px]')
  const focusRingColor = rulesFor('focus-visible:ring-ring/50')
  expect(
    focusBorder.some(
      (block) =>
        block.prelude.includes(':focus-visible') &&
        declarations(block.body)['border-color'] === 'var(--ring)'
    )
  ).toBe(true)
  expect(
    focusRingWidth.some(
      (block) =>
        block.prelude.includes(':focus-visible') &&
        block.body.includes('calc(3px + var(--tw-ring-offset-width))') &&
        block.body.includes('box-shadow:')
    )
  ).toBe(true)
  expect(
    focusRingColor.some(
      (block) =>
        block.prelude.includes(':focus-visible') &&
        block.body.includes('--tw-ring-color: var(--ring)') &&
        block.body.includes('color-mix(in oklab, var(--ring) 50%, transparent)')
    )
  ).toBe(true)
  for (const theme of [light, dark]) {
    expect(theme['--ring']).toBeTruthy()
    expect(theme['--ring']).not.toBe('transparent')
  }
})
