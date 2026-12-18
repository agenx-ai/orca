// @vitest-environment happy-dom
import type * as Monaco from 'monaco-editor'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { createInlineBlameDecorations, inlineBlameHoverData } from './git-inline-blame-decorations'
import type { LineBlame } from './git-blame-line-store'

type FakeDecoration = { options?: { afterContentClassName?: string } }

function fakeModel(): Monaco.editor.ITextModel {
  return Object.assign(Object.create(null), {
    id: 'model-edit-002',
    getLineMaxColumn: () => 40
  })
}

function createFakeEditor() {
  const set = vi.fn((entries: FakeDecoration[]) => {
    collection.length = entries.length
  })
  const clear = vi.fn(() => {
    collection.length = 0
  })
  const collection = {
    length: 0,
    set,
    clear
  }
  const editor: Monaco.editor.IStandaloneCodeEditor = Object.assign(Object.create(null), {
    createDecorationsCollection: () => collection,
    getContainerDomNode: () => document.body,
    getLineMaxColumn: () => 40
  })
  return { editor, collection, set, clear }
}

const line: LineBlame = {
  kind: 'commit',
  commit: {
    oid: 'a'.repeat(40),
    author: 'Ada Lovelace',
    authorEmail: 'ada@example.com',
    authorTime: Date.UTC(2026, 11, 1) - 2 * 3_600_000,
    summary: 'fix: stable annotation'
  },
  origin: { originalLine: 3, originalPath: 'src/a.ts' }
}

function makeArgs() {
  return {
    model: fakeModel(),
    cursorLines: new Set([3]),
    hiddenLines: new Set<number>(),
    hover: {
      fileId: 'file-1',
      viewStateId: 'view-1',
      target: {
        git: { target: { kind: 'local' as const }, worktreeId: 'wt-1', worktreePath: '/repo' },
        relativePath: 'src/a.ts'
      }
    },
    currentUser: null,
    worktreeMtime: undefined,
    conflicted: false,
    lineBlameAt: (lineNumber: number) => (lineNumber === 3 ? line : null),
    indexLineAt: () => undefined
  }
}

describe('createInlineBlameDecorations', () => {
  beforeEach(async () => {
    await setRendererUiLanguage('en')
  })

  afterEach(async () => {
    await setRendererUiLanguage('en')
    document.body.innerHTML = ''
    document.head.querySelectorAll('style').forEach((style) => style.remove())
  })

  it('keeps the style, class and decoration when the same line and text are set again', () => {
    const { editor, set } = createFakeEditor()
    const decorations = createInlineBlameDecorations(editor)

    decorations.set(makeArgs())
    expect(set).toHaveBeenCalledTimes(1)
    const style = document.head.querySelector('style')
    expect(style).not.toBeNull()
    const rulesText = style?.textContent ?? ''
    expect(rulesText).toContain('Ada Lovelace, ')
    expect(rulesText).toContain('fix: stable annotation')
    const firstClass = set.mock.calls[0]?.[0]?.[0]?.options?.afterContentClassName ?? ''
    expect(firstClass).toContain('orca-git-blame-inline ')
    const element = document.createElement('span')
    element.className = firstClass
    expect(inlineBlameHoverData(element, 3)).toMatchObject({
      fileId: 'file-1',
      viewStateId: 'view-1'
    })
    expect(inlineBlameHoverData(element, 4)).toBeUndefined()

    decorations.set(makeArgs())

    expect(set).toHaveBeenCalledTimes(1)
    expect(document.head.querySelector('style')).toBe(style)
    expect(style?.textContent).toBe(rulesText)
    expect(document.head.querySelectorAll('style')).toHaveLength(1)
    decorations.dispose()
  })
})
