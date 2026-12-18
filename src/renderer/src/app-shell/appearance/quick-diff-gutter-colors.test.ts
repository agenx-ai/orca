import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const mainCss = readFileSync(join(import.meta.dirname, '../../assets/main.css'), 'utf8')

type CssBlock = { prelude: string; body: string; parents: string[] }

function cssBlocks(css: string): CssBlock[] {
  const source = css.replace(/\/\*[\s\S]*?\*\//g, '')
  const blocks: CssBlock[] = []
  const open: { prelude: string; start: number }[] = []
  let preludeStart = 0
  for (let index = 0; index < source.length; index++) {
    const char = source[index]
    if (char === '{') {
      open.push({ prelude: source.slice(preludeStart, index).trim(), start: index + 1 })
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

function rule(selector: string): Record<string, string> {
  const blocks = cssBlocks(mainCss).filter(
    (block) => block.parents.length === 0 && block.prelude === selector
  )
  expect(blocks, selector).toHaveLength(1)
  const [block] = blocks
  if (!block) {
    throw new Error(`Missing CSS rule for ${selector}`)
  }
  return declarations(block.body)
}

const quickDiffVariables = [
  '--quick-diff-added',
  '--quick-diff-modified',
  '--quick-diff-deleted'
] as const

describe('quick diff gutter color CSS tokens', () => {
  it.each(['light', 'dark'] as const)(
    'defines three distinct opaque %s theme quick diff gutter color tokens',
    (theme) => {
      const tokens = themeTokens(theme)
      const colors = quickDiffVariables.map((name) => tokens[name])
      for (const [index, color] of colors.entries()) {
        expect(color, quickDiffVariables[index]).toMatch(/^#[0-9a-f]{6}$/i)
      }
      expect(new Set(colors).size).toBe(3)
    }
  )

  it('maps the add, modify, and delete gutter CSS rules to the theme quick diff variables', () => {
    const glyph = rule('.monaco-editor .orca-quick-diff-glyph')
    const glyphBefore = rule('.monaco-editor .orca-quick-diff-glyph::before')
    const add = rule('.monaco-editor .orca-quick-diff-add')
    const addBefore = rule('.monaco-editor .orca-quick-diff-add::before')
    const modify = rule('.monaco-editor .orca-quick-diff-modify')
    const modifyBefore = rule('.monaco-editor .orca-quick-diff-modify::before')
    const removeBefore = rule('.monaco-editor .orca-quick-diff-delete::before')
    const removeAfter = rule('.monaco-editor .orca-quick-diff-delete::after')

    expect(glyph.cursor).toBe('pointer')
    expect(glyph['z-index']).toBe('5')
    expect(glyphBefore.content).toBe("''")
    expect(glyphBefore.position).toBe('absolute')
    expect(glyphBefore.height).toBe('100%')
    expect(add['border-left']).toBe('3px solid var(--quick-diff-added)')
    expect(addBefore.background).toBe('var(--quick-diff-added)')
    expect(modify['border-left']).toBe('3px solid var(--quick-diff-modified)')
    expect(modifyBefore.background).toBe('var(--quick-diff-modified)')
    expect(removeBefore.background).toBe('var(--quick-diff-deleted)')

    // The deletion mark is the triangle drawn at the bottom edge of the gutter line.
    expect(removeAfter.content).toBe("''")
    expect(removeAfter.position).toBe('absolute')
    expect(removeAfter.width).toBe('4px')
    expect(removeAfter['border-top']).toBe('4px solid transparent')
    expect(removeAfter['border-bottom']).toBe('4px solid transparent')
    expect(removeAfter['border-left']).toBe('4px solid var(--quick-diff-deleted)')

    const light = themeTokens('light')
    const dark = themeTokens('dark')
    for (const name of quickDiffVariables) {
      expect(light[name], name).not.toBe(dark[name])
    }
  })

  it('keeps the peek frame CSS rules on the same per-change quick diff variables', () => {
    expect(
      rule(".monaco-editor .orca-quick-diff-peek[data-change-type='add']")['--quick-diff-frame']
    ).toBe('var(--quick-diff-added)')
    expect(
      rule(".monaco-editor .orca-quick-diff-peek[data-change-type='modify']")['--quick-diff-frame']
    ).toBe('var(--quick-diff-modified)')
    expect(
      rule(".monaco-editor .orca-quick-diff-peek[data-change-type='delete']")['--quick-diff-frame']
    ).toBe('var(--quick-diff-deleted)')
  })
})
