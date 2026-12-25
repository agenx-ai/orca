// @vitest-environment happy-dom
import React, { useMemo } from 'react'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import {
  ConfirmationDialogContext,
  type ConfirmationDialogContextValue,
  type ConfirmationDialogOptions
} from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { useAppStore } from '@/store/index'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import { group } from '@/components/sidebar/worktree-list/parity/sidebar-list-golden-factories.test-fixture'
import { createFileSearchResultOwner } from '@/lib/files/search/file-search-result-owner'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import type {
  SearchFileResult,
  SearchMatch,
  SearchResult
} from '../../../../../../shared/file-search/code-search-types'
import {
  compareDiskWritePrecondition,
  type FileWriteDiskPrecondition
} from '../../../../../../shared/file-write/file-write-disk-precondition'
import type { FileSearchBatchInputs } from '@/store/slices/editor/types/file-search-worktree-state'
import { CombinedSearchRowView } from '../combined-search/CombinedSearchRowView'
import type { CombinedSearchRow } from '../combined-search/combined-search-rows'
import type { NameMatchRowActions } from '../combined-search/use-name-match-row-actions'
import { buildSearchRows } from './search-rows'
import { useFileSearchReplace, type FileSearchReplaceModel } from './use-file-search-replace'
import { SearchReplacePreviewDialog } from './SearchReplacePreviewDialog'
import type { TextReplaceOptions } from './search-replace-text'

const diffViewerProps = vi.hoisted((): { current: Record<string, unknown> | null } => ({
  current: null
}))

vi.mock('@/components/editor/diff/monaco-view/DiffViewer', () => ({
  default: (props: Record<string, unknown>) => {
    diffViewerProps.current = props
    return <div data-testid="diff-viewer" />
  }
}))

const WORKTREE_ID = 'folder:folder-1'
const initialStoreState = useAppStore.getInitialState()
const noop = (): void => {}
const tempRoots: string[] = []

const ROW_ACTIONS: NameMatchRowActions = {
  open: noop,
  copyPaths: noop,
  startNew: noop,
  startRename: noop,
  duplicate: noop,
  requestDelete: noop,
  dragStart: noop,
  canOpenInOrcaBrowser: () => false,
  deleteShortcutLabel: '',
  connectionId: null,
  runtimeDownloadContext: null
}

function makeInputs(overrides: Partial<FileSearchBatchInputs> = {}): FileSearchBatchInputs {
  return {
    query: 'foo',
    caseSensitive: false,
    wholeWord: false,
    useRegex: false,
    includePattern: '',
    excludePattern: '',
    ...overrides
  }
}

function hit(line: number, column: number, matchLength: number, lineContent: string): SearchMatch {
  return { line, column, matchLength, lineContent }
}

function searchFile(
  repoPath: string,
  relativePath: string,
  matches: SearchMatch[]
): SearchFileResult {
  return {
    filePath: join(repoPath, relativePath),
    relativePath,
    matches
  }
}

function makeResult(files: SearchFileResult[], truncated = false): SearchResult {
  return {
    totalMatches: files.reduce((count, file) => count + file.matches.length, 0),
    truncated,
    files
  }
}

function tempRepo(files: Record<string, string>): string {
  const repoPath = mkdtempSync(join(resolve(process.env.TMPDIR ?? '.tmp'), 'search-replace-ui-'))
  tempRoots.push(repoPath)
  for (const [name, content] of Object.entries(files)) {
    const filePath = join(repoPath, name)
    mkdirSync(join(filePath, '..'), { recursive: true })
    writeFileSync(filePath, content)
  }
  return repoPath
}

function seedLocalFolder(repoPath: string): void {
  useAppStore.setState(initialStoreState, true)
  useAppStore.setState({
    settings: getDefaultSettings('/fixture-home'),
    folderWorkspaces: [makeFolderWorkspace({ folderPath: repoPath, executionHostId: 'local' })],
    projectGroups: [group('group-1', 'group', { executionHostId: 'local' })],
    activeWorktreeId: WORKTREE_ID,
    activeWorkspaceExecutionHostId: 'local'
  })
}

