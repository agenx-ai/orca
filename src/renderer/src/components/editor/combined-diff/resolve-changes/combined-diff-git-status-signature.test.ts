import { describe, expect, it } from 'vitest'
import type { GitStatusEntry } from '../../../../../../shared/git/status/git-status-types'
import {
  buildCombinedGitStatusSignature,
  buildCombinedGitStatusSnapshot
} from './combined-diff-git-status-signature'

describe('combined diff git status signature', () => {
  it('changes when a staged entry moves to a new indexOid without changing counts', () => {
    const sections = [{ path: 'src/a.ts' }]
    const before: GitStatusEntry[] = [
      {
        path: 'src/a.ts',
        area: 'staged',
        status: 'modified',
        added: 1,
        removed: 1,
        indexOid: '1111111111111111111111111111111111111111'
      }
    ]
    const after: GitStatusEntry[] = [
      {
        ...before[0],
        indexOid: '2222222222222222222222222222222222222222'
      }
    ]
    expect(buildCombinedGitStatusSignature(sections, before)).not.toBe(
      buildCombinedGitStatusSignature(sections, after)
    )
    expect(
      buildCombinedGitStatusSnapshot(sections, before).pathSignatures.get('src/a.ts')
    ).not.toBe(buildCombinedGitStatusSnapshot(sections, after).pathSignatures.get('src/a.ts'))
  })
})
