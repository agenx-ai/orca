import { describe, expect, it } from 'vitest'
import { parseGitHistoryLog } from './git-history-log-parser'

describe('git history parsing', () => {
  it('preserves distinct author and committer dates in milliseconds', () => {
    const record = [
      'a'.repeat(40),
      'Ada Lovelace',
      'ada@example.com',
      '1600000000',
      '1700000000',
      '',
      '',
      '',
      'Rebased change'
    ].join('\n')
    const [item] = parseGitHistoryLog(`${record}\0`)
    expect(item).toMatchObject({
      timestamp: 1_600_000_000_000,
      committerTimestamp: 1_700_000_000_000
    })
  })
})