function rebindFolderHost(repoPath: string, hostId: 'runtime:env-2'): void {
  useAppStore.setState({
    folderWorkspaces: [makeFolderWorkspace({ folderPath: repoPath, executionHostId: hostId })],
    projectGroups: [group('group-1', 'group', { executionHostId: hostId })],
    activeWorkspaceExecutionHostId: hostId
  })
}

function stubLocalFs(options: { failWritePaths?: Set<string> } = {}) {
  const writeAttempts: { filePath: string; content: string }[] = []
  const readFile = vi.fn(async ({ filePath }: { filePath: string }) => ({
    content: readFileSync(filePath, 'utf-8'),
    isBinary: false
  }))
  const writeFile = vi.fn(
    async ({
      filePath,
      content,
      diskPrecondition
    }: {
      filePath: string
      content: string
      diskPrecondition?: FileWriteDiskPrecondition
    }) => {
      writeAttempts.push({ filePath, content })
      if (options.failWritePaths?.has(filePath)) {
        throw new Error(`EACCES: permission denied, open '${filePath}'`)
      }
      if (diskPrecondition) {
        const current = existsSync(filePath) ? readFileSync(filePath, 'utf-8') : null
        const conflict = compareDiskWritePrecondition(diskPrecondition, current, content)
        if (conflict === 'identical') {
          return { ok: true, unchanged: true }
        }
        if (conflict) {
          return { ok: false, diskConflict: conflict }
        }
      }
      writeFileSync(filePath, content)
      return { ok: true }
    }
  )
  vi.stubGlobal('api', {
    fs: { readFile, writeFile },
    ui: { writeClipboardText: vi.fn() }
  })
  return { readFile, writeFile, writeAttempts }
}

function createConfirmationController(): {
  confirm: ConfirmationDialogContextValue
  calls: ConfirmationDialogOptions[]
  resolveNext: (value: boolean) => void
} {
  const calls: ConfirmationDialogOptions[] = []
  const pending: ((value: boolean) => void)[] = []
  const confirm: ConfirmationDialogContextValue = (options) => {
    calls.push(options)
    return new Promise<boolean>((resolve) => {
      pending.push(resolve)
    })
  }
  return {
    confirm,
    calls,
    resolveNext: (value) => {
      const resolve = pending.shift()
      if (!resolve) {
        throw new Error('no pending confirmation')
      }
      resolve(value)
    }
  }
}

function buildRows(result: SearchResult): CombinedSearchRow[] {
  return [
    { type: 'section', section: 'text', count: String(result.totalMatches) },
    ...buildSearchRows(result, new Set())
  ]
}

function ReplaceHarness({
  confirm,
  ...props
}: {
  repoPath: string
  inputs: FileSearchBatchInputs
  resultInputs: FileSearchBatchInputs
  results: SearchResult
  replace: TextReplaceOptions
  rerunSearch: () => void
  confirm: ConfirmationDialogContextValue
  onModel?: (model: FileSearchReplaceModel) => void
}): React.JSX.Element {
  return (
    <ConfirmationDialogContext.Provider value={confirm}>
      <ReplaceHarnessInner {...props} />
    </ConfirmationDialogContext.Provider>
  )
}

function ReplaceHarnessInner({
  repoPath,
  inputs,
  resultInputs,
  results,
  replace,
  rerunSearch,
  onModel
}: {
  repoPath: string
  inputs: FileSearchBatchInputs
  resultInputs: FileSearchBatchInputs
  results: SearchResult
  replace: TextReplaceOptions
  rerunSearch: () => void
  onModel?: (model: FileSearchReplaceModel) => void
}): React.JSX.Element {
  const owner = useMemo(
    () =>
      createFileSearchResultOwner(WORKTREE_ID, null, {
        rootPath: repoPath,
        executionHostId: 'local'
      }),
    [repoPath]
  )
  const rows = useMemo(() => buildRows(results), [results])
  const model = useFileSearchReplace({
    replaceOpen: true,
    loading: false,
    inputs,
    results,
    owner,
    resultInputs,
    replace,
    rerunSearch
  })
  onModel?.(model)
  const activate = (index: number, permanent: boolean): void => {
    const row = rows[index]
    if (row?.type === 'match' && !permanent && model.previewOnOpen) {
      model.openPreview(row.fileResult, row.match)
    }
  }
  return (
    <TooltipProvider delayDuration={0}>
      <output data-testid="replace-enabled">{String(model.enabled)}</output>
      <div>
        {rows.map((row, index) => (
          <CombinedSearchRowView
            key={`${row.type}-${JSON.stringify(row)}`}
            row={row}
            replace={model}
            index={index}
            active={false}
            onActivate={activate}
            query="foo"
            rowActions={ROW_ACTIONS}
            toNode={() => null}
            workspaceId={null}
            onMenuClosed={noop}
          />
        ))}
      </div>
      <SearchReplacePreviewDialog {...model.preview} />
    </TooltipProvider>
  )
}

