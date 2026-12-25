// @vitest-environment happy-dom
import { createRef } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ConfirmationDialogProvider } from '@/components/dismiss/confirmation/confirmation-dialog'
import { TooltipProvider } from '@/components/ui/tooltip'
import { useAppStore } from '@/store'
import { getDefaultSettings } from '../../../../../../shared/orca-profiles/constants'
import { makeFolderWorkspace } from '@/store/folder-workspaces/folder-workspace.test-fixture'
import {
  readFileSearchHistory,
  readPersistedFileSearchFields
} from '@/store/slices/editor/search/file-search-persistence'
import { FileExplorerSearchPane, type FileExplorerSearchControl } from './FileExplorerSearchPane'
import type { NameMatchRowActions } from './use-name-match-row-actions'
import type { SearchResult } from '../../../../../../shared/file-search/code-search-types'

vi.mock('../panel/use-file-explorer-name-filter', () => ({
  useFileExplorerNameFilter: () => ({
    hasNameFilterQuery: false,
    nameFilterFiles: {
      files: [],
      loading: false,
      loadError: null,
      operationOwner: { kind: 'local' as const }
    },
    nameMatches: null,
    nameQuerySkipped: false,
    showingAllNames: false,
    showAllNameMatches: () => undefined
  })
}))

const EMPTY_SEARCH_RESULT: SearchResult = { files: [], totalMatches: 0, truncated: false }
const searchMock = vi.fn(async () => EMPTY_SEARCH_RESULT)
const cancelSearchMock = vi.fn(async () => undefined)
const initialStoreState = useAppStore.getInitialState()
const noop = (): void => undefined

const PROFILE_A = 'profile-a'
const PROFILE_B = 'profile-b'
const FOLDER_A = 'folder:folder-a'
const FOLDER_B = 'folder:folder-b'
const REPO_A = '/repo-a'
const REPO_B = '/repo-b'

const rowActions: NameMatchRowActions = {
  open: noop,
  copyPaths: noop,
  startNew: noop,
  startRename: noop,
  duplicate: noop,
  requestDelete: noop,
  dragStart: noop,
  canOpenInOrcaBrowser: () => false,
  deleteShortcutLabel: 'Del',
  connectionId: null,
  runtimeDownloadContext: null
}

function resetStore(profileId: string | null, worktreeId: string): void {
  useAppStore.setState(initialStoreState, true)
  useAppStore.setState({
    settings: getDefaultSettings('/fixture-home'),
    folderWorkspaces: [
      makeFolderWorkspace({ id: 'folder-a', folderPath: REPO_A, executionHostId: 'local' }),
      makeFolderWorkspace({ id: 'folder-b', folderPath: REPO_B, executionHostId: 'local' })
    ],
    projectGroups: [],
    activeWorkspaceExecutionHostId: 'local',
    activeOrcaProfileId: profileId,
    activeWorktreeId: worktreeId
  })
}

function renderPane(worktreeId: string, worktreePath: string) {
  return render(
    <TooltipProvider>
      <ConfirmationDialogProvider>
        <FileExplorerSearchPane
          key={worktreeId}
          controlRef={createRef<FileExplorerSearchControl>()}
          activeWorktreeId={worktreeId}
          worktreePath={worktreePath}
          displayRootPath={worktreePath}
          showDotfiles={true}
          showGitIgnoredFiles={true}
          activeRepoSupportsGit={false}
          searchOpen={true}
          onCloseSearch={noop}
          rowActions={rowActions}
          tree={<div data-testid="explorer-tree" />}
        />
      </ConfirmationDialogProvider>
    </TooltipProvider>
  )
}

function queryInput(container: HTMLElement): HTMLInputElement {
  const input = container.querySelector<HTMLInputElement>(
    'input[data-explorer-query-input="files"]'
  )
  if (!input) {
    throw new Error('search query input not found')
  }
  return input
}

function button(name: string): HTMLElement {
  return screen.getByRole('button', { name })
}

