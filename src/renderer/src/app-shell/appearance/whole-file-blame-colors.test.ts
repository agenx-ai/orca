import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { hexToRgb, over } from '../../../../shared/color/rgba-contrast'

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

function rgbaToken(hex: string): readonly [number, number, number, number] {
  if (!/^#[0-9a-f]{6}([0-9a-f]{2})?$/i.test(hex)) {
    throw new Error(`Expected a hex color, got ${hex}`)
  }
  const rgb = hexToRgb(hex.slice(0, 7))
  const alpha = hex.length === 9 ? Number.parseInt(hex.slice(7), 16) / 255 : 1
  return [rgb[0], rgb[1], rgb[2], alpha]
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

describe('whole-file blame color CSS tokens', () => {
  it.each(['light', 'dark'] as const)(
    'defines whole-file blame foreground and background tokens distinct from editor text and canvas in the %s theme',
    (theme) => {
      const tokens = themeTokens(theme)
      const blameForeground = tokens['--git-blame-file-foreground']
      const blameBackground = tokens['--git-blame-file-background']
      expect(blameForeground).toBeTruthy()
      expect(blameBackground).toBeTruthy()

      // The blame foreground is distinct from normal editor text and muted helper text.
      expect(blameForeground).not.toBe(tokens['--foreground'])
      expect(blameForeground).not.toBe(tokens['--muted-foreground'])

      // The blame background is a translucent tint, distinct from the editor canvas it overlays.
      expect(blameBackground).not.toBe(tokens['--background'])
      expect(blameBackground).not.toBe(tokens['--editor-surface'])
      const [r, g, b, alpha] = rgbaToken(blameBackground)
      expect(alpha).toBeGreaterThan(0)
      expect(alpha).toBeLessThan(1)
      for (const canvasToken of ['--background', '--editor-surface']) {
        const canvas = hexToRgb(tokens[canvasToken])
        const tinted = over([r, g, b, alpha], canvas)
        expect(
          tinted[0] === canvas[0] && tinted[1] === canvas[1] && tinted[2] === canvas[2],
          canvasToken
        ).toBe(false)
      }
    }
  )

  it('defines different light and dark blame foreground and background tokens', () => {
    const light = themeTokens('light')
    const dark = themeTokens('dark')
    expect(light['--git-blame-file-foreground']).not.toBe(dark['--git-blame-file-foreground'])
    expect(light['--git-blame-file-background']).not.toBe(dark['--git-blame-file-background'])
  })

  it('maps the whole-file blame column CSS rule to those variables', () => {
    const style = rule('.monaco-editor .orca-git-blame-file')
    expect(style['--orca-git-blame-avatar']).toBe('none')
    expect(style['--orca-git-blame-heat']).toBe('transparent')
    expect(style.color).toBe('var(--git-blame-file-foreground)')
    expect(style['background-image']).toContain(
      'linear-gradient(var(--git-blame-file-background), var(--git-blame-file-background))'
    )
    expect(style['background-image']).toContain('var(--orca-git-blame-avatar)')
    expect(style['background-image']).toContain(
      'linear-gradient(var(--orca-git-blame-heat), var(--orca-git-blame-heat))'
    )
    expect(style['background-size']).toContain('calc(100% - 1ch) 100%')
    expect(style['background-repeat']).toBe('no-repeat')
    expect(style['background-image']).not.toContain('var(--foreground)')
    expect(style['background-image']).not.toContain('var(--background)')
    expect(style.color).not.toContain('var(--foreground)')
  })
})