function optionByTitle(title: string): HTMLElement {
  const option = document.querySelector<HTMLElement>(`[role="option"][title="${title}"]`)
  if (!option) {
    throw new Error(`missing search row ${title}`)
  }
  return option
}

async function openMenuAndClick(target: HTMLElement, label: RegExp): Promise<void> {
  fireEvent.contextMenu(target, { clientX: 16, clientY: 12 })
  const item = await screen.findByRole('menuitem', { name: label })
  fireEvent.click(item)
  await waitFor(() => {
    expect(screen.queryByRole('menu')).toBeNull()
  })
}

async function openContextMenu(target: HTMLElement): Promise<void> {
  fireEvent.contextMenu(target, { clientX: 16, clientY: 12 })
  await screen.findByRole('menu')
}

async function clickReplaceAll(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: 'Replace All' }))
}

function diffContent(): { original: string; modified: string } {
  const props = diffViewerProps.current
  if (
    !props ||
    typeof props.originalContent !== 'string' ||
    typeof props.modifiedContent !== 'string'
  ) {
    throw new Error('missing DiffViewer content')
  }
  return { original: props.originalContent, modified: props.modifiedContent }
}

function dialogFooterButton(label: string): HTMLButtonElement {
  const dialog = screen.getByRole('dialog')
  const button = Array.from(dialog.querySelectorAll<HTMLButtonElement>('button')).find(
    (candidate) => candidate.textContent?.trim() === label
  )
  if (!button) {
    throw new Error(`missing dialog button ${label}`)
  }
  return button
}

beforeEach(() => {
  useAppStore.setState(initialStoreState, true)
  diffViewerProps.current = null
})

afterEach(() => {
  cleanup()
  useAppStore.setState(initialStoreState, true)
  diffViewerProps.current = null
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  for (const tempRoot of tempRoots.splice(0)) {
    rmSync(tempRoot, { recursive: true, force: true })
  }
})

