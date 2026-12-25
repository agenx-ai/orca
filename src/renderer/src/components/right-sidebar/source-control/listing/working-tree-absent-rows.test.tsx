// @vitest-environment happy-dom
import { useMemo, useRef } from 'react'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ContextMenu, ContextMenuContent, ContextMenuTrigger } from '@/components/ui/context-menu'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { GitStatusEntry } from '../../../../../../shared/git/status/git-status-types'
import type { GitBranchChangeEntry } from '../../../../../../shared/git/diff/git-diff-compare-types'
import { BranchEntryRow } from './branch-entry-row'
import {
  SourceControlEntryBatchActionsProvider,
  type SourceControlEntryBatchActions
} from './entry-batch-actions'
import { SourceControlEntryMenuItems } from './entry-batch-menu-items'
import { UncommittedEntryRow } from './uncommitted-entry-row'
import { useSourceControlSelection, type FlatEntry } from './use-selection'
import { getWorkingTreeAbsentPaths } from './working-tree-absent-paths'

vi.mock('@/i18n/i18n', () => ({
  i18n: { language: 'en' },
  getIntlLocale: () => 'en-US',
  translate: (_key: string, fallback: string) => fallback
}))
vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string) => fallback,
  useIntlLocale: () => 'en-US'
}))

const ENTRIES: GitStatusEntry[] = [
  { path: 'page.html', status: 'modified', area: 'staged' },
  { path: 'page.html', status: 'deleted', area: 'unstaged' }
]
const STAGED = ENTRIES[0]
const BRANCH_ENTRY: GitBranchChangeEntry = {
  path: 'page.html',
  status: 'modified',
  added: 1,
  removed: 0
}
const NOOP = (): void => {}
const NOOP_ASYNC = async (): Promise<void> => {}

const PRESENT_ENTRY: GitStatusEntry = { path: 'present.ts', status: 'modified', area: 'staged' }
const ABSENT_ENTRY: GitStatusEntry = { path: 'absent.ts', status: 'modified', area: 'staged' }
const ABSENT_DELETE: GitStatusEntry = { path: 'absent.ts', status: 'deleted', area: 'unstaged' }
const MIXED_FLAT_ENTRIES: FlatEntry[] = [
  { key: 'staged:present.ts', area: 'staged', entry: PRESENT_ENTRY },
  { key: 'staged:absent.ts', area: 'staged', entry: ABSENT_ENTRY },
  { key: 'unstaged:absent.ts', area: 'unstaged', entry: ABSENT_DELETE }
]

const MIXED_FLAT_ENTRIES_BY_KEY = new Map(MIXED_FLAT_ENTRIES.map((entry) => [entry.key, entry]))

function MixedSelectionHarness({
  onOpenFile
}: {
  onOpenFile: (entry: GitStatusEntry) => void
}): React.JSX.Element {
  const containerRef = useRef<HTMLDivElement>(null)
  const { selectedKeys, handleSelect, handleContextMenu } = useSourceControlSelection({
    flatEntries: MIXED_FLAT_ENTRIES,
    flatEntriesByKey: MIXED_FLAT_ENTRIES_BY_KEY,
    onOpenDiff: NOOP,
    containerRef
  })
  const workingTreeAbsentPaths = useMemo(
    () => getWorkingTreeAbsentPaths(MIXED_FLAT_ENTRIES.map((flat) => flat.entry)),
    []
  )
  const batch = useMemo<SourceControlEntryBatchActions>(
    () => ({
      selectedEntries: MIXED_FLAT_ENTRIES.filter((flat) => selectedKeys.has(flat.key)).map(
        (flat) => flat.entry
      ),
      workingTreeAbsentPaths,
      stageEntries: NOOP_ASYNC,
      unstageEntries: NOOP_ASYNC,
      requestDiscardPaths: NOOP,
      openAtHead: null,
      openAtHeadBlocked: null,
      addToGitignore: NOOP
    }),
    [selectedKeys, workingTreeAbsentPaths]
  )
  return (
    <div data-source-control-worktree="" ref={containerRef}>
      <SourceControlEntryBatchActionsProvider value={batch}>
        {MIXED_FLAT_ENTRIES.map(({ key, entry }) => (
          <ContextMenu key={key} onOpenChange={(open) => open && handleContextMenu(key)}>
            <ContextMenuTrigger asChild>
              <div
                data-testid={key}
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
                  workingFileAbsent: workingTreeAbsentPaths.has(entry.path),
                  onOpen: NOOP,
                  onOpenFile: (opened) => onOpenFile(opened),
                  onStage: NOOP_ASYNC,
                  onUnstage: NOOP_ASYNC,
                  onDiscard: NOOP
                }}
              />
            </ContextMenuContent>
          </ContextMenu>
        ))}
      </SourceControlEntryBatchActionsProvider>
    </div>
  )
}

function renderStagedRow(workingFileAbsent: boolean, openDiff = vi.fn(), openFile = vi.fn()) {
  render(
    <TooltipProvider>
      <UncommittedEntryRow
        entryKey="staged:page.html"
        entry={STAGED}
        currentWorktreeId="wt"
        worktreePath="/repo"
        selected={false}
        onRevealInExplorer={NOOP}
        onOpen={openDiff}
        onOpenFile={openFile}
        onStage={NOOP_ASYNC}
        onResolveConflict={NOOP_ASYNC}
        onUnstage={NOOP_ASYNC}
        onDiscard={NOOP}
        commentCount={0}
        workingFileAbsent={workingFileAbsent}
      />
    </TooltipProvider>
  )
  return { openDiff, openFile }
}

