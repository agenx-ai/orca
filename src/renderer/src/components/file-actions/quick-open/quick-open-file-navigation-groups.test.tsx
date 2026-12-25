// @vitest-environment happy-dom

import { cleanup, render } from '@testing-library/react'
import React, { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  folder,
  group
} from '@/components/sidebar/worktree-list/parity/sidebar-list-golden-factories.test-fixture'
import {
  useViewerPendingFocus,
  type ViewerFocusPane
} from '@/components/editor/commands/use-viewer-pending-focus'
import { openOutsideProjectBreadcrumbFile } from '@/components/editor/panel/header/editor-breadcrumb-open-action'
import { useAppStore } from '@/store'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type * as LayoutApplySendModule from '@/runtime/workspace-layout/commands/layout-apply-send'
import type * as UserOpenedLocalPathModule from '@/lib/files/access/user-opened-local-path'
import type { Tab, TabGroup } from '../../../../../shared/workspace-layout/tab-groups/tab-types'
import { openQuickOpenFile } from './quick-open-file-navigation'

const statUserOpenedPathMock = vi.hoisted(() =>
  vi.fn(async (_context: unknown, filePath: string) => ({
    isDirectory: false,
    escapesWorktree: false,
    resolvedPath: filePath
  }))
)

vi.mock('@/lib/files/access/user-opened-local-path', async (importOriginal) => {
  const actual = await importOriginal<typeof UserOpenedLocalPathModule>()
  return { ...actual, statUserOpenedPath: statUserOpenedPathMock }
})

vi.mock('@/runtime/workspace-layout/commands/layout-apply-send', async (importOriginal) => {
  const actual = await importOriginal<typeof LayoutApplySendModule>()
  return {
    ...actual,
    sendLayoutApply: (
      _state: unknown,
      _worktreeId: string,
      _command: unknown,
      handlers: { asToday: () => void }
    ): boolean => {
      handlers.asToday()
      return true
    }
  }
})

const WORKSPACE = 'folder:f1'
const DEFAULT_GROUP = 'group-default'
const TARGET_GROUP = 'group-right'
const ACTIVE_VIEW = 'view-right'
const ACTIVE_FILE_ID = 'active-file'

const initialAppState = useAppStore.getInitialState()
const originalApi = window.api

function seedWorkspace(): OpenFile {
  const activeFile: OpenFile = {
    id: ACTIVE_FILE_ID,
    filePath: '/repo/src/app.ts',
    relativePath: 'src/app.ts',
    worktreeId: WORKSPACE,
    language: 'typescript',
    mode: 'edit',
    isDirty: false,
    runtimeEnvironmentId: null
  }
  const activeTab: Tab = {
    id: ACTIVE_VIEW,
    entityId: ACTIVE_FILE_ID,
    groupId: TARGET_GROUP,
    worktreeId: WORKSPACE,
    contentType: 'editor',
    label: 'app.ts',
    customLabel: null,
    color: null,
    sortOrder: 0,
    createdAt: 1
  }
  const defaultGroup: TabGroup = {
    id: DEFAULT_GROUP,
    worktreeId: WORKSPACE,
    activeTabId: null,
    tabOrder: []
  }
  const targetGroup: TabGroup = {
    id: TARGET_GROUP,
    worktreeId: WORKSPACE,
    activeTabId: activeTab.id,
    tabOrder: [activeTab.id]
  }
  useAppStore.setState(initialAppState, true)
  useAppStore.setState({
    repos: [],
    worktreesByRepo: {},
    detectedWorktreesByRepo: {},
    runtimeEnvironments: [],
    runtimeEnvironmentCatalogHydrated: true,
    removedRuntimeEnvironmentIds: new Set(),
    folderWorkspaces: [folder('f1', 'g1', { folderPath: '/repo', executionHostId: 'local' })],
    projectGroups: [group('g1', 'group', { executionHostId: 'local' })],
    activeWorktreeId: WORKSPACE,
    activeWorkspaceExecutionHostId: 'local',
    activeGroupIdByWorktree: { [WORKSPACE]: DEFAULT_GROUP },
    groupsByWorktree: { [WORKSPACE]: [defaultGroup, targetGroup] },
    unifiedTabsByWorktree: { [WORKSPACE]: [activeTab] },
    openFiles: [activeFile],
    activeFileId: activeFile.id,
    activeFileIdByWorktree: { [WORKSPACE]: activeFile.id },
    settings: null,
    pendingEditorFocusRequest: null
  })
  return activeFile
}

function FocusTarget({ pane }: { pane: ViewerFocusPane }): React.JSX.Element {
  const ref = useRef<HTMLButtonElement>(null)
  useViewerPendingFocus(pane, ref)
  return (
    <button ref={ref} data-testid="editor-surface" type="button">
      Editor
    </button>
  )
}

function focusedOpener(): HTMLElement {
  const view = render(
    <button data-testid="opener" type="button">
      Opener
    </button>
  )
  const opener = view.getByTestId('opener')
  opener.focus()
  expect(document.activeElement).toBe(opener)
  return opener
}

function openedTabGroup(filePath: string): {
  tab: Tab | undefined
  defaultGroup: TabGroup | undefined
} {
  const state = useAppStore.getState()
  const file = state.openFiles.find((entry) => entry.filePath === filePath)
  const tab = state.unifiedTabsByWorktree[WORKSPACE]?.find((entry) => entry.entityId === file?.id)
  const defaultGroup = state.groupsByWorktree[WORKSPACE]?.find(
    (entry) => entry.id === DEFAULT_GROUP
  )
  return { tab, defaultGroup }
}

