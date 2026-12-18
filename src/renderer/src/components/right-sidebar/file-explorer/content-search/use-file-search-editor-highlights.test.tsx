// @vitest-environment happy-dom
import { act, render } from '@testing-library/react'
import * as monaco from 'monaco-editor/esm/vs/editor/editor.api.js'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SearchResult } from '../../../../../../shared/file-search/code-search-types'
import { createFolderNestedGitSelector } from '../../../../../../shared/folder-workspaces/folder-nested-git'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'
import { useAppStore } from '@/store/index'
import type { GitRevisionFile } from '@/store/slices/editor/types/open-file'
import {
  createFileSearchResultOwner,
  type FileSearchResultOwner
} from '@/lib/files/search/file-search-result-owner'
import { editorModelRegistry } from '@/lib/editor/monaco/editor-model-registry'
import { editorTabModelUri } from '@/components/editor/save/queue/editor-save-disk-precondition'
import {
  folder,
  group
} from '@/components/sidebar/worktree-list/parity/sidebar-list-golden-factories.test-fixture'
import type { TextSearchOptions } from './search-replace-text'
import { useFileSearchEditorHighlights } from './use-file-search-editor-highlights'

vi.mock('../../../../../../shared/workspace-layout/layout-owner-switch', () => ({
  ORCA_LAYOUT_OWNER_IS_MAIN: true
}))

const REMOTE_FOLDER = 'folder:f-remote'
const LOCAL_FOLDER = 'folder:f-local'
const OUTSIDE_FOLDER = 'folder:f-outside'
const FILE_PATH = '/work/ccc/git2/rep1.txt'
const RELATIVE_PATH = 'ccc/git2/rep1.txt'
const DEFAULT_OPTIONS: TextSearchOptions = {
  query: 'needle',
  caseSensitive: false,
  wholeWord: false,
  useRegex: false
}

const createdModels: monaco.editor.ITextModel[] = []
let unregisterRegistry: (() => void) | null = null

function HighlightHarness(props: {
  enabled: boolean
  results: SearchResult | null
  owner: FileSearchResultOwner | null
  options?: TextSearchOptions
}): null {
  useFileSearchEditorHighlights({
    enabled: props.enabled,
    results: props.results,
    owner: props.owner,
    options: props.options ?? DEFAULT_OPTIONS
  })
  return null
}

function setupFolders(): void {
  useAppStore.setState({
    folderWorkspaces: [
      folder('f-remote', 'g-remote', { folderPath: '/work', executionHostId: 'runtime:env-1' }),
      folder('f-local', 'g-local', { folderPath: '/work', executionHostId: 'local' }),
      folder('f-outside', 'g-remote', { folderPath: '/outside', executionHostId: 'runtime:env-1' })
    ],
    projectGroups: [
      group('g-remote', 'remote-group', { executionHostId: 'runtime:env-1' }),
      group('g-local', 'local-group', { executionHostId: 'local' })
    ],
    activeWorktreeId: REMOTE_FOLDER,
    activeWorkspaceExecutionHostId: 'runtime:env-1'
  })
}

function openTabWithModel(args: {
  filePath: string
  relativePath: string
  worktreeId: string
  runtimeEnvironmentId: string | null
  text: string
  gitRevision?: GitRevisionFile
}): monaco.editor.ITextModel {
  const tabId = useAppStore.getState().openFile(
    {
      filePath: args.filePath,
      relativePath: args.relativePath,
      worktreeId: args.worktreeId,
      runtimeEnvironmentId: args.runtimeEnvironmentId,
      language: 'plaintext',
      mode: 'edit',
      gitRevision: args.gitRevision
    },
    { suppressActiveRuntimeFallback: args.runtimeEnvironmentId === null }
  )
  if (typeof tabId !== 'string') {
    throw new Error('Expected synchronous openFile id')
  }
  const state = useAppStore.getState()
  const tab = state.openFiles.find((file) => file.id === tabId)
  if (!tab) {
    throw new Error(`Expected open tab ${tabId}`)
  }
  const uri = monaco.Uri.parse(editorTabModelUri(state, tab, monaco.Uri))
  const existing = monaco.editor.getModel(uri)
  if (existing) {
    return existing
  }
  const model = monaco.editor.createModel(args.text, 'plaintext', uri)
  createdModels.push(model)
  return model
}

function findMatchRanges(model: monaco.editor.ITextModel): string[] {
  return model
    .getAllDecorations()
    .filter((decoration) => decoration.options.className === 'findMatch')
    .map(
      ({ range }) =>
        `${range.startLineNumber}:${range.startColumn}-${range.endLineNumber}:${range.endColumn}`
    )
}

function makeOwner(
  worktreeId: string,
  executionHostId: ExecutionHostId,
  runtimeEnvironmentId: string | null,
  rootPath = '/work'
): FileSearchResultOwner {
  return createFileSearchResultOwner(worktreeId, runtimeEnvironmentId, {
    rootPath,
    executionHostId
  })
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
  for (const model of createdModels.splice(0)) {
    if (!model.isDisposed()) {
      model.dispose()
    }
  }
})

