// @vitest-environment happy-dom
import { describe, expect, it, vi } from 'vitest'
import type { editor } from 'monaco-editor'
import type { GitBlameResult } from '../../../../../shared/git/blame/git-blame-types'
import {
  blameForMappedHeadLine,
  mapBufferLinesToHead,
  UNCOMMITTED_LINE
} from './blame-line-mapping'
import {
  createFileBlameDecorations,
  fileBlameHoverData,
  type FileBlameEditor,
  type FileBlameModel
} from './git-file-blame-decorations'
import { classifyBlameWorkingLine } from './git-inline-blame-format'
import type { GitBlameTarget } from './git-blame-target'

const COMMIT_BLAME: Extract<GitBlameResult, { kind: 'ready' }> = {
  kind: 'ready',
  headOid: 'a'.repeat(40),
  headText: 'committed\nbase\nother',
  commits: [
    {
      oid: 'a'.repeat(40),
      author: 'Ada',
      authorEmail: 'ada@example.com',
      authorTime: Date.UTC(2026, 10, 1),
      summary: 'Initial'
    }
  ],
  ranges: [1, 3, 0]
}

const TARGET: GitBlameTarget = {
  git: { target: { kind: 'local' }, worktreeId: 'wt-1', worktreePath: '/repo' },
  relativePath: 'file.ts'
}

function createFakeEditor(): {
  ed: FileBlameEditor
  inlineClassesByLine: Map<number, string>
} {
  const container = document.createElement('div')
  const inlineClassesByLine = new Map<number, string>()
  let serial = 0
  const ed: FileBlameEditor = {
    getContainerDomNode: () => container,
    deltaDecorations: (_oldIds, newDecorations: editor.IModelDeltaDecoration[]) =>
      newDecorations.map((decoration) => {
        serial += 1
        const className = decoration.options.before?.inlineClassName
        if (className) {
          inlineClassesByLine.set(decoration.range.startLineNumber, className)
        }
        return `dec-${serial}`
      })
  }
  return { ed, inlineClassesByLine }
}

function createFakeModel(lines: readonly string[]): FileBlameModel {
  return {
    id: 'model-1',
    getAlternativeVersionId: () => 1,
    getLineCount: () => lines.length,
    getDecorationRange: () => null
  }
}

describe('classifyBlameWorkingLine', () => {
  it('classifies staged, unstaged, and conflicted lines and skips index lookup when unnecessary', () => {
    const indexLineAt = vi.fn((line: number) => (line === 2 ? 1 : UNCOMMITTED_LINE))
    expect(classifyBlameWorkingLine({ kind: 'uncommitted' }, 2, false, indexLineAt)).toBe('staged')
    expect(classifyBlameWorkingLine({ kind: 'uncommitted' }, 3, false, indexLineAt)).toBe(
      'uncommitted'
    )
    expect(indexLineAt).toHaveBeenCalledTimes(2)

    expect(classifyBlameWorkingLine({ kind: 'uncommitted' }, 2, true, indexLineAt)).toBe('conflict')
    expect(
      classifyBlameWorkingLine(
        { kind: 'commit', commit: COMMIT_BLAME.commits[0] },
        1,
        false,
        indexLineAt
      )
    ).toBe('uncommitted')
    expect(indexLineAt).toHaveBeenCalledTimes(2)
  })
})

describe('fileBlameHoverData workingLine classification', () => {
  it('marks staged-only lines as staged and re-edited lines as uncommitted in whole-file blame hover', () => {
    const headLines = ['committed', 'base', 'other']
    const indexLines = ['committed', 'staged edit', 'staged then edited']
    const bufferLines = ['committed', 'staged edit', 'working edit']
    const headMap = mapBufferLinesToHead(headLines, bufferLines)
    const indexMap = mapBufferLinesToHead(indexLines, bufferLines)
    expect(headMap).not.toBeNull()
    expect(indexMap).not.toBeNull()

    const { ed, inlineClassesByLine } = createFakeEditor()
    const decorations = createFileBlameDecorations(ed)
    const model = createFakeModel(bufferLines)
    decorations.set({
      model,
      blame: COMMIT_BLAME,
      currentUser: { name: 'Ada', email: 'ada@example.com' },
      worktree: { worktreeMtime: Date.UTC(2026, 11, 1) },
      lineBlameAt: (lineNumber) => blameForMappedHeadLine(COMMIT_BLAME, headMap?.[lineNumber - 1]),
      indexLineAt: (lineNumber) => indexMap?.[lineNumber - 1],
      hover: { fileId: 'file-1', viewStateId: 'view-1', target: TARGET }
    })

    const elementForLine = (lineNumber: number): HTMLSpanElement => {
      const span = document.createElement('span')
      span.className = inlineClassesByLine.get(lineNumber) ?? ''
      return span
    }

    expect(fileBlameHoverData(elementForLine(2), 2)?.workingLine).toBe('staged')
    expect(fileBlameHoverData(elementForLine(3), 3)?.workingLine).toBe('uncommitted')

    decorations.set({
      model,
      blame: COMMIT_BLAME,
      currentUser: { name: 'Ada', email: 'ada@example.com' },
      worktree: { workingTreeState: 'conflict', worktreeMtime: Date.UTC(2026, 11, 1) },
      lineBlameAt: (lineNumber) => blameForMappedHeadLine(COMMIT_BLAME, headMap?.[lineNumber - 1]),
      indexLineAt: (lineNumber) => indexMap?.[lineNumber - 1],
      hover: { fileId: 'file-1', viewStateId: 'view-1', target: TARGET }
    })
    expect(fileBlameHoverData(elementForLine(2), 2)?.workingLine).toBe('conflict')

    decorations.dispose()
  })
})
