import { describe, expect, it, vi } from 'vitest'
import {
  folderWorkspaceKey,
  worktreeWorkspaceKey
} from '../../../../../shared/workspace/identity/workspace-scope'
import { personWorkspaceKey } from '../../../../../shared/workspace/identity/person-workspace-key'
import type {
  ActiveRightSidebarTab,
  RightSidebarTab
} from '../../../../../shared/ui-chrome/ui-chrome-types'
import { hydrateStartupSessionStores } from '@/app-shell/startup/startup-session-stores'
import { useAppStore } from '@/store/index'
import { createTestStore, seedStore } from '../../testing/app-store-test-fixture'
import { makeWorktree } from '../worktrees/worktree.test-fixture'
import { createUIStore, makePersistedUI } from '../ui/ui-slice-test-harness'
import {
  capturePersistedUIWriteBaseline,
  diffPersistedUIWriteFields,
  persistedUIWriteFieldsToWireUpdate
} from '../ui/persisted-ui-write-baseline'

const wtA = makeWorktree({ id: 'repo-a::/repo-a/a', repoId: 'repo-a', path: '/repo-a/a' })
const wtB = makeWorktree({ id: 'repo-b::/repo-b/b', repoId: 'repo-b', path: '/repo-b/b' })

function createWorktreeStore() {
  const store = createTestStore()
  seedStore(store, {
    worktreesByRepo: { 'repo-a': [wtA], 'repo-b': [wtB] },
    activeWorktreeId: wtA.id,
    activeWorkspaceKey: worktreeWorkspaceKey(wtA.id),
    rightSidebarTab: 'explorer',
    rightSidebarTabByWorktree: {}
  })
  return store
}