describe('useFileSearchEditorHighlights', () => {
  it('highlights tabs opened through a nested repo in a folder workspace and clears on unmount', () => {
    setupFolders()
    const nestedWorktreeId = createFolderNestedGitSelector(REMOTE_FOLDER, 'ccc/git2')
    const model = openTabWithModel({
      filePath: FILE_PATH,
      relativePath: 'rep1.txt',
      worktreeId: nestedWorktreeId,
      runtimeEnvironmentId: 'env-1',
      text: 'first needle\nsecond NEEDLE here'
    })

    const owner = makeOwner(REMOTE_FOLDER, 'runtime:env-1', 'env-1')
    const results: SearchResult = {
      files: [
        {
          filePath: FILE_PATH,
          relativePath: RELATIVE_PATH,
          matches: [{ line: 1, column: 7, matchLength: 6, lineContent: 'first needle' }],
          matchCount: 1
        }
      ],
      totalMatches: 1,
      truncated: false
    }

    const { unmount } = render(<HighlightHarness enabled results={results} owner={owner} />)
    expect(findMatchRanges(model)).toEqual(['1:7-1:13', '2:8-2:14'])

    unmount()
    expect(findMatchRanges(model)).toEqual([])
  })

  it('isolates tabs from other hosts, outside the search root, and git revisions', () => {
    setupFolders()
    const nestedModel = openTabWithModel({
      filePath: FILE_PATH,
      relativePath: 'rep1.txt',
      worktreeId: createFolderNestedGitSelector(REMOTE_FOLDER, 'ccc/git2'),
      runtimeEnvironmentId: 'env-1',
      text: 'remote needle'
    })
    const localSamePathModel = openTabWithModel({
      filePath: FILE_PATH,
      relativePath: RELATIVE_PATH,
      worktreeId: LOCAL_FOLDER,
      runtimeEnvironmentId: null,
      text: 'local needle'
    })
    const outsideModel = openTabWithModel({
      filePath: '/outside/other.txt',
      relativePath: 'other.txt',
      worktreeId: OUTSIDE_FOLDER,
      runtimeEnvironmentId: 'env-1',
      text: 'outside needle'
    })
    const revisionModel = openTabWithModel({
      filePath: FILE_PATH,
      relativePath: RELATIVE_PATH,
      worktreeId: REMOTE_FOLDER,
      runtimeEnvironmentId: 'env-1',
      text: 'revision needle',
      gitRevision: {
        oid: 'abc1234',
        path: 'rep1.txt',
        git: {
          target: { kind: 'environment', environmentId: 'env-1' },
          worktreeId: REMOTE_FOLDER,
          worktreePath: '/work/ccc/git2'
        }
      }
    })

    const owner = makeOwner(REMOTE_FOLDER, 'runtime:env-1', 'env-1')
    const results: SearchResult = {
      files: [
        {
          filePath: FILE_PATH,
          relativePath: RELATIVE_PATH,
          matches: [{ line: 1, column: 8, matchLength: 6, lineContent: 'remote needle' }],
          matchCount: 1
        },
        {
          filePath: '/outside/other.txt',
          relativePath: '../outside/other.txt',
          matches: [{ line: 1, column: 9, matchLength: 6, lineContent: 'outside needle' }],
          matchCount: 1
        }
      ],
      totalMatches: 2,
      truncated: false
    }

    const { unmount } = render(<HighlightHarness enabled results={results} owner={owner} />)
    expect(findMatchRanges(nestedModel)).toEqual(['1:8-1:14'])
    expect(findMatchRanges(localSamePathModel)).toEqual([])
    expect(findMatchRanges(outsideModel)).toEqual([])
    expect(findMatchRanges(revisionModel)).toEqual([])
    unmount()
  })

  it('decorates a nested repo tab opened after search results are already shown', () => {
    setupFolders()
    const owner = makeOwner(REMOTE_FOLDER, 'runtime:env-1', 'env-1')
    const results: SearchResult = {
      files: [
        {
          filePath: FILE_PATH,
          relativePath: RELATIVE_PATH,
          matches: [{ line: 1, column: 1, matchLength: 6, lineContent: 'needle' }],
          matchCount: 1
        }
      ],
      totalMatches: 1,
      truncated: false
    }

    const { unmount } = render(<HighlightHarness enabled results={results} owner={owner} />)

    let lateModel: monaco.editor.ITextModel | null = null
    act(() => {
      lateModel = openTabWithModel({
        filePath: FILE_PATH,
        relativePath: 'rep1.txt',
        worktreeId: createFolderNestedGitSelector(REMOTE_FOLDER, 'ccc/git2'),
        runtimeEnvironmentId: 'env-1',
        text: 'needle later'
      })
    })

    if (!lateModel) {
      throw new Error('Expected lateModel to be created')
    }
    expect(findMatchRanges(lateModel)).toEqual(['1:1-1:7'])
    unmount()
  })
})