function pressed(name: string): boolean {
  return button(name).getAttribute('aria-pressed') === 'true'
}

function includeInput(): HTMLInputElement {
  const input = screen.getByPlaceholderText('e.g. *.ts, src/**')
  if (!(input instanceof HTMLInputElement)) {
    throw new Error('include input is not an input')
  }
  return input
}

function excludeInput(): HTMLInputElement {
  const input = screen.getByPlaceholderText('e.g. *.min.js, dist/**')
  if (!(input instanceof HTMLInputElement)) {
    throw new Error('exclude input is not an input')
  }
  return input
}

function changeQuery(container: HTMLElement, value: string): void {
  fireEvent.change(queryInput(container), { target: { value } })
}

function recordQuery(container: HTMLElement, value: string): void {
  changeQuery(container, value)
  fireEvent.keyDown(queryInput(container), { key: 'Enter' })
}

function toggleOption(name: 'Match Case' | 'Match Whole Word' | 'Use Regular Expression'): void {
  fireEvent.click(button(name))
}

function setFilters(includePattern: string, excludePattern: string): void {
  fireEvent.click(button('Toggle search details'))
  fireEvent.change(includeInput(), { target: { value: includePattern } })
  fireEvent.change(excludeInput(), { target: { value: excludePattern } })
}

function expectScopeFields(fields: {
  query: string
  caseSensitive: boolean
  wholeWord: boolean
  useRegex: boolean
  includePattern: string
  excludePattern: string
}): void {
  const input = queryInput(document.body)
  expect(input.value).toBe(fields.query)
  expect(pressed('Match Case')).toBe(fields.caseSensitive)
  expect(pressed('Match Whole Word')).toBe(fields.wholeWord)
  expect(pressed('Use Regular Expression')).toBe(fields.useRegex)
  expect(includeInput().value).toBe(fields.includePattern)
  expect(excludeInput().value).toBe(fields.excludePattern)
}

