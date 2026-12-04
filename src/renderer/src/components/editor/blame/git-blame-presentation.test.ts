import { describe, expect, it } from 'vitest'
import { formatLineBlameSummary } from './git-blame-presentation'
import type { LineBlame } from './git-blame-line-store'

const DAY_MS = 86_400_000
const NOW = Date.UTC(2026, 11, 3)

function commitLine(author: string, authorEmail: string): LineBlame {
  return {
    kind: 'commit',
    commit: {
      oid: 'a'.repeat(40),
      author,
      authorEmail,
      authorTime: NOW - 2 * 3_600_000,
      summary: 'subject'
    }
  }
}

function summaryForAge(days: number): string {
  return formatLineBlameSummary(
    {
      kind: 'commit',
      commit: {
        oid: 'abc1234',
        author: 'Ada',
        authorEmail: 'ada@example.com',
        authorTime: NOW - days * DAY_MS,
        summary: 'Change'
      }
    },
    null,
    NOW
  )
}

describe('formatLineBlameSummary', () => {
  it('shows You when the commit author matches the repo user, matching inline blame', () => {
    const line = commitLine('Ada Lovelace', 'ada@example.com')
    expect(
      formatLineBlameSummary(line, { name: 'Ada Lovelace', email: 'ada@example.com' }, NOW)
    ).toBe('You, 2 hours ago')
  })

  it('shows the author name for other contributors or without a current user', () => {
    const line = commitLine('Ada Lovelace', 'ada@example.com')
    expect(
      formatLineBlameSummary(line, { name: 'Grace Hopper', email: 'grace@example.com' }, NOW)
    ).toBe('Ada Lovelace, 2 hours ago')
    expect(formatLineBlameSummary(line, null, NOW)).toBe('Ada Lovelace, 2 hours ago')
  })

  it('shows Uncommitted changes for uncommitted lines', () => {
    expect(formatLineBlameSummary({ kind: 'uncommitted' }, null, NOW)).toBe('Uncommitted changes')
  })

  it('says last year, not 12 months ago, for a commit just under a year old', () => {
    expect(summaryForAge(350)).toBe('Ada, last year')
    expect(summaryForAge(364)).toBe('Ada, last year')
  })

  it('keeps months for commits well under a year old', () => {
    expect(summaryForAge(60)).toBe('Ada, 2 months ago')
    expect(summaryForAge(340)).toBe('Ada, 11 months ago')
  })
})