describe('search replace UI scopes', () => {
  it('replaces a single match and a whole file from their row context menus', async () => {
    const repoPath = tempRepo({
      'match.ts': 'foo\nfoo\n',
      'file.ts': 'foo\nfoo\n',
      'other.ts': 'foo\n'
    })
    seedLocalFolder(repoPath)
    const fs = stubLocalFs()
    const rerunSearch = vi.fn()
    const confirm = createConfirmationController()
    const results = makeResult([
      searchFile(repoPath, 'match.ts', [hit(1, 1, 3, 'foo'), hit(2, 1, 3, 'foo')]),
      searchFile(repoPath, 'file.ts', [hit(1, 1, 3, 'foo'), hit(2, 1, 3, 'foo')])
    ])
    const inputs = makeInputs()

    render(
      <ReplaceHarness
        repoPath={repoPath}
        inputs={inputs}
        resultInputs={inputs}
        results={results}
        replace={{ text: 'bar', preserveCase: false }}
        rerunSearch={rerunSearch}
        confirm={confirm.confirm}
      />
    )

    await openMenuAndClick(optionByTitle('match.ts:1'), /^Replace$/)
    await waitFor(() => {
      expect(readFileSync(join(repoPath, 'match.ts'), 'utf-8')).toBe('bar\nfoo\n')
      expect(rerunSearch).toHaveBeenCalledTimes(1)
    })
    expect(readFileSync(join(repoPath, 'file.ts'), 'utf-8')).toBe('foo\nfoo\n')
    expect(readFileSync(join(repoPath, 'other.ts'), 'utf-8')).toBe('foo\n')

    rerunSearch.mockClear()
    await openMenuAndClick(optionByTitle('file.ts'), /Replace All in File/)
    await waitFor(() => {
      expect(readFileSync(join(repoPath, 'file.ts'), 'utf-8')).toBe('bar\nbar\n')
      expect(rerunSearch).toHaveBeenCalledTimes(1)
    })
    expect(readFileSync(join(repoPath, 'match.ts'), 'utf-8')).toBe('bar\nfoo\n')
    expect(readFileSync(join(repoPath, 'other.ts'), 'utf-8')).toBe('foo\n')
    expect(fs.writeAttempts.map((attempt) => attempt.filePath)).toEqual([
      join(repoPath, 'match.ts'),
      join(repoPath, 'file.ts')
    ])
  })

  it('replaces all listed results after confirmation while handling cancel, truncation, and a failed file', async () => {
    const repoPath = tempRepo({
      'bad.ts': 'foo\n',
      'good-a.ts': 'foo foo\n',
      'good-b.ts': 'foo\n',
      'unlisted.ts': 'foo\n'
    })
    seedLocalFolder(repoPath)
    const badPath = join(repoPath, 'bad.ts')
    const fs = stubLocalFs({ failWritePaths: new Set([badPath]) })
    const rerunSearch = vi.fn()
    const confirm = createConfirmationController()
    const results = makeResult(
      [
        searchFile(repoPath, 'bad.ts', [hit(1, 1, 3, 'foo')]),
        searchFile(repoPath, 'good-a.ts', [hit(1, 1, 3, 'foo foo')]),
        searchFile(repoPath, 'good-b.ts', [hit(1, 1, 3, 'foo')])
      ],
      true
    )
    const inputs = makeInputs()

    render(
      <ReplaceHarness
        repoPath={repoPath}
        inputs={inputs}
        resultInputs={inputs}
        results={results}
        replace={{ text: 'bar', preserveCase: false }}
        rerunSearch={rerunSearch}
        confirm={confirm.confirm}
      />
    )

    await clickReplaceAll()
    expect(confirm.calls).toHaveLength(1)
    expect(confirm.calls[0]?.title).toBe('Replace All')
    expect(confirm.calls[0]?.description).toMatch(/truncated/i)
    expect(confirm.calls[0]?.description).toMatch(/listed occurrences are replaced/i)
    await act(async () => {
      confirm.resolveNext(false)
      await Promise.resolve()
    })
    expect(fs.writeAttempts).toHaveLength(0)
    expect(rerunSearch).not.toHaveBeenCalled()
    for (const name of ['bad.ts', 'good-a.ts', 'good-b.ts', 'unlisted.ts']) {
      expect(readFileSync(join(repoPath, name), 'utf-8')).toBe(
        name === 'good-a.ts' ? 'foo foo\n' : 'foo\n'
      )
    }

    await clickReplaceAll()
    expect(confirm.calls).toHaveLength(2)
    await act(async () => {
      confirm.resolveNext(true)
      await Promise.resolve()
    })
    await waitFor(() => {
      expect(rerunSearch).toHaveBeenCalledTimes(1)
      expect(readFileSync(join(repoPath, 'good-b.ts'), 'utf-8')).toBe('bar\n')
    })
    expect(readFileSync(join(repoPath, 'good-a.ts'), 'utf-8')).toBe('bar foo\n')
    expect(readFileSync(badPath, 'utf-8')).toBe('foo\n')
    expect(readFileSync(join(repoPath, 'unlisted.ts'), 'utf-8')).toBe('foo\n')
    expect(fs.writeAttempts.map((attempt) => attempt.filePath)).toEqual([
      badPath,
      join(repoPath, 'good-a.ts'),
      join(repoPath, 'good-b.ts')
    ])
  })
})

