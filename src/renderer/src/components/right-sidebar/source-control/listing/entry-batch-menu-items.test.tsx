// @vitest-environment happy-dom
import { useMemo, useRef } from 'react'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import type { GitStatusEntry } from '../../../../../../shared/git/status/git-status-types'
import {
  SourceControlEntryBatchActionsProvider,
  canIgnoreStatusEntry,
  entryHeadPath,
  type SourceControlEntryBatchActions
} from './entry-batch-actions'
import { SourceControlEntryMenuItems } from './entry-batch-menu-items'
import { useSourceControlSelection, type FlatEntry } from './use-selection'

const ENTRIES: FlatEntry[] = ['a.ts', 'b.ts'].map((path) => ({
  key: `unstaged:${path}`,
  area: 'unstaged',
  entry: { path, status: 'modified', area: 'unstaged' }
}))

const ENTRIES_BY_KEY = new Map(ENTRIES.map((entry) => [entry.key, entry]))

function Harness({
  stageEntries,
  onStage
}: {
  stageEntries: SourceControlEntryBatchActions['stageEntries']
  onStage: (path: string) => Promise<void>
}): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const { selectedKeys, handleSelect, handleContextMenu } = useSourceControlSelection({
    flatEntries: ENTRIES,
    flatEntriesByKey: ENTRIES_BY_KEY,
    onOpenDiff: () => {},
    containerRef
  })
  const batch = useMemo<SourceControlEntryBatchActions>(
    () => ({
      selectedEntries: ENTRIES.filter((flat) => selectedKeys.has(flat.key)).map((f) => f.entry),
      stageEntries,
      unstageEntries: async () => {},
      requestDiscardPaths: () => {},
      openAtHead: null,
      openAtHeadBlocked: null,
      addToGitignore: () => {}
    }),
    [selectedKeys, stageEntries]
  )
  return (
    <div data-source-control-worktree="" ref={containerRef}>
      <SourceControlEntryBatchActionsProvider value={batch}>
        {ENTRIES.map(({ key, entry }) => (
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
                  onOpen: () => {},
                  onStage,
                  onUnstage: async () => {},
                  onDiscard: () => {}
                }}
              />
            </ContextMenuContent>
          </ContextMenu>
        ))}
      </SourceControlEntryBatchActionsProvider>
    </div>
  )
}

afterEach(cleanup)

function clickMenuItem(name: string): void {
  const item = screen.getByRole('menuitem', { name })
  // The pointerdown lands outside the panel (the menu is portaled) before the item's click.
  fireEvent.pointerDown(item, { button: 0, pointerType: 'mouse' })
  fireEvent.click(item)
}

it('stages the whole selection even though the menu click clears it first', () => {
  const stageEntries = vi.fn(async () => {})
  const onStage = vi.fn(async () => {})
  render(<Harness stageEntries={stageEntries} onStage={onStage} />)
  for (const path of ['a.ts', 'b.ts']) {
    fireEvent.click(screen.getByTestId(path), { ctrlKey: true, metaKey: true })
  }
  expect(screen.getByTestId('a.ts').dataset.selected).toBe('true')
  fireEvent.contextMenu(screen.getByTestId('b.ts'), { clientX: 10, clientY: 10 })
  clickMenuItem('Stage Changes')
  expect(screen.getByTestId('a.ts').dataset.selected).toBeUndefined()
  expect(stageEntries).toHaveBeenCalledWith([ENTRIES[0].entry, ENTRIES[1].entry])
  expect(onStage).not.toHaveBeenCalled()
})

it('acts on the clicked row alone when it is outside the selection', () => {
  const stageEntries = vi.fn(async () => {})
  const onStage = vi.fn(async () => {})
  render(<Harness stageEntries={stageEntries} onStage={onStage} />)
  fireEvent.click(screen.getByTestId('a.ts'), { ctrlKey: true, metaKey: true })
  fireEvent.contextMenu(screen.getByTestId('b.ts'), { clientX: 10, clientY: 10 })
  clickMenuItem('Stage Changes')
  expect(onStage).toHaveBeenCalledWith('b.ts')
  expect(stageEntries).not.toHaveBeenCalled()
})

it('keeps submodule files and copies away from HEAD reads and the parent .gitignore', () => {
  const inner: GitStatusEntry = {
    path: 'sub/x.ts',
    status: 'modified',
    area: 'unstaged',
    submoduleRoot: 'sub'
  }
  expect(entryHeadPath(inner)).toBeNull()
  expect(entryHeadPath({ path: 'c.ts', status: 'copied', area: 'staged', oldPath: 'a.ts' })).toBe(
    null
  )
  expect(entryHeadPath({ path: 'n.ts', status: 'renamed', area: 'staged', oldPath: 'o.ts' })).toBe(
    'o.ts'
  )
  expect(canIgnoreStatusEntry({ ...inner, status: 'untracked', area: 'untracked' })).toBe(false)
  expect(canIgnoreStatusEntry({ path: 'u.ts', status: 'untracked', area: 'untracked' })).toBe(true)
})
