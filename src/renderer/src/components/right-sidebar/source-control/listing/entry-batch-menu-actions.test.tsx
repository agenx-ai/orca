// @vitest-environment happy-dom
import { useMemo, useRef } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import type { GitStatusEntry } from '../../../../../../shared/git/status/git-status-types'
import type { FlatEntry } from './use-selection'

const mocks = vi.hoisted(() => {
  const openFileRevision = vi.fn(() => 'tab-1')
  const storeState = {
    runtimeEnvironments: [],
    openFileRevision,
    repos: [],
    worktreesByRepo: {},
    folderWorkspaces: [],
    projectGroups: []
  }
  return { openFileRevision, storeState }
})

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  getIntlLocale: () => 'en-US',
  translate: (_key: string, fallback: string) => fallback
}))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback,
  useIntlLocale: () => 'en-US'
}))
vi.mock('@/store/index', () => {
  const subscribe = () => () => {}
  const useAppStore = Object.assign(
    (selector: (state: typeof mocks.storeState) => unknown) => selector(mocks.storeState),
    {
      getState: () => mocks.storeState,
      getInitialState: () => mocks.storeState,
      subscribe,
      subscribeKeys: subscribe
    }
  )
  return { useAppStore }
})
vi.mock('@/store', () => {
  const subscribe = () => () => {}
  const useAppStore = Object.assign(
    (selector: (state: typeof mocks.storeState) => unknown) => selector(mocks.storeState),
    {
      getState: () => mocks.storeState,
      getInitialState: () => mocks.storeState,
      subscribe,
      subscribeKeys: subscribe
    }
  )
  return { useAppStore }
})
vi.mock('../folder/use-runtime-target-capability', () => ({
  useRuntimeTargetCapability: () => true
}))

import {
  canIgnoreStatusEntry,
  entryHeadPath,
  SourceControlEntryBatchActionsProvider,
  type SourceControlEntryBatchActions,
  useSourceControlEntryBatchActionsValue
} from './entry-batch-actions'
import { SourceControlEntryMenuItems } from './entry-batch-menu-items'
import { useSourceControlSelection } from './use-selection'

const NOOP = (): void => {}
const NOOP_ASYNC = async (): Promise<void> => {}

async function clickMenuItem(name: string): Promise<void> {
  const item = await screen.findByRole('menuitem', { name })
  // The pointerdown lands outside the panel (the menu is portaled) before the item's click.
  fireEvent.pointerDown(item, { button: 0, pointerType: 'mouse' })
  fireEvent.click(item)
}

function HeadHarness(): React.JSX.Element {
  const entry: GitStatusEntry = { path: 'docs/page.html', status: 'modified', area: 'unstaged' }
  const batch = useSourceControlEntryBatchActionsValue({
    selectedEntries: [entry],
    stageEntries: NOOP_ASYNC,
    unstageEntries: NOOP_ASYNC,
    requestDiscardPaths: NOOP,
    activeRepoTarget: { kind: 'local' },
    activeWorktreeId: 'wt',
    worktreePath: '/repo',
    head: 'head-1',
    refreshActiveGitStatusAfterMutation: NOOP_ASYNC
  })
  return (
    <SourceControlEntryBatchActionsProvider value={batch}>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <button type="button" data-testid="row">
            page.html
          </button>
        </ContextMenuTrigger>
        <ContextMenuContent>
          <SourceControlEntryMenuItems
            target={{
              entry,
              selected: false,
              onOpen: NOOP,
              onOpenFile: NOOP,
              onStage: NOOP_ASYNC,
              onUnstage: NOOP_ASYNC,
              onDiscard: NOOP
            }}
          />
        </ContextMenuContent>
      </ContextMenu>
    </SourceControlEntryBatchActionsProvider>
  )
}

beforeEach(() => {
  mocks.openFileRevision.mockClear()
})

afterEach(cleanup)

