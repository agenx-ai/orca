// @vitest-environment happy-dom
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  SearchFileResult,
  SearchResult
} from '../../../../../../shared/file-search/code-search-types'
import { createFolderNestedGitSelector } from '../../../../../../shared/folder-workspaces/folder-nested-git'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { useAppStore } from '@/store/index'
import { createFileSearchResultOwner } from '@/lib/files/search/file-search-result-owner'
import { editorModelRegistry } from '@/lib/editor/monaco/editor-model-registry'
import { editorTabModelUri } from '@/components/editor/save/queue/editor-save-disk-precondition'
import {
  folder,
  group
} from '@/components/sidebar/worktree-list/parity/sidebar-list-golden-factories.test-fixture'
import { overlayDirtySearchBuffers, searchFileResultFromText } from './search-dirty-buffer-results'
import { applySearchReplacePlan, planSearchReplace } from './search-replace-apply'
import { dirtySearchBuffer } from './search-replace-target'

vi.mock('../../../../../../shared/workspace-layout/layout-owner-switch', () => ({
  ORCA_LAYOUT_OWNER_IS_MAIN: false
}))

const FOLDER = 'folder:f1'
const options = { query: 'foo', caseSensitive: false, wholeWord: false, useRegex: false }
const diskResult: SearchFileResult = {
  filePath: '/work/a.ts',
  relativePath: 'a.ts',
  matches: [{ line: 1, column: 1, matchLength: 3, lineContent: 'foo' }],
  matchCount: 1
}

const emptySearchResult: SearchResult = {
  files: [],
  totalMatches: 0,
  truncated: false
}

const createdModels: monaco.editor.ITextModel[] = []
let unregisterRegistry: (() => void) | null = null

function setupFolder(executionHostId: ExecutionHostId = 'local', folderPath = '/work'): void {
  useAppStore.setState({
    folderWorkspaces: [folder('f1', 'g1', { folderPath, executionHostId })],
    projectGroups: [group('g1', 'group', { executionHostId })],
    activeWorktreeId: FOLDER,
    activeWorkspaceExecutionHostId: executionHostId
  })
}

function openDirtyTab(args: {
  filePath: string
  relativePath: string
  worktreeId?: string
  runtimeEnvironmentId?: string | null
  draft?: string
  modelText?: string
}): { tabId: string; model: monaco.editor.ITextModel | null } {
  const runtimeEnvironmentId = args.runtimeEnvironmentId ?? null
  const tabId = useAppStore.getState().openFile(
    {
      filePath: args.filePath,
      relativePath: args.relativePath,
      worktreeId: args.worktreeId ?? FOLDER,
      runtimeEnvironmentId,
      language: 'plaintext',
      mode: 'edit'
    },
    { suppressActiveRuntimeFallback: runtimeEnvironmentId === null }
  )
  if (typeof tabId !== 'string') {
    throw new Error('Expected synchronous openFile id')
  }
  useAppStore.getState().markFileDirty(tabId, true)
  if (args.draft !== undefined) {
    useAppStore.getState().setEditorDraft(tabId, args.draft)
  }
  let model: monaco.editor.ITextModel | null = null
  if (args.modelText !== undefined) {
    const state = useAppStore.getState()
    const tab = state.openFiles.find((file) => file.id === tabId)
    if (!tab) {
      throw new Error(`Expected open tab ${tabId}`)
    }
    const uri = monaco.Uri.parse(editorTabModelUri(state, tab, monaco.Uri))
    model = monaco.editor.createModel(args.modelText, 'plaintext', uri)
    createdModels.push(model)
  }
  return { tabId, model }
}

beforeEach(() => {
  useAppStore.setState(useAppStore.getInitialState(), true)
  useAppStore.setState({
    repos: [],
    worktreesByRepo: {},
    detectedWorktreesByRepo: {},
    folderWorkspaces: [],
    projectGroups: [],
    runtimeEnvironments: [],
    runtimeEnvironmentCatalogHydrated: true,
    removedRuntimeEnvironmentIds: new Set()
  })
  unregisterRegistry = editorModelRegistry.register(monaco)
})

afterEach(() => {
  unregisterRegistry?.()
  unregisterRegistry = null
  while (createdModels.length > 0) {
    createdModels.pop()?.dispose()
  }
})

