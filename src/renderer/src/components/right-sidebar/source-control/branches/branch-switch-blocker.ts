import type { Translate } from '@/i18n/use-translate'
import type { GitConflictOperation } from '../../../../../../shared/git/status/git-status-types'

/**
 * Why a checkout cannot switch or create a branch now. Checking out moves HEAD under a working
 * agent, and an unread, unreadable or conflicted checkout cannot be judged; `changedCount` blocks
 * only switching (a new branch carries uncommitted changes along), so Create Branch passes 0.
 */
export function branchSwitchBlocker(
  t: Translate,
  state: {
    agentWorking: boolean
    /** Replaces the generic working-agent message, e.g. naming the agent. */
    agentNotice?: string
    statusKnown: boolean
    readError: string | null | undefined
    operation: GitConflictOperation
    changedCount: number
  }
): string | null {
  if (state.agentWorking) {
    return (
      state.agentNotice ??
      t(
        'sourceControl.branchPicker.agentWorking',
        'An agent is working in this workspace. Switch branches after it finishes, or close its tab if it has stopped.'
      )
    )
  }
  if (state.readError) {
    return t(
      'sourceControl.branchPicker.statusFailed',
      "Orca couldn't read this checkout's changes. Refresh Source Control before switching."
    )
  }
  if (!state.statusKnown) {
    return t(
      'sourceControl.branchPicker.statusUnknown',
      'Read this checkout’s changes before switching.'
    )
  }
  if (state.operation !== 'unknown') {
    return t(
      'sourceControl.branchPicker.conflict',
      'Finish or abort the {{operation}} before switching branches.',
      { operation: state.operation }
    )
  }
  if (state.changedCount > 0) {
    return t(
      'sourceControl.branchPicker.dirty',
      'Commit or discard {{count}} changed files before switching branches.',
      {
        count: state.changedCount,
        defaultValue_one: 'Commit or discard {{count}} changed file before switching branches.'
      }
    )
  }
  return null
}
