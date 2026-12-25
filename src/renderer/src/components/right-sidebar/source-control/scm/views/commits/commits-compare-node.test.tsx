// @vitest-environment happy-dom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ScmRepo } from '../../repos/scm-repo-types'
import type { CommitsPickedRef } from './commits-ref-picker'

const mocks = vi.hoisted(() => ({ branchCompare: vi.fn(), changes: vi.fn() }))
vi.mock('@/runtime/source-control/git/runtime-git-diff-client', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getRuntimeGitBranchCompare: mocks.branchCompare,
  getRuntimeGitRefWorkingTreeChanges: mocks.changes
}))
vi.mock('./commits-ref-picker', () => ({
  CommitsRefPicker: ({
    onPick,
    children
  }: {
    onPick: (ref: CommitsPickedRef) => void
    children: React.ReactNode
  }) => (
    <>
      <button type="button" onClick={() => onPick({ id: 'refs/heads/main', name: 'main' })}>
        pick main
      </button>
      {children}
    </>
  )
}))

import { ScmViewRowSelection } from '../scm-view-row-selection'
import { CommitsCompareNode } from './commits-compare-node'

const REPO: ScmRepo = {
  key: 'local::wt-1',
  origin: 'workspace',
  kind: 'repository',
  scope: null,
  worktreeId: 'wt-1',
  worktreePath: '/repo',
  executionHostId: 'local',
  connectionId: null,
  target: { kind: 'local' },
  name: 'repo',
  pathLabel: '/repo',
  hostLabel: null,
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: false,
  nested: null,
  initialBranch: 'main'
}

function node(revision: string): React.JSX.Element {
  return (
    <TooltipProvider>
      <ScmViewRowSelection>
        <CommitsCompareNode
          repo={REPO}
          branch="topic"
          depth={0}
          refreshRevision={0}
          working={{ repo: REPO, blockedReason: null, revision, onOpenFile: vi.fn() }}
        />
      </ScmViewRowSelection>
    </TooltipProvider>
  )
}

const wakes = (): unknown[] => mocks.changes.mock.calls.map((call): unknown => call[2])

function toggle(): void {
  const row = screen.getByTestId('scm-commits-compare').querySelector('button')
  if (!row) {
    throw new Error('Missing compare row button')
  }
  fireEvent.click(row)
}

beforeEach(() => {
  mocks.branchCompare.mockReset()
  mocks.branchCompare.mockResolvedValue({ summary: { status: 'loading' }, entries: [] })
  mocks.changes.mockReset()
  mocks.changes.mockResolvedValue({ commitOid: 'c1', entries: [] })
})

afterEach(cleanup)

it('lets only opening the node start a stopped WSL distro, and retries a failed list then', async () => {
  const { rerender } = render(node('a'))
  fireEvent.click(screen.getByRole('button', { name: 'pick main' }))
  await waitFor(() => expect(wakes()).toEqual([{ wakeWslDistro: true }]))

  // The worktree changed: a background reread, refused by the stopped distro.
  mocks.changes.mockRejectedValueOnce(new Error("WSL distro 'Ubuntu' is not running."))
  rerender(node('b'))
  expect(await screen.findByText("WSL distro 'Ubuntu' is not running.")).toBeTruthy()
  expect(wakes()).toEqual([{ wakeWslDistro: true }, { wakeWslDistro: false }])

  toggle()
  expect(mocks.changes).toHaveBeenCalledTimes(2)
  toggle()
  await waitFor(() => expect(wakes().slice(2)).toEqual([{ wakeWslDistro: true }]))
  await waitFor(() => expect(screen.queryByText("WSL distro 'Ubuntu' is not running.")).toBeNull())

  // Opening again with a list already shown reads nothing and leaves later rereads passive.
  toggle()
  toggle()
  expect(mocks.changes).toHaveBeenCalledTimes(3)
  rerender(node('c'))
  await waitFor(() => expect(wakes().slice(3)).toEqual([{ wakeWslDistro: false }]))
})