describe('file search UI persistence across workspace switches and restart', () => {
  beforeEach(() => {
    localStorage.clear()
    searchMock.mockClear()
    cancelSearchMock.mockClear()
    vi.stubGlobal('api', {
      fs: { search: searchMock, cancelSearch: cancelSearchMock }
    })
    resetStore(PROFILE_A, FOLDER_A)
  })

  afterEach(() => {
    cleanup()
    useAppStore.setState(initialStoreState, true)
    localStorage.clear()
    vi.unstubAllGlobals()
  })

  it('restores query, filters, search options, and history for their own profile and workspace after switching and restarting', async () => {
    const first = renderPane(FOLDER_A, REPO_A)
    toggleOption('Match Case')
    toggleOption('Match Whole Word')
    toggleOption('Use Regular Expression')
    setFilters('src/**', 'dist/**')
    recordQuery(first.container, 'alpha-old')
    recordQuery(first.container, 'alpha')

    await waitFor(() => {
      expect(readPersistedFileSearchFields({ profileId: PROFILE_A, worktreeId: FOLDER_A })).toEqual(
        expect.objectContaining({
          query: 'alpha',
          caseSensitive: true,
          wholeWord: true,
          useRegex: true,
          includePattern: 'src/**',
          excludePattern: 'dist/**'
        })
      )
    })
    expect(readFileSearchHistory({ profileId: PROFILE_A, worktreeId: FOLDER_A })).toEqual([
      'alpha-old',
      'alpha'
    ])

    // Switching to another worktree opens with that worktree's own empty search, not the first one's.
    useAppStore.setState({ activeWorktreeId: FOLDER_B })
    first.rerender(
      <TooltipProvider>
        <ConfirmationDialogProvider>
          <FileExplorerSearchPane
            key={FOLDER_B}
            controlRef={createRef<FileExplorerSearchControl>()}
            activeWorktreeId={FOLDER_B}
            worktreePath={REPO_B}
            displayRootPath={REPO_B}
            showDotfiles={true}
            showGitIgnoredFiles={true}
            activeRepoSupportsGit={false}
            searchOpen={true}
            onCloseSearch={noop}
            rowActions={rowActions}
            tree={<div data-testid="explorer-tree" />}
          />
        </ConfirmationDialogProvider>
      </TooltipProvider>
    )
    expect(queryInput(first.container).value).toBe('')
    expect(pressed('Match Case')).toBe(false)
    expect(pressed('Match Whole Word')).toBe(false)
    expect(pressed('Use Regular Expression')).toBe(false)

    toggleOption('Match Case')
    setFilters('lib/**', 'vendor/**')
    recordQuery(first.container, 'beta')
    await waitFor(() => {
      expect(readPersistedFileSearchFields({ profileId: PROFILE_A, worktreeId: FOLDER_B })).toEqual(
        expect.objectContaining({
          query: 'beta',
          caseSensitive: true,
          wholeWord: false,
          useRegex: false,
          includePattern: 'lib/**',
          excludePattern: 'vendor/**'
        })
      )
    })

    // Returning to the first worktree restores its own query, options, filters, and history.
    useAppStore.setState({ activeWorktreeId: FOLDER_A })
    first.rerender(
      <TooltipProvider>
        <ConfirmationDialogProvider>
          <FileExplorerSearchPane
            key={FOLDER_A}
            controlRef={createRef<FileExplorerSearchControl>()}
            activeWorktreeId={FOLDER_A}
            worktreePath={REPO_A}
            displayRootPath={REPO_A}
            showDotfiles={true}
            showGitIgnoredFiles={true}
            activeRepoSupportsGit={false}
            searchOpen={true}
            onCloseSearch={noop}
            rowActions={rowActions}
            tree={<div data-testid="explorer-tree" />}
          />
        </ConfirmationDialogProvider>
      </TooltipProvider>
    )
    expectScopeFields({
      query: 'alpha',
      caseSensitive: true,
      wholeWord: true,
      useRegex: true,
      includePattern: 'src/**',
      excludePattern: 'dist/**'
    })
    fireEvent.keyDown(queryInput(first.container), { key: 'ArrowUp', altKey: true })
    expect(queryInput(first.container).value).toBe('alpha-old')
    fireEvent.keyDown(queryInput(first.container), { key: 'ArrowDown', altKey: true })
    expect(queryInput(first.container).value).toBe('alpha')

    // A fresh store models an app restart: only the per-profile persisted values remain.
    first.unmount()
    resetStore(PROFILE_A, FOLDER_A)
    const restarted = renderPane(FOLDER_A, REPO_A)
    await waitFor(() => {
      expect(queryInput(restarted.container).value).toBe('alpha')
    })
    expectScopeFields({
      query: 'alpha',
      caseSensitive: true,
      wholeWord: true,
      useRegex: true,
      includePattern: 'src/**',
      excludePattern: 'dist/**'
    })
    fireEvent.keyDown(queryInput(restarted.container), { key: 'ArrowUp', altKey: true })
    expect(queryInput(restarted.container).value).toBe('alpha-old')

    // Another profile does not see this profile's saved search, and typing there does not overwrite it.
    restarted.unmount()
    resetStore(PROFILE_B, FOLDER_A)
    const otherProfile = renderPane(FOLDER_A, REPO_A)
    expect(queryInput(otherProfile.container).value).toBe('')
    expect(pressed('Match Case')).toBe(false)
    recordQuery(otherProfile.container, 'gamma')
    await waitFor(() => {
      expect(
        readPersistedFileSearchFields({ profileId: PROFILE_B, worktreeId: FOLDER_A }).query
      ).toBe('gamma')
    })
    expect(readPersistedFileSearchFields({ profileId: PROFILE_A, worktreeId: FOLDER_A })).toEqual(
      expect.objectContaining({
        query: 'alpha-old',
        caseSensitive: true,
        wholeWord: true,
        useRegex: true,
        includePattern: 'src/**',
        excludePattern: 'dist/**'
      })
    )
  })
})
