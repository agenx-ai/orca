// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { GitBranchChangeEntry } from '../../../../../../../../shared/git/diff/git-diff-compare-types'
import type { GitHistoryItem } from '../../../../../../../../shared/git/history/git-history-types'
import type { GitStashEntry } from '../../../../../../../../shared/git/stash/git-stash'
import type { CommitNodeActions } from '../commits/commit-node-menu'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { ScmViewRowSelection } from '../scm-view-row-selection'
import { StashNode } from './stash-node'
import { stashHistoryItem } from './stash-rows'
import type { StashActions } from './use-stash-actions'

vi.mock('@/i18n/use-translate', () => ({
  useTranslate: () => (_key: string, fallback: string, params?: Record<string, unknown>) => {
    if (!params) {
      return fallback
    }
    return Object.entries(params).reduce(
      (text, [name, value]) => text.replace(`{{${name}}}`, String(value)),
      fallback
    )
  },
  useIntlLocale: () => 'en-US'
}))

const repo: ScmRepo = {
  key: 'local::nested:stash-menu',
  origin: 'nested',
  kind: 'repository',
  scope: null,
  worktreeId: 'nested:stash-menu',
  worktreePath: '/workspace/stash-menu',
  executionHostId: 'local',
  connectionId: null,
  target: { kind: 'local' },
  name: 'stash-menu',
  pathLabel: 'stash-menu',
  hostLabel: null,
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: false,
  nested: null,
  initialBranch: 'main'
}

const entry: GitStashEntry = {
  index: 1,
  selector: 'stash@{1}',
  commit: 'stash-commit',
  untrackedCommit: 'untracked-commit',
  message: 'On main: picked stash',
  branch: 'main',
  date: null
}

function makeActions(overrides: Partial<StashActions> = {}): StashActions {
  return {
    busy: false,
    blocked: null,
    dialog: null,
    apply: vi.fn(),
    pendingDrop: null,
    requestDrop: vi.fn(),
    cancelDrop: vi.fn(),
    drop: vi.fn(),
    create: vi.fn(async () => true),
    createStaged: vi.fn(async () => true),
    dropAll: vi.fn(),
    ...overrides
  }
}

function makeCommitActions(
  options: {
    tracked?: GitBranchChangeEntry[]
    untracked?: GitBranchChangeEntry[]
    opened?: string[]
  } = {}
): CommitNodeActions {
  return {
    loadCommitFiles: vi.fn(async (item: GitHistoryItem) =>
      item.id === entry.commit ? (options.tracked ?? []) : (options.untracked ?? [])
    ),
    openHistoryCommitDiff: vi.fn(async (item: GitHistoryItem) => {
      options.opened?.push(item.id)
    }),
    openCommitFile: vi.fn(),
    handleCommitAction: vi.fn()
  }
}

function renderStash(
  actions: StashActions,
  commitActions: CommitNodeActions,
  stashEntry: GitStashEntry = entry
): GitHistoryItem {
  const item = stashHistoryItem(stashEntry)
  render(
    <TooltipProvider>
      <ScmViewRowSelection>
        <StashNode
          repo={repo}
          entry={stashEntry}
          item={item}
          depth={0}
          expanded={false}
          files={undefined}
          loadedAt={0}
          actions={actions}
          commitActions={commitActions}
          onToggle={vi.fn()}
          onOpenFile={vi.fn()}
          revisionOf={() => ({ oid: stashEntry.commit, label: stashEntry.selector })}
        />
      </ScmViewRowSelection>
    </TooltipProvider>
  )
  return item
}

function revealRowActions(): void {
  const main = screen.getByTestId('scm-stash-row').querySelector(':scope > button')
  if (!main) {
    throw new Error('Missing stash row button')
  }
  fireEvent.click(main)
}

afterEach(() => {
  cleanup()
})

describe('StashNode inline and row-menu actions', () => {
  it('offers inline Pop next to Apply and Drop and sends the row entry to each action', () => {
    const actions = makeActions()
    renderStash(actions, makeCommitActions())
    revealRowActions()

    fireEvent.click(screen.getByTestId('scm-stash-apply'))
    expect(actions.apply).toHaveBeenLastCalledWith(entry, false)
    fireEvent.click(screen.getByTestId('scm-stash-pop'))
    expect(actions.apply).toHaveBeenLastCalledWith(entry, true)
    fireEvent.click(screen.getByTestId('scm-stash-drop'))
    expect(actions.requestDrop).toHaveBeenCalledWith(entry)
  })

  it('disables inline Pop with the write gate reason', () => {
    const actions = makeActions({ blocked: 'The host is disconnected.' })
    renderStash(actions, makeCommitActions())
    revealRowActions()

    const pop = screen.getByTestId('scm-stash-pop')
    expect(pop).toHaveProperty('disabled', true)
    expect(pop.getAttribute('aria-label')).toBe('Pop Stash. The host is disconnected.')
    fireEvent.click(pop)
    expect(actions.apply).not.toHaveBeenCalled()
  })

  it('runs Apply, Pop and Drop from the row menu on the right-clicked stash', () => {
    const actions = makeActions()
    renderStash(actions, makeCommitActions())
    const row = screen.getByTestId('scm-stash-row')

    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Apply Stash' }))
    expect(actions.apply).toHaveBeenLastCalledWith(entry, false)

    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Pop Stash' }))
    expect(actions.apply).toHaveBeenLastCalledWith(entry, true)

    fireEvent.contextMenu(row)
    fireEvent.click(screen.getByRole('menuitem', { name: 'Drop Stash...' }))
    expect(actions.requestDrop).toHaveBeenCalledWith(entry)
  })

  it('opens both tracked and untracked file diffs from the row menu Open Changes', async () => {
    const opened: string[] = []
    const commitActions = makeCommitActions({
      tracked: [{ path: 'tracked.txt', status: 'modified', added: 1, removed: 0 }],
      untracked: [{ path: 'untracked.txt', status: 'added', added: 1, removed: 0 }],
      opened
    })
    const item = renderStash(makeActions(), commitActions)

    fireEvent.contextMenu(screen.getByTestId('scm-stash-row'))
    fireEvent.click(screen.getByRole('menuitem', { name: 'Open Changes' }))

    await waitFor(() => expect(opened).toEqual([entry.commit, 'untracked-commit']))
    expect(commitActions.loadCommitFiles).toHaveBeenCalledWith(item)
    expect(commitActions.openHistoryCommitDiff).toHaveBeenCalledTimes(2)
    expect(commitActions.openHistoryCommitDiff).toHaveBeenNthCalledWith(1, item)
    expect(commitActions.openHistoryCommitDiff).toHaveBeenNthCalledWith(2, {
      ...item,
      id: 'untracked-commit'
    })
  })
})
