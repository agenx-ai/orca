// @vitest-environment happy-dom
import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, expect, it } from 'vitest'
import { useAppStore } from '@/store'
import { makeVisiblePendingWorktreeCreation } from '@/lib/workspace/creation/pending-worktree-creation.test-fixture'
import type { ActivityBarItem } from './activity-bar-buttons'
import { useRightSidebarTabRouting } from './use-right-sidebar-tab-routing'

const initial = useAppStore.getState()
afterEach(() => {
  cleanup()
  useAppStore.setState(initial, true)
})

const item = (id: ActivityBarItem['id']): ActivityBarItem => ({
  id,
  title: id,
  icon: () => null,
  shortcut: ''
})
const WORKSPACE_TABS = [item('explorer'), item('ports')]
const CREATION_TABS = [item('explorer')]

function mountRouting(visibleItems: ActivityBarItem[]): (items: ActivityBarItem[]) => void {
  const { rerender } = renderHook(
    (items: ActivityBarItem[]) =>
      useRightSidebarTabRouting({
        visibleItems: items,
        activeFolderWorkspaceKey: null,
        pluginSystemEnabled: false,
        pluginFetchStatus: 'ready',
        installedPluginTabKeys: new Set(),
        isBotPage: false
      }),
    { initialProps: visibleItems }
  )
  return rerender
}

const FOLDER_TABS = [item('explorer'), item('source-control'), item('ports')]

function mountFolderRouting(activeFolderWorkspaceKey: string, isBotPage = false) {
  return renderHook(() =>
    useRightSidebarTabRouting({
      visibleItems: FOLDER_TABS,
      activeFolderWorkspaceKey,
      pluginSystemEnabled: false,
      pluginFetchStatus: 'ready',
      installedPluginTabKeys: new Set(),
      isBotPage
    })
  )
}

function setCreationShown(shown: boolean): void {
  act(() =>
    useAppStore.setState({
      activeView: 'terminal',
      pendingWorktreeCreations: { c1: makeVisiblePendingWorktreeCreation('c1') },
      activePendingCreationId: shown ? 'c1' : null
    })
  )
}

const published = (): string | null => useAppStore.getState().rightSidebarEffectiveTab

it('keeps the tab published before creation instead of the creation strip fallback', () => {
  useAppStore.setState({ rightSidebarTab: 'ports' })
  const rerender = mountRouting(WORKSPACE_TABS)
  expect(published()).toBe('ports')

  setCreationShown(true)
  rerender(CREATION_TABS)
  expect(published()).toBe('ports')

  setCreationShown(false)
  rerender(WORKSPACE_TABS)
  expect(published()).toBe('ports')
})

it('publishes nothing when mounted during creation, then the shown tab once it ends', () => {
  useAppStore.setState({ rightSidebarTab: 'ports' })
  setCreationShown(true)
  mountRouting(CREATION_TABS)
  expect(published()).toBeNull()

  setCreationShown(false)
  expect(published()).toBe('explorer')
})

it('prefers the persisted per-worktree folder tab over a stale remembered tab', () => {
  useAppStore.setState({
    activeWorktreeId: 'folder:ws',
    rightSidebarTab: 'explorer',
    rightSidebarTabByWorktree: {},
    rightSidebarRouteRequestId: 0
  })
  const { result, rerender } = mountFolderRouting('folder:ws')
  // Sync the module-level seen request id, then render without a pending route request.
  rerender()
  expect(result.current.effectiveTab).toBe('explorer')

  act(() => useAppStore.setState({ rightSidebarTabByWorktree: { 'folder:ws': 'source-control' } }))
  expect(result.current.effectiveTab).toBe('source-control')

  // A new route request still wins over the remembered workspace tab.
  act(() =>
    useAppStore.setState({
      rightSidebarTab: 'ports',
      rightSidebarRouteRequestId: useAppStore.getState().rightSidebarRouteRequestId + 1
    })
  )
  expect(result.current.effectiveTab).toBe('ports')
})

it('leads a bot page with its first tab instead of a persisted folder tab', () => {
  useAppStore.setState({
    activeWorktreeId: 'folder:bot',
    rightSidebarTab: 'explorer',
    rightSidebarTabByWorktree: { 'folder:bot': 'explorer' },
    rightSidebarRouteRequestId: 0
  })
  const mountBot = () =>
    renderHook(() =>
      useRightSidebarTabRouting({
        visibleItems: [item('source-control'), item('explorer')],
        activeFolderWorkspaceKey: 'folder:bot',
        pluginSystemEnabled: false,
        pluginFetchStatus: 'ready',
        installedPluginTabKeys: new Set(),
        isBotPage: true
      })
    )
  // Sync the module-level seen request id, then mount cleanly without a pending route request.
  mountBot().unmount()
  const { result } = mountBot()
  expect(result.current.effectiveTab).toBe('source-control')
})

it('does not record a bot page explorer selection in the worktree map', () => {
  const map = { 'folder:bot': 'source-control' as const }
  useAppStore.setState({
    activeWorktreeId: 'folder:bot',
    rightSidebarTab: 'bot-activity',
    rightSidebarTabBeforeBots: 'source-control',
    rightSidebarTabByWorktree: map,
    rightSidebarRouteRequestId: 0
  })
  const { result, rerender } = mountFolderRouting('folder:bot', true)
  rerender()

  act(() => result.current.selectActivityTab('explorer', false))
  expect(result.current.effectiveTab).toBe('explorer')
  expect(useAppStore.getState().rightSidebarTabByWorktree).toBe(map)

  act(() => useAppStore.getState().showRightSidebarFiles())
  expect(useAppStore.getState().rightSidebarTabByWorktree).toBe(map)
})