describe('search replace preview dialog', () => {
  it('opens from a clicked match, closes without writing, then writes only after confirmation', async () => {
    const repoPath = tempRepo({ 'note.ts': 'foo\nkeep\n' })
    seedLocalFolder(repoPath)
    const fs = stubLocalFs()
    const rerunSearch = vi.fn()
    const confirm = createConfirmationController()
    const results = makeResult([searchFile(repoPath, 'note.ts', [hit(1, 1, 3, 'foo')])])
    const inputs = makeInputs()

    render(
      <ReplaceHarness
        repoPath={repoPath}
        inputs={inputs}
        resultInputs={inputs}
        results={results}
        replace={{ text: 'bar', preserveCase: false }}
        rerunSearch={rerunSearch}
        confirm={confirm.confirm}
      />
    )

    fireEvent.click(optionByTitle('note.ts:1'))
    await screen.findByRole('dialog')
    await screen.findByTestId('diff-viewer')
    expect(diffContent()).toEqual({
      original: 'foo\nkeep\n',
      modified: 'bar\nkeep\n'
    })

    fireEvent.click(dialogFooterButton('Close'))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
    })
    expect(readFileSync(join(repoPath, 'note.ts'), 'utf-8')).toBe('foo\nkeep\n')
    expect(fs.writeAttempts).toHaveLength(0)

    fireEvent.click(optionByTitle('note.ts:1'))
    await screen.findByRole('dialog')
    await screen.findByTestId('diff-viewer')
    expect(diffContent().modified).toBe('bar\nkeep\n')
    fireEvent.click(screen.getByRole('button', { name: 'Replace All in File' }))
    await waitFor(() => {
      expect(readFileSync(join(repoPath, 'note.ts'), 'utf-8')).toBe('bar\nkeep\n')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(rerunSearch).toHaveBeenCalledTimes(1)
    })
    expect(fs.writeAttempts).toHaveLength(1)
  })

  it('refuses a stale confirm, refreshes the preview after an external rewrite, and confirms the new plan', async () => {
    const repoPath = tempRepo({ 'note.ts': 'foo\nkeep\n' })
    seedLocalFolder(repoPath)
    const notePath = join(repoPath, 'note.ts')
    const fs = stubLocalFs()
    const rerunSearch = vi.fn()
    const confirm = createConfirmationController()
    const results = makeResult([searchFile(repoPath, 'note.ts', [hit(1, 1, 3, 'foo')])])
    const inputs = makeInputs()

    render(
      <ReplaceHarness
        repoPath={repoPath}
        inputs={inputs}
        resultInputs={inputs}
        results={results}
        replace={{ text: 'bar', preserveCase: false }}
        rerunSearch={rerunSearch}
        confirm={confirm.confirm}
      />
    )

    fireEvent.click(optionByTitle('note.ts:1'))
    await screen.findByRole('dialog')
    await screen.findByTestId('diff-viewer')
    expect(diffContent()).toEqual({
      original: 'foo\nkeep\n',
      modified: 'bar\nkeep\n'
    })

    writeFileSync(notePath, 'foo\nexternal\n')
    fireEvent.click(screen.getByRole('button', { name: 'Replace All in File' }))
    await waitFor(() => {
      const content = diffContent()
      expect(content.original).toBe('foo\nexternal\n')
      expect(content.modified).toBe('bar\nexternal\n')
    })
    expect(readFileSync(notePath, 'utf-8')).toBe('foo\nexternal\n')
    expect(screen.getByRole('dialog')).toBeTruthy()
    expect(rerunSearch).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Replace All in File' }))
    await waitFor(() => {
      expect(readFileSync(notePath, 'utf-8')).toBe('bar\nexternal\n')
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(rerunSearch).toHaveBeenCalledTimes(1)
    })
    expect(fs.writeAttempts).toHaveLength(2)
  })
})

