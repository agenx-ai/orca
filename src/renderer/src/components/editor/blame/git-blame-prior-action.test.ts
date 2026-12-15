import { describe, expect, it, vi } from 'vitest'
import { blamePriorAction } from './git-blame-prior-action'
import type { GitHistoryItem } from '../../../../../shared/git/history/git-history-types'
import type { LineBlame } from './git-blame-line-store'

vi.mock('@/store/index', () => ({
  useAppStore: {
    getState: () => ({ runtimeEnvironments: [{ id: 'server', name: 'Build box' }] })
  }
}))

const remote = {
  target: { kind: 'environment' as const, environmentId: 'server' },
  worktreeId: 'repo::/work/wt',
  worktreePath: '/work/wt'
}

function line(previous?: { oid: string; path: string }): Extract<LineBlame, { kind: 'commit' }> {
  return {
    kind: 'commit',
    commit: { oid: 'c'.repeat(40), author: 'A', authorEmail: 'a@x', authorTime: 0, summary: 's' },
    origin: { originalLine: 3, originalPath: 'src/a.ts', previous }
  }
}

function commit(parentIds: string[]): GitHistoryItem {
  return { id: 'c'.repeat(40), parentIds, subject: 's', message: 's' }
}

describe('blamePriorAction', () => {
  it('is enabled for a line with a previous revision on a host that blames revisions', () => {
    const previous = { oid: 'p'.repeat(40), path: 'src/old.ts' }
    expect(blamePriorAction(remote, line(previous), commit(['p'.repeat(40)]), true)).toEqual({})
  })

  it('says to update a host that cannot blame revisions, naming it', () => {
    const previous = { oid: 'p'.repeat(40), path: 'src/old.ts' }
    expect(blamePriorAction(remote, line(previous), null, false)?.disabledReason).toBe(
      'Update Orca on Build box to open blame prior to this change'
    )
  })

  it('says the host is offline rather than asking to update when the probe fails', () => {
    const previous = { oid: 'p'.repeat(40), path: 'src/old.ts' }
    expect(blamePriorAction(remote, line(previous), null, null)?.disabledReason).toBe(
      'Build box is offline'
    )
  })

  it('says a root commit has no parent', () => {
    expect(blamePriorAction(remote, line(), commit([]), true)?.disabledReason).toBe(
      'This commit has no parent'
    )
  })

  it('says the file did not exist before a commit that added it', () => {
    expect(blamePriorAction(remote, line(), commit(['p'.repeat(40)]), true)?.disabledReason).toBe(
      'The file does not exist in the previous revision'
    )
  })

  it('offers nothing outside a worktree', () => {
    expect(blamePriorAction({ ...remote, worktreeId: undefined }, line(), null, true)).toBe(
      undefined
    )
  })
})
