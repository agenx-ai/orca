// @vitest-environment happy-dom
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { editor } from 'monaco-editor'
import { installDiffHunkStaging, type DiffHunkBaselineSnapshot } from './diff-hunk-staging'
import { stageFileContent } from '../../../../../../main/git/source-control/mutations/stage-content'
import { unstageFile } from '../../../../../../main/git/source-control/mutations/staging'
import { getDiff } from '../../../../../../main/git/source-control/diffs/file-diff'
import { writeGitIndexContent, type GitIndexBaselineExpectation } from './git-index-content-write'
import { ORCA_EDITOR_GIT_INDEX_CHANGE_EVENT } from './git-index-change-event'
import { BYTE_ORDER_MARK } from '../../../../../../shared/text/byte-order-mark'

function git(dir: string, args: string[]): string {
  return execFileSync('git', args, { cwd: dir, stdio: 'pipe', encoding: 'utf-8' }).trim()
}

function textModel(text: string) {
  let value = text
  return {
    uri: { toString: () => 'inmemory://model/staged' },
    getValue: () => value,
    getValueLength: () => value.length,
    getEOL: () => '\n',
    isDisposed: () => false,
    setValue: (next: string) => {
      value = next
    },
    getVersionId: () => 1
  }
}

type FakeModel = ReturnType<typeof textModel>

type WriteOptions = { unstagePath?: boolean; baseline?: GitIndexBaselineExpectation }

function installStagedUnstage(args: {
  repo: string
  relativePath: string
  original: FakeModel
  modified: FakeModel
  changes: {
    originalStartLineNumber: number
    originalEndLineNumber: number
    modifiedStartLineNumber: number
    modifiedEndLineNumber: number
  }[]
  originalMissing: boolean
  selection?: { startLineNumber: number; endLineNumber: number }
  readBaseline?: () => DiffHunkBaselineSnapshot
  write: (
    path: string,
    content: string,
    operation: 'stage' | 'unstage',
    options?: WriteOptions
  ) => Promise<boolean>
}) {
  const actions = new Map<string, () => void>()
  const modifiedEditor: editor.IStandaloneCodeEditor = Object.assign(Object.create(null), {
    onDidChangeModelContent: () => ({ dispose: () => {} }),
    addAction: (descriptor: { id: string; run: () => void }) => {
      actions.set(descriptor.id, descriptor.run)
      return { dispose: () => {} }
    },
    getSelections: () => [args.selection ?? { startLineNumber: 1, endLineNumber: 3 }],
    pushUndoStop: () => {},
    executeEdits: () => {},
    setSelections: () => {},
    getModel: () => args.modified
  })
  const originalEditor: editor.ICodeEditor = Object.assign(Object.create(null), {
    onDidChangeModelContent: () => ({ dispose: () => {} })
  })
  const diffEditor: editor.IStandaloneDiffEditor = Object.assign(Object.create(null), {
    getModifiedEditor: () => modifiedEditor,
    getOriginalEditor: () => originalEditor,
    onDidChangeModel: () => ({ dispose: () => {} }),
    onDidUpdateDiff: () => ({ dispose: () => {} }),
    getModel: () => ({ original: args.original, modified: args.modified }),
    getLineChanges: () => args.changes
  })
  const writer = Object.assign(
    (path: string, content: string, operation: 'stage' | 'unstage', options?: WriteOptions) =>
      args.write(path, content, operation, options),
    { writing: () => false }
  )
  const installed = installDiffHunkStaging(diffEditor, {
    mode: 'staged',
    relativePath: args.relativePath,
    write: writer,
    canRevert: false,
    originalMissing: args.originalMissing,
    readBaseline: args.readBaseline,
    save: vi.fn()
  })
  const runUnstage = (): void => {
    actions.get('orca.diff.unstageSelectedRanges')?.()
  }
  return { installed, runUnstage }
}

function indexChangePaths(event: Event): string[] {
  if (!(event instanceof CustomEvent)) {
    return []
  }
  const detail: unknown = event.detail
  if (
    typeof detail !== 'object' ||
    detail === null ||
    !('relativePath' in detail) ||
    typeof detail.relativePath !== 'string'
  ) {
    return []
  }
  return [detail.relativePath]
}