async function clickMenuItem(name: string): Promise<void> {
  const item = await screen.findByRole('menuitem', { name })
  fireEvent.pointerDown(item, { button: 0, pointerType: 'mouse' })
  fireEvent.click(item)
}

describe('working tree deleted after a staged edit', () => {
  it('hides Open File inline and in the staged row menu while keeping Open Changes', async () => {
    const absent = getWorkingTreeAbsentPaths(ENTRIES)
    expect(absent.has('page.html')).toBe(true)
    const { openDiff, openFile } = renderStagedRow(absent.has('page.html'))

    expect(screen.queryByRole('button', { name: 'Open File' })).toBeNull()
    fireEvent.contextMenu(screen.getByTestId('source-control-entry'), {
      clientX: 10,
      clientY: 10
    })
    expect(await screen.findByRole('menuitem', { name: 'Open Changes' })).toBeTruthy()
    expect(screen.queryByRole('menuitem', { name: 'Open File' })).toBeNull()
    await clickMenuItem('Open Changes')
    expect(openDiff).toHaveBeenCalledWith(STAGED)
    expect(openFile).not.toHaveBeenCalled()
  })

  it('still offers Open File when the working copy exists', async () => {
    const { openDiff, openFile } = renderStagedRow(false)
    const button = screen.getByRole('button', { name: 'Open File' })
    fireEvent.click(button)
    expect(openFile).toHaveBeenCalledWith(STAGED, expect.anything())
    expect(openDiff).not.toHaveBeenCalled()

    fireEvent.contextMenu(screen.getByTestId('source-control-entry'), {
      clientX: 10,
      clientY: 10
    })
    expect(await screen.findByRole('menuitem', { name: 'Open File' })).toBeTruthy()
  })

  it('opens only the working files that exist in a mixed selection', async () => {
    const onOpenFile = vi.fn()
    render(<MixedSelectionHarness onOpenFile={onOpenFile} />)
    fireEvent.click(screen.getByTestId('staged:present.ts'), { ctrlKey: true, metaKey: true })
    fireEvent.click(screen.getByTestId('staged:absent.ts'), { ctrlKey: true, metaKey: true })
    expect(screen.getByTestId('staged:present.ts').dataset.selected).toBe('true')
    expect(screen.getByTestId('staged:absent.ts').dataset.selected).toBe('true')

    fireEvent.contextMenu(screen.getByTestId('staged:present.ts'), {
      clientX: 10,
      clientY: 10
    })
    expect(await screen.findByRole('menuitem', { name: 'Open File' })).toBeTruthy()
    await clickMenuItem('Open File')
    expect(onOpenFile).toHaveBeenCalledTimes(1)
    expect(onOpenFile.mock.calls[0]?.[0]).toBe(PRESENT_ENTRY)
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'Open File' })).toBeNull())

    onOpenFile.mockClear()
    // The menu pointerdown cleared the panel selection; select the mixed pair again.
    fireEvent.click(screen.getByTestId('staged:present.ts'), { ctrlKey: true, metaKey: true })
    fireEvent.click(screen.getByTestId('staged:absent.ts'), { ctrlKey: true, metaKey: true })
    expect(screen.getByTestId('staged:present.ts').dataset.selected).toBe('true')
    expect(screen.getByTestId('staged:absent.ts').dataset.selected).toBe('true')
    fireEvent.contextMenu(screen.getByTestId('staged:absent.ts'), {
      clientX: 10,
      clientY: 10
    })
    expect(await screen.findByRole('menuitem', { name: 'Open File' })).toBeTruthy()
    await clickMenuItem('Open File')
    expect(onOpenFile).toHaveBeenCalledTimes(1)
    expect(onOpenFile.mock.calls[0]?.[0]).toBe(PRESENT_ENTRY)
  })

  it('hides branch-diff working file actions but still opens the diff from View', async () => {
    const onOpen = vi.fn()
    render(
      <TooltipProvider>
        <BranchEntryRow
          entry={BRANCH_ENTRY}
          currentWorktreeId="wt"
          worktreePath="/repo"
          onRevealInExplorer={NOOP}
          onOpen={onOpen}
          commentCount={0}
          workingFileAbsent
        />
      </TooltipProvider>
    )

    expect(screen.queryByRole('button', { name: 'Open File' })).toBeNull()
    fireEvent.contextMenu(
      document.querySelector('[data-source-control-area="branch"]') ?? document.body,
      {
        clientX: 10,
        clientY: 10
      }
    )
    const view = await screen.findByRole('menuitem', { name: 'View' })
    expect(screen.queryByRole('menuitem', { name: 'Open File' })).toBeNull()
    const openIn = screen.getByRole('menuitem', { name: 'Open in' })
    expect(
      openIn.hasAttribute('data-disabled') || openIn.getAttribute('aria-disabled') === 'true'
    ).toBe(true)
    const reveal = screen.getByRole('menuitem', {
      name: /Reveal in File Manager|Open Containing Folder/
    })
    expect(
      reveal.hasAttribute('data-disabled') || reveal.getAttribute('aria-disabled') === 'true'
    ).toBe(true)

    fireEvent.pointerDown(view, { button: 0, pointerType: 'mouse' })
    fireEvent.click(view)
    expect(onOpen).toHaveBeenCalled()
  })
})

afterEach(() => {
  cleanup()
})
