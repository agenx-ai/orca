// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest'
import type { GitStatusEntry } from '../../../../../../shared/git/status/git-status-types'
import { hasLiveDiffTabStatusEntry } from './use-diff-hunk-staging'

const unstagedEntry: GitStatusEntry = {
  path: 'src/a.ts',
  status: 'modified',
  area: 'unstaged'
}

describe('hasLiveDiffTabStatusEntry', () => {
  it('treats missing status rows as absent once status is loaded and not truncated', () => {
    expect(
      hasLiveDiffTabStatusEntry({
        diffSource: 'unstaged',
        relativePath: 'src/a.ts',
        statusEntries: [unstagedEntry],
        statusTruncated: false
      })
    ).toBe(true)
    expect(
      hasLiveDiffTabStatusEntry({
        diffSource: 'unstaged',
        relativePath: 'src/a.ts',
        statusEntries: [],
        statusTruncated: false
      })
    ).toBe(false)
  })

  it('keeps hunk actions and revert enabled when status is truncated (gitStatusHugeByWorktree)', () => {
    expect(
      hasLiveDiffTabStatusEntry({
        diffSource: 'unstaged',
        relativePath: 'src/a.ts',
        statusEntries: [],
        statusTruncated: true
      })
    ).toBe(true)
    expect(
      hasLiveDiffTabStatusEntry({
        diffSource: 'staged',
        relativePath: 'src/a.ts',
        statusEntries: [],
        statusTruncated: true
      })
    ).toBe(true)
  })
})