function stubRealGitApi(): void {
  vi.stubGlobal('api', {
    git: {
      diff: (request: {
        worktreePath: string
        filePath: string
        staged: boolean
        compareAgainstHead?: boolean
        oldPath?: string
      }) =>
        getDiff(
          request.worktreePath,
          request.filePath,
          request.staged,
          request.compareAgainstHead === true,
          request.oldPath ? { oldPath: request.oldPath } : {}
        ),
      stageContent: (request: { worktreePath: string; filePath: string; content: string }) =>
        stageFileContent(request.worktreePath, request.filePath, request.content),
      unstage: (request: { worktreePath: string; filePath: string }) =>
        unstageFile(request.worktreePath, request.filePath)
    }
  })
}

function realIndexWriter(repo: string) {
  return async (
    path: string,
    content: string,
    operation: 'stage' | 'unstage',
    options?: WriteOptions
  ): Promise<boolean> =>
    writeGitIndexContent({
      git: { target: { kind: 'local' }, worktreePath: repo, worktreeId: undefined },
      statusTarget: null,
      relativePath: path,
      content,
      operation,
      unstagePath: options?.unstagePath,
      baseline: options?.baseline
    })
}

describe('unstaging a whole new or empty-HEAD file through the staged diff action', () => {
  let repo: string

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'orca-selected-ranges-unstage-'))
    git(repo, ['init'])
    git(repo, ['config', 'user.email', 'test@example.com'])
    git(repo, ['config', 'user.name', 'Test User'])
    git(repo, ['config', 'core.autocrlf', 'false'])
  })

  afterEach(() => {
    rmSync(repo, { recursive: true, force: true })
    vi.unstubAllGlobals()
  })

  it('removes the index entry when unstaging all selected lines of a new file', async () => {
    git(repo, ['commit', '--allow-empty', '-q', '-m', 'initial'])
    writeFileSync(join(repo, 'new file.txt'), 'one\ntwo\n')
    git(repo, ['add', '--', 'new file.txt'])
    expect(git(repo, ['ls-files', '--stage', '--', 'new file.txt'])).toMatch(/^100644 /)
    stubRealGitApi()

    const indexChanges: string[] = []
    const onIndexChange = (event: Event): void => {
      indexChanges.push(...indexChangePaths(event))
    }
    window.addEventListener(ORCA_EDITOR_GIT_INDEX_CHANGE_EVENT, onIndexChange)
    let baseline: unknown
    try {
      const head = textModel('')
      const index = textModel('one\ntwo\n')
      const { installed, runUnstage } = installStagedUnstage({
        repo,
        relativePath: 'new file.txt',
        original: head,
        modified: index,
        changes: [
          {
            originalStartLineNumber: 0,
            originalEndLineNumber: 0,
            modifiedStartLineNumber: 1,
            modifiedEndLineNumber: 2
          }
        ],
        originalMissing: true,
        write: async (path, content, operation, options) => {
          baseline = options?.baseline
          return realIndexWriter(repo)(path, content, operation, options)
        }
      })

      runUnstage()
      await vi.waitFor(() => {
        expect(git(repo, ['ls-files', '--stage', '--', 'new file.txt'])).toBe('')
      })
      expect(baseline).toEqual({
        mode: 'staged',
        expectedIndexContent: 'one\ntwo\n',
        expectedHeadContent: '',
        expectedOriginalMissing: true
      })
      expect(git(repo, ['ls-files', '--', 'new file.txt'])).toBe('')
      expect(readFileSync(join(repo, 'new file.txt'), 'utf-8')).toBe('one\ntwo\n')
      await vi.waitFor(() => expect(indexChanges).toEqual(['new file.txt']))
      installed.dispose()
    } finally {
      window.removeEventListener(ORCA_EDITOR_GIT_INDEX_CHANGE_EVENT, onIndexChange)
    }
  })

  it('writes an empty blob and keeps mode 100755 when HEAD tracks an empty file and all index lines are unstaged', async () => {
    writeFileSync(join(repo, 'run.sh'), '')
    git(repo, ['add', '--', 'run.sh'])
    git(repo, ['update-index', '--chmod=+x', 'run.sh'])
    git(repo, ['commit', '-q', '-m', 'initial'])
    expect(git(repo, ['ls-files', '--stage', '--', 'run.sh'])).toMatch(/^100755 /)
    await stageFileContent(repo, 'run.sh', 'staged\n')
    expect(git(repo, ['show', ':run.sh'])).toBe('staged')
    stubRealGitApi()

    const indexChanges: string[] = []
    const onIndexChange = (event: Event): void => {
      indexChanges.push(...indexChangePaths(event))
    }
    window.addEventListener(ORCA_EDITOR_GIT_INDEX_CHANGE_EVENT, onIndexChange)
    let baseline: unknown
    try {
      const head = textModel('')
      const index = textModel('staged\n')
      const { installed, runUnstage } = installStagedUnstage({
        repo,
        relativePath: 'run.sh',
        original: head,
        modified: index,
        changes: [
          {
            originalStartLineNumber: 0,
            originalEndLineNumber: 0,
            modifiedStartLineNumber: 1,
            modifiedEndLineNumber: 1
          }
        ],
        originalMissing: false,
        write: async (path, content, operation, options) => {
          baseline = options?.baseline
          return realIndexWriter(repo)(path, content, operation, options)
        }
      })

      runUnstage()
      await vi.waitFor(() => {
        expect(git(repo, ['show', ':run.sh'])).toBe('')
      })
      expect(baseline).toEqual({
        mode: 'staged',
        expectedIndexContent: 'staged\n',
        expectedHeadContent: '',
        expectedOriginalMissing: false
      })
      expect(git(repo, ['ls-files', '--stage', '--', 'run.sh'])).toMatch(/^100755 /)
      expect(git(repo, ['ls-files', '--', 'run.sh'])).toBe('run.sh')
      expect(indexChanges).toEqual(['run.sh'])
      installed.dispose()
    } finally {
      window.removeEventListener(ORCA_EDITOR_GIT_INDEX_CHANGE_EVENT, onIndexChange)
    }
  })

  it('unstages one hunk of a file with a BOM and keeps the BOM in the index', async () => {
    const head = `${BYTE_ORDER_MARK}1\n2\n3\n4\n5\n`
    const index = `${BYTE_ORDER_MARK}1\nX\n3\n4\nY\n`
    writeFileSync(join(repo, 'bom.txt'), head)
    git(repo, ['add', '--', 'bom.txt'])
    git(repo, ['commit', '-q', '-m', 'initial'])
    writeFileSync(join(repo, 'bom.txt'), index)
    git(repo, ['add', '--', 'bom.txt'])
    stubRealGitApi()

    const results: boolean[] = []
    // The diff viewer strips the BOM from its models and hands the loaded texts over raw.
    const { installed, runUnstage } = installStagedUnstage({
      repo,
      relativePath: 'bom.txt',
      original: textModel(head.slice(1)),
      modified: textModel(index.slice(1)),
      changes: [2, 5].map((line) => ({
        originalStartLineNumber: line,
        originalEndLineNumber: line,
        modifiedStartLineNumber: line,
        modifiedEndLineNumber: line
      })),
      originalMissing: false,
      selection: { startLineNumber: 2, endLineNumber: 2 },
      readBaseline: () => ({ indexContent: index, headContent: head }),
      write: async (path, content, operation, options) => {
        const written = await realIndexWriter(repo)(path, content, operation, options)
        results.push(written)
        return written
      }
    })

    runUnstage()
    await vi.waitFor(() => expect(results).toHaveLength(1))
    expect(results).toEqual([true])
    expect(execFileSync('git', ['show', ':bom.txt'], { cwd: repo, encoding: 'utf-8' })).toBe(
      `${BYTE_ORDER_MARK}1\n2\n3\n4\nY\n`
    )
    expect(readFileSync(join(repo, 'bom.txt'), 'utf-8')).toBe(index)
    installed.dispose()
  })
})
