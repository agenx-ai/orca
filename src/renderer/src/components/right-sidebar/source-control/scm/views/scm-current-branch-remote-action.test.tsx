// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { TooltipProvider } from '@/components/ui/tooltip'
import type { ScmRepo } from '../repos/scm-repo-types'

const mocks = vi.hoisted(() => {
  const order: string[] = []
  return { run: vi.fn(), settle: vi.fn(), order }
})
vi.mock('../repositories/repository-remote-action', () => ({
  runRepositoryRemoteAction: mocks.run
}))
vi.mock('./use-scm-view-write', () => ({ settleScmViewWrite: mocks.settle }))

import {
  TaskFolderMemberReviewContext,
  type TaskFolderMemberReviewValue
} from '../../panel/task-folder-member-review-context'
import { ScmCurrentBranchRemoteAction } from './scm-current-branch-remote-action'

const REPO: ScmRepo = {
  key: 'local::wt-member',
  origin: 'nested',
  kind: 'repository',
  scope: null,
  worktreeId: 'wt-member',
  worktreePath: '/task/member',
  executionHostId: 'local',
  connectionId: null,
  target: { kind: 'local' },
  name: 'member',
  pathLabel: 'member',
  hostLabel: null,
  parentKey: null,
  discoveryIndex: 0,
  supportsHostedReview: false,
  nested: { relativePath: 'member', displayName: 'member', depth: 1, branch: 'main' },
  initialBranch: 'main'
}

function memberReview(memberRootPath: string): TaskFolderMemberReviewValue {
  return {
    memberRootPath,
    onPanelMutation: () => void mocks.order.push('reviewed status'),
    commit: vi.fn(),
    push: vi.fn(),
    refreshAndPush: vi.fn()
  }
}

beforeEach(() => {
  mocks.order.length = 0
  mocks.settle.mockImplementation(() => mocks.order.push('refresh'))
})
afterEach(cleanup)

it.each([
  { reviewed: '/task/member', outcome: 'lands', order: ['reviewed status', 'refresh'] },
  { reviewed: '/task/member', outcome: 'fails', order: ['reviewed status', 'refresh'] },
  { reviewed: '/task/other', outcome: 'lands', order: ['refresh'] }
])(
  'moves only its own reviewed status once a pull $outcome ($reviewed)',
  async ({ reviewed, outcome, order }) => {
    mocks.run.mockImplementation(() =>
      outcome === 'lands' ? Promise.resolve() : Promise.reject(new Error('pull failed'))
    )
    const review = memberReview(reviewed)
    render(
      <TaskFolderMemberReviewContext.Provider value={review}>
        <TooltipProvider>
          <ScmCurrentBranchRemoteAction
            repo={REPO}
            action="pull"
            label="Pull"
            testId="pull"
            disabled={false}
          />
        </TooltipProvider>
      </TaskFolderMemberReviewContext.Provider>
    )

    await act(async () => fireEvent.click(screen.getByTestId('pull')))

    expect(mocks.order).toEqual(order)
  }
)
