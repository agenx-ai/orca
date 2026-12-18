// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import type { Repo } from '../../../../../../../shared/repository/repo-types'
import { createFolderNestedGitSelector } from '../../../../../../../shared/folder-workspaces/folder-nested-git'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'

vi.mock('@/store/index', async () => {
  const { createEditorTabsStore } = await import('@/store/slices/editor/editor-slice-test-harness')
  return { useAppStore: createEditorTabsStore() }
})
vi.mock('@/runtime/rpc/calls/runtime-rpc-call', async (importOriginal) =>
  (
    await import('@/runtime/workspace-layout/testing/layout-apply-test-transport.test-fixture')
  ).runtimeRpcClientWithLayoutApply(await importOriginal())
)
vi.mock('@/runtime/workspace-layout/frames/runtime-layout-client', async (importOriginal) =>
  (
    await import('@/runtime/workspace-layout/testing/layout-apply-test-transport.test-fixture')
  ).runtimeLayoutClientWithTestFrames(await importOriginal())
)
vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  getIntlLocale: () => 'en-US',
  translate: (_key: string, fallback: string) => fallback
}))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback,
  useIntlLocale: () => 'en-US'
}))

const { useAppStore: store } = await import('@/store/index')
const { drawTabsFromMain } = await import('@/store/slices/tabs/tabs-drawn-from-main.test-fixture')
const { gitGraphScope, gitGraphTabId, openGitGraph } =
  await import('@/lib/source-control/graph/git-graph-tab')
import { ScmChangesScopeSubMenu, type ScmChangesScopeMenuData } from './scm-changes-scope-menu'
import { ALL_CHANGES_SCOPE } from '../../panel/change-scope'

const FOLDER_ID = 'folder-repo::/root/work'
const FOLDER_REPO: Repo = {
  id: 'folder-repo',
  path: '/root/work',
  displayName: 'work',
  badgeColor: '#000000',
  addedAt: 0,
  kind: 'folder',
  executionHostId: 'local'
}
const FOLDER_WORKTREE = makeWorktree({
  id: FOLDER_ID,
  repoId: 'folder-repo',
  path: '/root/work',
  hostId: 'local'
})
const SELECTOR = createFolderNestedGitSelector(FOLDER_ID, 'services/api')

let main: Awaited<ReturnType<typeof drawTabsFromMain>> | undefined

function MenuHarness(): React.JSX.Element {
  const data: ScmChangesScopeMenuData = {
    scope: ALL_CHANGES_SCOPE,
    onScopeChange: () => {},
    menuOpen: true,
    onOpenChange: () => {},
    baseRef: null,
    onChangeBaseRef: () => {},
    allDetail: '1 file',
    uncommittedDetail: '1 file',
    historyContextKey: 'history-context',
    historyState: { status: 'idle' },
    graphSupported: true,
    onOpenGitGraph: () => {
      void openGitGraph(SELECTOR, undefined, FOLDER_ID, 'local')
    },
    onRetry: () => {}
  }
  return (
    <DropdownMenu open>
      <DropdownMenuTrigger asChild>
        <button type="button">menu</button>
      </DropdownMenuTrigger>
      <DropdownMenuContent>
        <ScmChangesScopeSubMenu data={data} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

beforeEach(async () => {
  store.setState(store.getInitialState(), true)
  store.setState({
    activeWorktreeId: FOLDER_ID,
    activeWorkspaceExecutionHostId: 'local',
    repos: [FOLDER_REPO],
    worktreesByRepo: { 'folder-repo': [FOLDER_WORKTREE] }
  })
  main = await drawTabsFromMain(store)
})

afterEach(async () => {
  cleanup()
  main?.close()
})

describe('Changes Scope opens the nested repository in Git Graph', () => {
  it('opens the correct repository graph tab in its folder workspace and keeps the nested compare scope', async () => {
    const scope = gitGraphScope(SELECTOR)
    expect(scope?.worktree.path).toBe('/root/work/services/api')
    expect(scope?.route).toEqual({ executionHostId: 'local', runtimeEnvironmentId: null })
    expect(scope?.target).toEqual({ kind: 'local' })

    render(<MenuHarness />)
    const trigger = screen.getByTestId('scm-changes-scope-trigger')
    trigger.focus()
    fireEvent.keyDown(trigger, { key: 'ArrowRight' })
    const submenu = await vi.waitFor(() => {
      const element = document.querySelector('[data-slot="dropdown-menu-sub-content"]')
      if (!(element instanceof HTMLElement)) {
        throw new Error('Scope submenu did not open')
      }
      return element
    })
    const graphItem = Array.from(submenu.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
      (item) => item.textContent?.includes('Older history in Git Graph')
    )
    if (!graphItem) {
      throw new Error('Missing Older history in Git Graph item')
    }
    fireEvent.pointerDown(graphItem, { button: 0, pointerType: 'mouse' })
    fireEvent.click(graphItem)
    await main?.settle()

    const graphTabId = gitGraphTabId(SELECTOR, 'local')
    await vi.waitFor(() => {
      expect(store.getState().openFiles.map((file) => file.id)).toContain(graphTabId)
    })
    const tab = store
      .getState()
      .unifiedTabsByWorktree[FOLDER_ID]?.find((entry) => entry.entityId === graphTabId)
    expect(tab).toBeTruthy()
    expect(store.getState().openFiles.find((file) => file.id === graphTabId)?.mode).toBe(
      'git-graph'
    )
    expect(store.getState().unifiedTabsByWorktree[SELECTOR] ?? []).toEqual([])
  })
})
