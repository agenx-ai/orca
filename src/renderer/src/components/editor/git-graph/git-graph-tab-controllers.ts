import { openGitGraph } from '@/lib/source-control/graph/git-graph-tab'
import type { ExecutionHostId } from '../../../../../shared/execution-host/execution-host'
import { writeGitGraphFilter } from './git-graph-filter-state'
import { GitGraphHistoryController } from './git-graph-history-controller'
import {
  disposeRegisteredGitGraphHistory,
  registerGitGraphHistoryDisposer
} from './git-graph-disposer-registry'

const controllers = new Map<string, GitGraphHistoryController>()
export function gitGraphHistoryForTab(
  worktreeId: string,
  tabId: string
): GitGraphHistoryController {
  let controller = controllers.get(tabId)
  if (!controller) {
    controller = new GitGraphHistoryController(worktreeId, tabId)
    const created = controller
    controllers.set(tabId, created)
    registerGitGraphHistoryDisposer(tabId, () => {
      if (controllers.get(tabId) === created) {
        controllers.delete(tabId)
      }
      created.dispose()
    })
  }
  return controller
}

export async function openGitGraphCommit(
  worktreeId: string,
  executionHostId: ExecutionHostId,
  commitId: string
): Promise<void> {
  const tabId = await openGitGraph(worktreeId, undefined, undefined, executionHostId)
  if (!tabId) {
    return
  }
  const controller = gitGraphHistoryForTab(worktreeId, tabId)
  // The editor view may not have mounted yet, but the reveal needs its history request.
  const detach = controller.attach()
  try {
    const reveal = controller.reveal(commitId)
    const stillCurrent = controller.captureActionView()
    if ((await reveal) === -1 && stillCurrent()) {
      // A detached worktree or a filtered graph may not include this commit in its history.
      writeGitGraphFilter(worktreeId, executionHostId, 'all')
      await controller.reveal(commitId)
    }
  } finally {
    detach()
  }
}

export function disposeGitGraphHistory(tabId: string): void {
  disposeRegisteredGitGraphHistory(tabId)
}

export function setGitGraphViewport(
  controller: GitGraphHistoryController,
  field: 'scrollOffset' | 'graphWidth',
  value: number
): void {
  controller[field] = value
}

export function getGitGraphViewport(
  controller: GitGraphHistoryController,
  field: 'scrollOffset' | 'graphWidth'
): number {
  return controller[field]
}
