// @vitest-environment happy-dom

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { EditorPanelHeaderPath } from '@/components/editor/panel/header/EditorPanelHeaderPath'

afterEach(cleanup)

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

const headerBlocks = cssBlocks(mainCss).filter(
  (block) =>
    block.parents.length === 0 &&
    (block.prelude.includes('.editor-header') || block.prelude.includes('.path-display-'))
)
const headerRule = (selector: string): Record<string, string> => {
  const block = headerBlocks.find((candidate) =>
    candidate.prelude.split(',').some((part) => part.trim() === selector)
  )
  if (!block) {
    throw new Error(`Missing header CSS rule for ${selector}`)
  }
  return declarations(block.body)
}

const FILE: OpenFile = {
  id: 'editor-title-copy-target',
  filePath: '/repo/packages/very-long-directory-nested/src/editor/editor-title-copy-target.tsx',
  relativePath: 'packages/very-long-directory-nested/src/editor/editor-title-copy-target.tsx',
  worktreeId: 'wt-1',
  language: 'typescript',
  mode: 'diff',
  diffSource: 'combined-all',
  isDirty: false
}

function PathHeader({ copiedPathVisible }: { copiedPathVisible: boolean }) {
  return (
    <div className="editor-header" style={{ width: '180px' }}>
      <EditorPanelHeaderPath
        activeFile={FILE}
        copiedPathVisible={copiedPathVisible}
        canShowMarkdownPreview={false}
        onCopyPath={() => {}}
        onOpenMarkdownPreview={() => {}}
      />
    </div>
  )
}

// Why: CSS rule contract only; happy-dom has no layout engine, so actual header width, path
// truncation and toast show/hide geometry are covered by the Electron E2E.
it('defines CSS rules that hide the hidden copy toast from flex layout and keep the path flexing in a narrow header', () => {
  // Hidden copy hint: display:none removes the toast from the flex row.
  const hidden = render(<PathHeader copiedPathVisible={false} />)
  const hiddenToast = hidden.container.querySelector<HTMLElement>('.editor-header-copy-toast')
  if (!hiddenToast) {
    throw new Error('Expected the copy toast element')
  }
  expect(hiddenToast.matches('.editor-header-copy-toast:not(.is-visible)')).toBe(true)
  expect(headerRule('.editor-header-copy-toast:not(.is-visible)').display).toBe('none')

  const pathRule = headerRule('.editor-header-path')
  expect(pathRule.display).toBe('flex')
  expect(pathRule.flex).toBe('1 1 auto')
  expect(pathRule['min-width']).toBe('0')
  expect(pathRule.width).toBe('100%')
  expect(pathRule.overflow).toBe('hidden')
  const rowRule = headerRule('.editor-header-path-row')
  expect(rowRule.display).toBe('flex')
  expect(rowRule['min-width']).toBe('0')
  expect(rowRule.overflow).toBe('hidden')
  const prefixRule = headerRule('.editor-header-path-prefix')
  expect(prefixRule.flex).toBe('0 1 auto')
  expect(prefixRule['min-width']).toBe('0')
  expect(prefixRule['text-overflow']).toBe('ellipsis')
  expect(prefixRule['white-space']).toBe('nowrap')
  const fileRule = headerRule('.editor-header-path-file')
  expect(fileRule.flex).toBe('0 0 auto')
  expect(fileRule['max-width']).toBe('100%')
  expect(fileRule['text-overflow']).toBe('ellipsis')
  expect(fileRule['white-space']).toBe('nowrap')

  const hiddenPath = hidden.container.querySelector<HTMLElement>('.editor-header-path')
  if (!hiddenPath) {
    throw new Error('Expected the path control')
  }
  expect(hiddenPath.textContent).toContain('packages/very-long-directory-nested/src/editor/')
  expect(hiddenPath.textContent).toContain('editor-title-copy-target.tsx')
  expect(hidden.container.querySelector('.editor-header-path-file')?.textContent).toBe(
    'editor-title-copy-target.tsx'
  )
  const pathRulesBeforeCopy = { ...pathRule }
  hidden.unmount()

  // Copied state: the visible toast stays in the row without shrinking, while the path and its
  // filename keep their width rules and truncate the prefix first in a crowded header.
  const visible = render(<PathHeader copiedPathVisible={true} />)
  const visibleToast = visible.container.querySelector<HTMLElement>('.editor-header-copy-toast')
  if (!visibleToast) {
    throw new Error('Expected the visible copy toast element')
  }
  expect(visibleToast.matches('.editor-header-copy-toast.is-visible')).toBe(true)
  expect(headerRule('.editor-header-copy-toast')['flex-shrink']).toBe('0')
  expect(headerRule('.editor-header-path')).toEqual(pathRulesBeforeCopy)
  const visiblePath = visible.container.querySelector<HTMLElement>('.editor-header-path')
  expect(visiblePath?.textContent).toContain('editor-title-copy-target.tsx')
  expect(visible.container.querySelector('.editor-header-path-file')?.textContent).toBe(
    'editor-title-copy-target.tsx'
  )

  // No narrow-container or other header rule hides the path itself or its file name.
  for (const block of headerBlocks) {
    if (!/editor-header-path/.test(block.prelude) || block.prelude.includes('copy-toast')) {
      continue
    }
    const style = declarations(block.body)
    expect(style.display, block.prelude).not.toBe('none')
    expect(style.visibility, block.prelude).not.toBe('hidden')
    expect(style.opacity, block.prelude).not.toBe('0')
  }
})