describe('searchFileResultFromText', () => {
  it('lists the unsaved buffer’s matches in buffer coordinates', () => {
    const next = searchFileResultFromText(diskResult, 'bar\r\nx foo foo\r\n', options)
    expect(next?.matches).toEqual([
      { line: 2, column: 3, matchLength: 3, lineContent: 'x foo foo' },
      { line: 2, column: 7, matchLength: 3, lineContent: 'x foo foo' }
    ])
    expect(next?.matchCount).toBe(2)
  })

  it('keeps disk results when the pattern is not valid JS regex', () => {
    expect(
      searchFileResultFromText(diskResult, 'foo', { ...options, query: '(', useRegex: true })
    ).toBeNull()
  })
})

describe('overlayDirtySearchBuffers', () => {
  it('finds matches that exist only in an unsaved Monaco model and replaces through the model', async () => {
    setupFolder('local')
    const { model } = openDirtyTab({
      filePath: '/work/unsaved.ts',
      relativePath: 'unsaved.ts',
      modelText: 'const x = 1\nconst y = "needle here"\n'
    })
    const owner = createFileSearchResultOwner(FOLDER, null, {
      rootPath: '/work',
      executionHostId: 'local'
    })
    const searchOptions = {
      query: 'needle',
      caseSensitive: false,
      wholeWord: false,
      useRegex: false
    }

    const merged = overlayDirtySearchBuffers(emptySearchResult, owner, searchOptions)
    expect(merged.totalMatches).toBe(1)
    expect(merged.files).toEqual([
      {
        filePath: '/work/unsaved.ts',
        relativePath: 'unsaved.ts',
        matchCount: 1,
        matches: [{ line: 2, column: 12, matchLength: 6, lineContent: 'const y = "needle here"' }]
      }
    ])

    const fileResult = merged.files[0]
    const plan = await planSearchReplace(
      { owner, filePath: fileResult.filePath, relativePath: fileResult.relativePath },
      fileResult.matches,
      searchOptions,
      { text: 'replaced', preserveCase: false }
    )
    expect(plan).not.toBeNull()
    if (plan) {
      await applySearchReplacePlan(plan)
    }
    expect(model?.getValue()).toBe('const x = 1\nconst y = "replaced here"\n')
  })

  it('removes disk hits erased in a dirty buffer and includes unsaved-only drafts without duplicates', () => {
    setupFolder('local')
    openDirtyTab({
      filePath: '/work/a.ts',
      relativePath: 'a.ts',
      draft: 'no match anymore\n'
    })
    openDirtyTab({
      filePath: '/work/b.ts',
      relativePath: 'b.ts',
      draft: 'first foo\nsecond foo\n'
    })
    // A second tab for the same physical file must not emit duplicate file results.
    const state = useAppStore.getState()
    const secondTabId = state.openFiles[1]
    useAppStore.setState({
      openFiles: [...state.openFiles, { ...secondTabId, id: 'duplicate-split-tab' }]
    })

    const owner = createFileSearchResultOwner(FOLDER, null, {
      rootPath: '/work',
      executionHostId: 'local'
    })
    const diskResults: SearchResult = {
      files: [diskResult],
      totalMatches: 1,
      truncated: false
    }

    const merged = overlayDirtySearchBuffers(diskResults, owner, options)
    expect(merged.totalMatches).toBe(2)
    expect(merged.files.map((file) => file.relativePath)).toEqual(['b.ts'])
    expect(merged.files[0]?.matchCount).toBe(2)
  })

  it('includes dirty tabs opened via nested folder repos and isolates other hosts and outside paths', () => {
    setupFolder('runtime:env-1')
    openDirtyTab({
      filePath: '/work/ccc/git2/rep1.txt',
      relativePath: 'rep1.txt',
      worktreeId: createFolderNestedGitSelector(FOLDER, 'ccc/git2'),
      runtimeEnvironmentId: 'env-1',
      draft: 'only unsaved foo\n'
    })
    // Same path on local host must not leak into remote env-1 search.
    openDirtyTab({
      filePath: '/work/local-only.ts',
      relativePath: 'local-only.ts',
      worktreeId: FOLDER,
      runtimeEnvironmentId: null,
      draft: 'foo on local host\n'
    })
    // Outside workspace root on same host must not be included.
    openDirtyTab({
      filePath: '/outside/other.ts',
      relativePath: '/outside/other.ts',
      worktreeId: FOLDER,
      runtimeEnvironmentId: 'env-1',
      draft: 'foo outside root\n'
    })

    const owner = createFileSearchResultOwner(FOLDER, 'env-1', {
      rootPath: '/work',
      executionHostId: 'runtime:env-1'
    })
    const merged = overlayDirtySearchBuffers(emptySearchResult, owner, options)
    expect(merged.totalMatches).toBe(1)
    expect(merged.files.map((file) => file.relativePath)).toEqual(['ccc/git2/rep1.txt'])
  })

  it('applies includePattern and excludePattern to unsaved-only dirty buffers', () => {
    setupFolder('local')
    openDirtyTab({
      filePath: '/work/src/keep.ts',
      relativePath: 'src/keep.ts',
      draft: 'foo\n'
    })
    openDirtyTab({
      filePath: '/work/src/skip.test.ts',
      relativePath: 'src/skip.test.ts',
      draft: 'foo\n'
    })
    openDirtyTab({
      filePath: '/work/dist/bundle.ts',
      relativePath: 'dist/bundle.ts',
      draft: 'foo\n'
    })

    const owner = createFileSearchResultOwner(FOLDER, null, {
      rootPath: '/work',
      executionHostId: 'local'
    })
    const merged = overlayDirtySearchBuffers(emptySearchResult, owner, {
      ...options,
      includePattern: 'src/**',
      excludePattern: '*.test.ts, dist/**'
    })
    expect(merged.totalMatches).toBe(1)
    expect(merged.files.map((file) => file.relativePath)).toEqual(['src/keep.ts'])
  })

  it('caps large unsaved buffer matches at the default 2000 limit and marks truncated', () => {
    setupFolder('local')
    openDirtyTab({
      filePath: '/work/huge.txt',
      relativePath: 'huge.txt',
      draft: 'a'.repeat(50_000)
    })
    const owner = createFileSearchResultOwner(FOLDER, null, {
      rootPath: '/work',
      executionHostId: 'local'
    })
    const merged = overlayDirtySearchBuffers(emptySearchResult, owner, {
      query: '.',
      caseSensitive: false,
      wholeWord: false,
      useRegex: true
    })
    expect(merged.totalMatches).toBe(2000)
    expect(merged.truncated).toBe(true)
    expect(merged.files[0]?.matches).toHaveLength(2000)
  })

  it('respects remaining match budget across disk and unsaved files without false truncation', () => {
    setupFolder('local')
    openDirtyTab({
      filePath: '/work/b.ts',
      relativePath: 'b.ts',
      draft: 'foo foo\n'
    })
    const owner = createFileSearchResultOwner(FOLDER, null, {
      rootPath: '/work',
      executionHostId: 'local'
    })
    const diskBase: SearchResult = {
      files: [diskResult],
      totalMatches: 1,
      truncated: false
    }

    // Exact budget fit (1 disk + 2 unsaved = 3): not truncated.
    const exact = overlayDirtySearchBuffers(diskBase, owner, { ...options, maxResults: 3 })
    expect(exact.totalMatches).toBe(3)
    expect(exact.truncated).toBe(false)

    // Over budget (1 disk + 2 unsaved > 2): keeps 1 unsaved match and sets truncated.
    const capped = overlayDirtySearchBuffers(diskBase, owner, { ...options, maxResults: 2 })
    expect(capped.totalMatches).toBe(2)
    expect(capped.truncated).toBe(true)
    expect(capped.files[1]?.matches).toHaveLength(1)

    // Budget already full from disk (1/1) while unsaved file also matches: adds 0 matches and sets truncated.
    const full = overlayDirtySearchBuffers(diskBase, owner, { ...options, maxResults: 1 })
    expect(full.totalMatches).toBe(1)
    expect(full.truncated).toBe(true)
    expect(full.files).toHaveLength(1)
  })

  it('accounts for replaced disk matches when budgeting an expanded dirty disk file', () => {
    setupFolder('local')
    openDirtyTab({
      filePath: '/work/a.ts',
      relativePath: 'a.ts',
      draft: 'foo foo foo foo\n'
    })
    const otherDisk: SearchFileResult = {
      filePath: '/work/other.ts',
      relativePath: 'other.ts',
      matches: [{ line: 1, column: 1, matchLength: 3, lineContent: 'foo' }],
      matchCount: 1
    }
    const owner = createFileSearchResultOwner(FOLDER, null, {
      rootPath: '/work',
      executionHostId: 'local'
    })
    const diskBase: SearchResult = {
      files: [diskResult, otherDisk],
      totalMatches: 2,
      truncated: false
    }

    // Budget is 3; other.ts occupies 1, so a.ts gets 2 (not 1) and marks truncated because it has 4 matches.
    const merged = overlayDirtySearchBuffers(diskBase, owner, { ...options, maxResults: 3 })
    expect(merged.totalMatches).toBe(3)
    expect(merged.truncated).toBe(true)
    expect(merged.files.map((file) => [file.relativePath, file.matches.length])).toEqual([
      ['a.ts', 2],
      ['other.ts', 1]
    ])
  })

  it('prefers a newer draft over a retained detached model for both search and replace', async () => {
    setupFolder('local')
    const { tabId, model } = openDirtyTab({
      filePath: '/work/stale-model.ts',
      relativePath: 'stale-model.ts',
      modelText: 'stale foo from old model\n',
      draft: 'fresh draft foo line\n'
    })
    expect(model?.isAttachedToEditor()).toBe(false)

    const owner = createFileSearchResultOwner(FOLDER, null, {
      rootPath: '/work',
      executionHostId: 'local'
    })
    const targetFile = {
      owner,
      filePath: '/work/stale-model.ts',
      relativePath: 'stale-model.ts'
    }

    const buffer = dirtySearchBuffer(targetFile)
    expect(buffer).toEqual({
      kind: 'draft',
      content: 'fresh draft foo line\n',
      holderId: tabId
    })

    const merged = overlayDirtySearchBuffers(emptySearchResult, owner, options)
    expect(merged.files).toEqual([
      {
        filePath: '/work/stale-model.ts',
        relativePath: 'stale-model.ts',
        matchCount: 1,
        matches: [{ line: 1, column: 13, matchLength: 3, lineContent: 'fresh draft foo line' }]
      }
    ])

    const plan = await planSearchReplace(targetFile, merged.files[0].matches, options, {
      text: 'bar',
      preserveCase: false
    })
    expect(plan).not.toBeNull()
    if (plan) {
      await applySearchReplacePlan(plan)
    }
    expect(useAppStore.getState().editorDrafts[tabId]).toBe('fresh draft bar line\n')
    // Must not clobber the draft with the older detached model's text.
    expect(model?.getValue()).toBe('stale foo from old model\n')
  })

  it('prefers an attached model over an older draft for both search and replace', async () => {
    setupFolder('local')
    const { tabId, model } = openDirtyTab({
      filePath: '/work/mounted.ts',
      relativePath: 'mounted.ts',
      modelText: 'mounted foo live\n',
      draft: 'older draft foo\n'
    })
    if (!model) {
      throw new Error('Expected Monaco model')
    }
    vi.spyOn(model, 'isAttachedToEditor').mockReturnValue(true)

    const owner = createFileSearchResultOwner(FOLDER, null, {
      rootPath: '/work',
      executionHostId: 'local'
    })
    const targetFile = {
      owner,
      filePath: '/work/mounted.ts',
      relativePath: 'mounted.ts'
    }

    const buffer = dirtySearchBuffer(targetFile)
    expect(buffer?.kind).toBe('model')
    expect(buffer?.content).toBe('mounted foo live\n')

    const merged = overlayDirtySearchBuffers(emptySearchResult, owner, options)
    expect(merged.files[0]?.matches[0]?.lineContent).toBe('mounted foo live')

    const plan = await planSearchReplace(targetFile, merged.files[0].matches, options, {
      text: 'baz',
      preserveCase: false
    })
    expect(plan).not.toBeNull()
    if (plan) {
      await applySearchReplacePlan(plan)
    }
    expect(model.getValue()).toBe('mounted baz live\n')
    expect(useAppStore.getState().editorDrafts[tabId]).toBe('older draft foo\n')
  })
})