describe('search replace stale inputs and route changes', () => {
  it('disables all replace scopes when the live inputs differ from the results batch', async () => {
    const repoPath = tempRepo({ 'note.ts': 'foo\n' })
    seedLocalFolder(repoPath)
    const fs = stubLocalFs()
    const rerunSearch = vi.fn()
    const confirm = createConfirmationController()
    const results = makeResult([searchFile(repoPath, 'note.ts', [hit(1, 1, 3, 'foo')])])
    const resultInputs = makeInputs()
    const liveInputs = makeInputs({ query: 'fob' })

    render(
      <ReplaceHarness
        repoPath={repoPath}
        inputs={liveInputs}
        resultInputs={resultInputs}
        results={results}
        replace={{ text: 'bar', preserveCase: false }}
        rerunSearch={rerunSearch}
        confirm={confirm.confirm}
      />
    )

    expect(screen.getByTestId('replace-enabled').textContent).toBe('false')
    const replaceAll = screen.getByRole('button', { name: 'Replace All' })
    expect(replaceAll.hasAttribute('disabled')).toBe(true)
    fireEvent.click(replaceAll)
    await openContextMenu(optionByTitle('note.ts:1'))
    expect(screen.queryByRole('menuitem', { name: /^Replace$/ })).toBeNull()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull()
    })
    await openContextMenu(optionByTitle('note.ts'))
    expect(screen.queryByRole('menuitem', { name: /Replace All in File/ })).toBeNull()
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' })
    await waitFor(() => {
      expect(screen.queryByRole('menu')).toBeNull()
    })

    fireEvent.click(optionByTitle('note.ts:1'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(confirm.calls).toHaveLength(0)
    expect(fs.writeAttempts).toHaveLength(0)
    expect(rerunSearch).not.toHaveBeenCalled()
    expect(readFileSync(join(repoPath, 'note.ts'), 'utf-8')).toBe('foo\n')
  })

  it('rejects the old batch when the workspace host changes while Replace All confirmation is open', async () => {
    const repoPath = tempRepo({ 'note.ts': 'foo\n' })
    seedLocalFolder(repoPath)
    const fs = stubLocalFs()
    const rerunSearch = vi.fn()
    const confirm = createConfirmationController()
    const results = makeResult([searchFile(repoPath, 'note.ts', [hit(1, 1, 3, 'foo')])])
    const inputs = makeInputs()

    render(
      <ReplaceHarness
        repoPath={repoPath}
        inputs={inputs}
        resultInputs={inputs}
        results={results}
        replace={{ text: 'bar', preserveCase: false }}
        rerunSearch={rerunSearch}
        confirm={confirm.confirm}
      />
    )

    await clickReplaceAll()
    expect(confirm.calls).toHaveLength(1)
    act(() => {
      rebindFolderHost(repoPath, 'runtime:env-2')
    })
    await act(async () => {
      confirm.resolveNext(true)
      await Promise.resolve()
    })
    await waitFor(() => {
      expect(rerunSearch).toHaveBeenCalledTimes(1)
    })
    expect(fs.writeAttempts).toHaveLength(0)
    expect(readFileSync(join(repoPath, 'note.ts'), 'utf-8')).toBe('foo\n')
  })

  it('rejects a preview plan when the workspace host changes before confirmation', async () => {
    const repoPath = tempRepo({ 'note.ts': 'foo\nkeep\n' })
    seedLocalFolder(repoPath)
    const fs = stubLocalFs()
    const rerunSearch = vi.fn()
    const confirm = createConfirmationController()
    const results = makeResult([searchFile(repoPath, 'note.ts', [hit(1, 1, 3, 'foo')])])
    const inputs = makeInputs()

    render(
      <ReplaceHarness
        repoPath={repoPath}
        inputs={inputs}
        resultInputs={inputs}
        results={results}
        replace={{ text: 'bar', preserveCase: false }}
        rerunSearch={rerunSearch}
        confirm={confirm.confirm}
      />
    )

    fireEvent.click(optionByTitle('note.ts:1'))
    await screen.findByRole('dialog')
    await screen.findByTestId('diff-viewer')
    expect(diffContent().modified).toBe('bar\nkeep\n')

    act(() => {
      rebindFolderHost(repoPath, 'runtime:env-2')
    })
    fireEvent.click(screen.getByRole('button', { name: 'Replace All in File' }))
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(rerunSearch).toHaveBeenCalledTimes(1)
    })
    expect(fs.writeAttempts).toHaveLength(0)
    expect(readFileSync(join(repoPath, 'note.ts'), 'utf-8')).toBe('foo\nkeep\n')
  })
})