describe('per-worktree right sidebar tab memory', () => {
  it('restores each workspace tab when switching back and forth', () => {
    const store = createWorktreeStore()
    store.getState().setRightSidebarTab('source-control')
    expect(store.getState().rightSidebarTabByWorktree[wtA.id]).toBe('source-control')

    store.getState().setActiveWorktree(wtB.id)
    // Missing entry keeps the current workspace tab.
    expect(store.getState().rightSidebarTab).toBe('source-control')

    store.getState().setRightSidebarTab('explorer')
    expect(store.getState().rightSidebarTabByWorktree).toEqual({
      [wtA.id]: 'source-control',
      [wtB.id]: 'explorer'
    })

    store.getState().setActiveWorktree(wtA.id)
    expect(store.getState().rightSidebarTab).toBe('source-control')
    store.getState().setActiveWorktree(wtB.id)
    expect(store.getState().rightSidebarTab).toBe('explorer')
  })

  it('saves the workspace tab behind a bot page and never restores a bot tab', () => {
    const store = createWorktreeStore()
    store.setState({
      rightSidebarTab: 'bot-activity',
      rightSidebarTabBeforeBots: 'source-control'
    })
    store.getState().setActiveWorktree(wtB.id)
    expect(store.getState().rightSidebarTab).toBe('source-control')
    expect(store.getState().rightSidebarTabByWorktree[wtA.id]).toBe('source-control')
    expect(store.getState().rightSidebarTabBeforeBots).toBeNull()

    store.setState({ rightSidebarTab: 'bot-connectors', rightSidebarTabBeforeBots: null })
    store.getState().setActiveWorktree(wtA.id)
    expect(store.getState().rightSidebarTab).toBe('source-control')
  })

  it('does not record bot tabs and keeps the map untouched on same-worktree activation', () => {
    const store = createWorktreeStore()
    const map = { [wtA.id]: 'explorer' as const }
    store.setState({ rightSidebarTab: 'source-control', rightSidebarTabByWorktree: map })
    store.getState().setActiveWorktree(wtA.id)
    expect(store.getState().rightSidebarTabByWorktree).toBe(map)
    expect(store.getState().rightSidebarTab).toBe('source-control')

    store.getState().setRightSidebarTab('bot-activity')
    expect(store.getState().rightSidebarTabByWorktree).toBe(map)
  })

  it('records tabs opened by sidebar actions for the active or revealed workspace', () => {
    const store = createWorktreeStore()
    store.getState().showRightSidebarSearch({ query: 'cart' })
    expect(store.getState().rightSidebarTabByWorktree[wtA.id]).toBe('explorer')

    store.getState().showAiVaultSearch()
    expect(store.getState().rightSidebarTabByWorktree[wtA.id]).toBe('vault')

    store.getState().showRightSidebarFiles()
    expect(store.getState().rightSidebarTabByWorktree[wtA.id]).toBe('explorer')

    store.getState().revealInExplorer(wtB.id, '/repo-b/b/file.ts')
    expect(store.getState().rightSidebarTabByWorktree[wtB.id]).toBe('explorer')
  })

  it('leaves the map untouched when sidebar actions run on a bot page', () => {
    const store = createWorktreeStore()
    const map = { [wtA.id]: 'source-control' as const, [wtB.id]: 'ports' as const }
    store.setState({
      rightSidebarTab: 'bot-activity',
      rightSidebarTabBeforeBots: 'source-control',
      rightSidebarTabByWorktree: map
    })

    store.getState().showRightSidebarSearch({ query: 'cart' })
    expect(store.getState().rightSidebarTabByWorktree).toBe(map)
    expect(store.getState().rightSidebarTab).toBe('explorer')
    expect(store.getState().fileSearchStateByWorktree[wtA.id]?.query).toBe('cart')

    store.getState().showAiVaultSearch()
    expect(store.getState().rightSidebarTabByWorktree).toBe(map)
    expect(store.getState().rightSidebarTab).toBe('vault')
    expect(store.getState().aiVaultSearchFocusRequested).toBe(true)

    store.getState().showRightSidebarFiles()
    expect(store.getState().rightSidebarTabByWorktree).toBe(map)
    expect(store.getState().rightSidebarTab).toBe('explorer')

    store.getState().revealInExplorer(wtB.id, '/repo-b/b/file.ts')
    expect(store.getState().rightSidebarTabByWorktree).toBe(map)
    expect(store.getState().pendingExplorerReveal?.filePath).toBe('/repo-b/b/file.ts')
  })

  it('restores the active worktree tab after session hydration', () => {
    const store = createWorktreeStore()
    store.setState({
      rightSidebarTab: 'explorer',
      rightSidebarTabBeforeBots: null,
      rightSidebarTabByWorktree: { [wtA.id]: 'source-control' }
    })
    store.getState().restoreRightSidebarTabForActiveWorktree()
    expect(store.getState().rightSidebarTab).toBe('source-control')

    store.setState({ activeWorktreeId: wtB.id, rightSidebarTab: 'explorer' })
    store.getState().restoreRightSidebarTabForActiveWorktree()
    expect(store.getState().rightSidebarTab).toBe('explorer')

    store.setState({
      activeWorktreeId: wtA.id,
      rightSidebarTab: 'bot-activity',
      rightSidebarTabBeforeBots: 'explorer'
    })
    store.getState().restoreRightSidebarTabForActiveWorktree()
    expect(store.getState().rightSidebarTab).toBe('bot-activity')
  })

  it('applies the active worktree tab during startup session hydration', () => {
    const globalState = useAppStore.getState()
    vi.stubGlobal('window', { api: {} })
    try {
      useAppStore.setState({
        activeWorktreeId: null,
        rightSidebarTab: 'explorer',
        rightSidebarTabBeforeBots: null,
        rightSidebarTabByWorktree: { [wtA.id]: 'source-control' },
        wslMovedProjects: []
      })
      const hydrateWorkspaceSession = vi.fn(() => {
        useAppStore.setState({ activeWorktreeId: wtA.id })
      })
      hydrateStartupSessionStores(
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: hydration calls only these four session actions.
        {
          hydrateWorkspaceSession,
          hydrateTabsSession: vi.fn(),
          hydrateEditorSession: vi.fn(),
          hydrateBrowserSession: vi.fn()
        } as unknown as Parameters<typeof hydrateStartupSessionStores>[0],
        // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: hydration tolerates the omitted host baselines.
        {
          session: { activeWorktreeId: wtA.id },
          runtimeHostIdByWorkspaceSessionKey: {},
          contestedHostWorkspaceSessions: {},
          contestedPrimaryHostBySessionKey: {},
          hydratedRuntimeSessionHostIds: []
        } as unknown as Parameters<typeof hydrateStartupSessionStores>[1],
        {
          startHydratedWorkspaceLayoutStreams: vi.fn()
        }
      )
      expect(hydrateWorkspaceSession).toHaveBeenCalled()
      expect(useAppStore.getState().rightSidebarTab).toBe('source-control')
    } finally {
      useAppStore.setState(globalState, true)
      vi.unstubAllGlobals()
    }
  })

  it('shares the saved tab key between a person workspace and its Home folder', () => {
    const homeFolderKey = folderWorkspaceKey('home-1')
    const personKey = personWorkspaceKey({
      folderWorkspaceId: 'home-1',
      botId: 'bot-1',
      accountId: 'teammate-1'
    })
    const store = createWorktreeStore()
    store.setState({
      activeWorktreeId: personKey,
      rightSidebarTab: 'explorer',
      rightSidebarTabByWorktree: {}
    })
    store.getState().setRightSidebarTab('source-control')
    expect(store.getState().rightSidebarTabByWorktree).toEqual({
      [homeFolderKey]: 'source-control'
    })

    store.setState({
      activeWorktreeId: homeFolderKey,
      rightSidebarTab: 'explorer'
    })
    store.getState().restoreRightSidebarTabForActiveWorktree()
    expect(store.getState().rightSidebarTab).toBe('source-control')

    store.setState({ activeWorktreeId: personKey, rightSidebarTab: 'explorer' })
    store.getState().restoreRightSidebarTabForActiveWorktree()
    expect(store.getState().rightSidebarTab).toBe('source-control')
  })

  it('saves the current tab when the active worktree is cleared', () => {
    const store = createWorktreeStore()
    store.setState({
      activeWorktreeId: wtA.id,
      rightSidebarTab: 'source-control',
      rightSidebarTabByWorktree: {},
      rightSidebarTabBeforeBots: null
    })
    store.getState().setActiveWorktree(null)
    expect(store.getState().activeWorktreeId).toBeNull()
    expect(store.getState().rightSidebarTabByWorktree).toEqual({
      [wtA.id]: 'source-control'
    })

    store.getState().setActiveWorktree(wtA.id)
    expect(store.getState().rightSidebarTab).toBe('source-control')

    const map = store.getState().rightSidebarTabByWorktree
    store.getState().setActiveWorktree(null)
    expect(store.getState().rightSidebarTabByWorktree).toBe(map)
  })

  it('restores the workspace tab when clearing the active worktree from a bot page', () => {
    const store = createWorktreeStore()
    store.setState({
      activeWorktreeId: wtA.id,
      rightSidebarTab: 'bot-activity',
      rightSidebarTabBeforeBots: 'source-control',
      rightSidebarTabByWorktree: {}
    })
    store.getState().setActiveWorktree(null)
    expect(store.getState().activeWorktreeId).toBeNull()
    expect(store.getState().rightSidebarTab).toBe('source-control')
    expect(store.getState().rightSidebarTabBeforeBots).toBeNull()
    expect(store.getState().rightSidebarTabByWorktree).toEqual({
      [wtA.id]: 'source-control'
    })
  })

  it('hydrates a sanitized map and persists it through the write baseline', () => {
    vi.stubGlobal('window', { api: { ui: { set: vi.fn().mockResolvedValue(undefined) } } })
    try {
      const dirty: Record<string, RightSidebarTab> = JSON.parse(
        '{"__proto__":"explorer","constructor":"vault","prototype":"ports","":"explorer","wt-a":"source-control","wt-b":"search","wt-c":"bot-activity","wt-d":"plugin:samples.alpha/panel","wt-e":"bogus"}'
      )
      const store = createUIStore()
      store.getState().hydratePersistedUI(makePersistedUI({ rightSidebarTabByWorktree: dirty }))
      const normalized: Record<string, ActiveRightSidebarTab> = {
        'wt-a': 'source-control',
        'wt-b': 'explorer',
        'wt-d': 'plugin:samples.alpha/panel'
      }
      expect(store.getState().rightSidebarTabByWorktree).toEqual(normalized)

      const baseline = capturePersistedUIWriteBaseline(store.getState())
      expect(baseline.rightSidebarTabByWorktree).toEqual(normalized)
      // A new map object with equal entries is not a local edit.
      store.setState({ rightSidebarTabByWorktree: { ...normalized } })
      expect(
        diffPersistedUIWriteFields(capturePersistedUIWriteBaseline(store.getState()), baseline)
      ).toEqual({})

      store.setState({ rightSidebarTabByWorktree: { ...normalized, 'wt-a': 'vault' } })
      const changed = diffPersistedUIWriteFields(
        capturePersistedUIWriteBaseline(store.getState()),
        baseline
      )
      expect(persistedUIWriteFieldsToWireUpdate(changed).rightSidebarTabByWorktree).toEqual({
        ...normalized,
        'wt-a': 'vault'
      })
    } finally {
      vi.unstubAllGlobals()
    }
  })
})