describe('quick-open file navigation target groups, preview, and focus', () => {
  beforeEach(() => {
    Object.defineProperty(window, 'api', {
      value: {
        platform: { get: () => ({ platform: 'linux' }) }
      },
      writable: true,
      configurable: true
    })
    statUserOpenedPathMock.mockReset().mockImplementation(async (_context, filePath) => {
      const resolvedPath = filePath.replace('/repo/../', '/')
      return {
        isDirectory: false,
        escapesWorktree: !resolvedPath.startsWith('/repo/'),
        resolvedPath
      }
    })
  })

  afterEach(() => {
    cleanup()
    Object.defineProperty(window, 'api', {
      value: originalApi,
      writable: true,
      configurable: true
    })
    useAppStore.setState(initialAppState, true)
  })

  it('opens an outside-project file from the path bar in the invoking non-default group, previews it, and really focuses the editor', async () => {
    const activeFile = seedWorkspace()
    const opener = focusedOpener()

    await openOutsideProjectBreadcrumbFile({
      activeFile,
      viewStateId: ACTIVE_VIEW,
      ownerWorktreeId: WORKSPACE,
      worktreePath: '/repo',
      node: {
        name: 'notes.md',
        path: '/outside/notes.md',
        relativePath: '/outside/notes.md',
        isDirectory: false,
        depth: 0
      }
    })

    expect(statUserOpenedPathMock).toHaveBeenCalledWith(
      expect.objectContaining({ worktreeId: WORKSPACE, worktreePath: '/repo' }),
      '/outside/notes.md'
    )
    const state = useAppStore.getState()
    const opened = state.openFiles.find((entry) => entry.filePath === '/outside/notes.md')
    expect(opened).toBeDefined()
    const { tab, defaultGroup } = openedTabGroup('/outside/notes.md')
    expect(tab).toBeDefined()
    expect(tab?.groupId).toBe(TARGET_GROUP)
    expect(tab?.groupId).not.toBe(DEFAULT_GROUP)
    expect(tab?.isPreview).toBe(true)
    expect(opened?.isPreview).toBe(true)
    expect(defaultGroup?.tabOrder).toEqual([])
    expect(state.pendingEditorFocusRequest).toMatchObject({
      fileId: opened?.id,
      worktreeId: WORKSPACE,
      viewStateId: tab?.id
    })
    expect(document.activeElement).toBe(opener)

    if (!opened || !tab) {
      throw new Error('Expected outside-project file to open in the target group')
    }
    const focusView = render(
      <FocusTarget
        pane={{
          file: { id: opened.id, worktreeId: opened.worktreeId },
          viewStateId: tab.id
        }}
      />
    )
    const editorSurface = focusView.getByTestId('editor-surface')
    expect(document.activeElement).toBe(editorSurface)
    expect(useAppStore.getState().pendingEditorFocusRequest).toBeNull()
  })

  it('opens a relative outside-project path in the target group and previews it without taking focus when focusEditor is false', async () => {
    seedWorkspace()
    const opener = focusedOpener()

    await openQuickOpenFile(
      '../outside/preview.md',
      WORKSPACE,
      '/repo',
      { pathQuery: '../outside/preview.md' },
      '../outside/preview.md',
      undefined,
      {
        openOptions: {
          placementWorkspaceId: WORKSPACE,
          targetGroupId: TARGET_GROUP,
          preview: true,
          focusEditor: false
        }
      }
    )

    expect(statUserOpenedPathMock).toHaveBeenCalledWith(
      expect.objectContaining({ worktreeId: WORKSPACE, worktreePath: '/repo' }),
      '/repo/../outside/preview.md'
    )
    const opened = useAppStore
      .getState()
      .openFiles.find((entry) => entry.filePath === '/outside/preview.md')
    expect(opened).toBeDefined()
    const { tab, defaultGroup } = openedTabGroup('/outside/preview.md')
    expect(tab?.groupId).toBe(TARGET_GROUP)
    expect(tab?.isPreview).toBe(true)
    expect(defaultGroup?.tabOrder).toEqual([])
    expect(useAppStore.getState().pendingEditorFocusRequest).toBeNull()
    expect(document.activeElement).toBe(opener)
  })

  it('opens a relative outside-project path in the target group with focusEditor true and no preview when preview is false', async () => {
    seedWorkspace()
    const opener = focusedOpener()

    await openQuickOpenFile(
      '../outside/focused.md',
      WORKSPACE,
      '/repo',
      { pathQuery: '../outside/focused.md' },
      '../outside/focused.md',
      undefined,
      {
        openOptions: {
          placementWorkspaceId: WORKSPACE,
          targetGroupId: TARGET_GROUP,
          preview: false,
          focusEditor: true
        }
      }
    )

    const opened = useAppStore
      .getState()
      .openFiles.find((entry) => entry.filePath === '/outside/focused.md')
    expect(opened).toBeDefined()
    const { tab, defaultGroup } = openedTabGroup('/outside/focused.md')
    expect(tab?.groupId).toBe(TARGET_GROUP)
    expect(tab?.isPreview ?? false).toBe(false)
    expect(defaultGroup?.tabOrder).toEqual([])
    expect(useAppStore.getState().pendingEditorFocusRequest).toMatchObject({
      fileId: opened?.id,
      worktreeId: WORKSPACE,
      viewStateId: tab?.id
    })
    expect(document.activeElement).toBe(opener)

    if (!opened || !tab) {
      throw new Error('Expected outside-project file to open in the target group')
    }
    const focusView = render(
      <FocusTarget
        pane={{
          file: { id: opened.id, worktreeId: opened.worktreeId },
          viewStateId: tab.id
        }}
      />
    )
    expect(document.activeElement).toBe(focusView.getByTestId('editor-surface'))
    expect(useAppStore.getState().pendingEditorFocusRequest).toBeNull()
  })
})