describe('Changes file menu HEAD tab and locked selection actions', () => {
  it('opens the HEAD revision tab from the menu', async () => {
    render(<HeadHarness />)
    fireEvent.contextMenu(screen.getByTestId('row'), { clientX: 10, clientY: 10 })
    await clickMenuItem('Open File (HEAD)')
    expect(mocks.openFileRevision).toHaveBeenCalledWith(
      'wt',
      '/repo/docs/page.html',
      'docs/page.html',
      expect.objectContaining({
        oid: 'head-1',
        path: 'docs/page.html',
        git: expect.objectContaining({
          target: { kind: 'local' },
          worktreeId: 'wt',
          worktreePath: '/repo'
        })
      }),
      expect.any(String),
      expect.objectContaining({ placementWorkspaceId: undefined })
    )
  })

  it.each([
    ['Unstage Changes', 'staged', 'unstage'],
    ['Discard Changes', 'unstaged', 'discard']
  ] as const)(
    'applies %s to the selection locked when the menu opened',
    async (itemName, area, action) => {
      const entries: FlatEntry[] = ['a.ts', 'b.ts'].map((path) => ({
        key: `${area}:${path}`,
        area,
        entry: { path, status: 'modified', area }
      }))
      const entriesByKey = new Map(entries.map((entry) => [entry.key, entry]))
      const unstageEntries = vi.fn(async () => {})
      const requestDiscardPaths = vi.fn()
      const onUnstage = vi.fn(async () => {})
      const onDiscard = vi.fn()

      function Harness(): React.JSX.Element {
        const containerRef = useRef<HTMLDivElement>(null)
        const { selectedKeys, handleSelect, handleContextMenu } = useSourceControlSelection({
          flatEntries: entries,
          flatEntriesByKey: entriesByKey,
          onOpenDiff: NOOP,
          containerRef
        })
        const batch = useMemo<SourceControlEntryBatchActions>(
          () => ({
            selectedEntries: entries
              .filter((flat) => selectedKeys.has(flat.key))
              .map((flat) => flat.entry),
            stageEntries: NOOP_ASYNC,
            unstageEntries,
            requestDiscardPaths,
            openAtHead: null,
            openAtHeadBlocked: null,
            addToGitignore: NOOP
          }),
          [selectedKeys]
        )
        return (
          <div data-source-control-worktree="" ref={containerRef}>
            <SourceControlEntryBatchActionsProvider value={batch}>
              {entries.map(({ key, entry }) => (
                <ContextMenu key={key} onOpenChange={(open) => open && handleContextMenu(key)}>
                  <ContextMenuTrigger asChild>
                    <div
                      data-testid={entry.path}
                      data-selected={selectedKeys.has(key) || undefined}
                      onClick={(event) => handleSelect(event, key, entry)}
                    >
                      {entry.path}
                    </div>
                  </ContextMenuTrigger>
                  <ContextMenuContent>
                    <SourceControlEntryMenuItems
                      target={{
                        entry,
                        selected: selectedKeys.has(key),
                        onOpen: NOOP,
                        onStage: NOOP_ASYNC,
                        onUnstage,
                        onDiscard
                      }}
                    />
                  </ContextMenuContent>
                </ContextMenu>
              ))}
            </SourceControlEntryBatchActionsProvider>
          </div>
        )
      }

      render(<Harness />)
      fireEvent.click(screen.getByTestId('a.ts'), { ctrlKey: true, metaKey: true })
      fireEvent.click(screen.getByTestId('b.ts'), { ctrlKey: true, metaKey: true })
      expect(screen.getByTestId('a.ts').dataset.selected).toBe('true')
      expect(screen.getByTestId('b.ts').dataset.selected).toBe('true')

      fireEvent.contextMenu(screen.getByTestId('b.ts'), { clientX: 10, clientY: 10 })
      const item = screen.getByRole('menuitem', { name: itemName })
      expect(item.hasAttribute('data-disabled')).toBe(false)
      expect(item.getAttribute('aria-disabled')).not.toBe('true')
      fireEvent.pointerDown(item, { button: 0, pointerType: 'mouse' })
      fireEvent.click(item)
      expect(screen.getByTestId('a.ts').dataset.selected).toBeUndefined()
      expect(screen.getByTestId('b.ts').dataset.selected).toBeUndefined()
      if (action === 'unstage') {
        expect(onUnstage).not.toHaveBeenCalled()
        expect(unstageEntries).toHaveBeenCalledWith(entries.map((entry) => entry.entry))
      } else {
        expect(requestDiscardPaths).toHaveBeenCalledWith('unstaged', ['a.ts', 'b.ts'])
        expect(onDiscard).not.toHaveBeenCalled()
      }
    }
  )
})

// Keep the exported helper coverage close to the menu's availability checks.
it('recognizes HEAD paths and ignore eligibility outside submodules', () => {
  expect(entryHeadPath({ path: 'a.ts', status: 'modified', area: 'unstaged' })).toBe('a.ts')
  expect(canIgnoreStatusEntry({ path: 'a.ts', status: 'untracked', area: 'untracked' })).toBe(true)
})
