import { afterEach, describe, expect, it } from 'vitest'
import stringWidth from 'string-width'
import { getIntlLocale, setRendererUiLanguage, translate } from '@/i18n/i18n'
import { formatGitCommitTime } from '@/lib/source-control/git-commit-hover-format'
import {
  FILE_BLAME_WIDTH,
  formatFileBlameAnnotation
} from '@/components/editor/blame/git-file-blame-format'
import { formatInlineBlame } from '@/components/editor/blame/git-inline-blame-format'
import type { LineBlame } from '@/components/editor/blame/git-blame-line-store'
import type { GitBlameCommit } from '../../../shared/git/blame/git-blame-types'

const NOW = Date.UTC(2026, 11, 1, 12)
const DAY = 86_400_000
const HOUR = 3_600_000

function commitLine(
  overrides: Partial<GitBlameCommit> = {}
): Extract<LineBlame, { kind: 'commit' }> {
  return {
    kind: 'commit',
    commit: {
      oid: 'a'.repeat(40),
      author: 'Ada',
      authorEmail: 'ada@example.com',
      authorTime: NOW - 7 * DAY,
      summary: 'Fix it',
      ...overrides
    }
  }
}

function trimmedFileAnnotation(line: LineBlame, now: number): string {
  return formatFileBlameAnnotation(line, null, false, undefined, now)
    .replaceAll('\u00a0', ' ')
    .trim()
}

afterEach(async () => {
  await setRendererUiLanguage('en')
})

describe('Git blame and commit hover relative times', () => {
  it('switches week boundaries, month/week conversion, 24-month boundary, and future truncation between English and Chinese', async () => {
    await setRendererUiLanguage('en')
    expect(formatInlineBlame(commitLine(), null, 'uncommitted', undefined, NOW)).toBe(
      'Ada, last week • Fix it …'
    )
    expect(
      formatInlineBlame(
        commitLine({ authorTime: NOW - 7 * DAY + 1 }),
        null,
        'uncommitted',
        undefined,
        NOW
      )
    ).toBe('Ada, 6 days ago • Fix it …')
    expect(
      formatInlineBlame(
        commitLine({ authorTime: NOW - 31 * DAY }),
        null,
        'uncommitted',
        undefined,
        NOW
      )
    ).toBe('Ada, last month • Fix it …')
    expect(
      formatInlineBlame(
        commitLine({ authorTime: NOW - 729 * DAY + 1 }),
        null,
        'uncommitted',
        undefined,
        NOW
      )
    ).toBe('Ada, 23 months ago • Fix it …')
    expect(
      formatInlineBlame(
        commitLine({ authorTime: NOW - 729 * DAY }),
        null,
        'uncommitted',
        undefined,
        NOW
      )
    ).toBe('Ada, last year • Fix it …')
    expect(
      formatInlineBlame(
        commitLine({ authorTime: NOW - 730 * DAY + 1 }),
        null,
        'uncommitted',
        undefined,
        NOW
      )
    ).toBe('Ada, last year • Fix it …')
    expect(
      formatInlineBlame(
        commitLine({ authorTime: NOW - 730 * DAY }),
        null,
        'uncommitted',
        undefined,
        NOW
      )
    ).toBe('Ada, 2 years ago • Fix it …')
    expect(
      formatInlineBlame(
        commitLine({ authorTime: NOW + 61 * DAY }),
        null,
        'uncommitted',
        undefined,
        NOW
      )
    ).toBe('Ada, in 2 months • Fix it …')

    await setRendererUiLanguage('zh')
    expect(formatInlineBlame(commitLine(), null, 'uncommitted', undefined, NOW)).toBe(
      'Ada, 上周 • Fix it …'
    )
    expect(
      formatInlineBlame(
        commitLine({ authorTime: NOW - 7 * DAY + 1 }),
        null,
        'uncommitted',
        undefined,
        NOW
      )
    ).toBe('Ada, 6天前 • Fix it …')
    expect(
      formatInlineBlame(
        commitLine({ authorTime: NOW - 31 * DAY }),
        null,
        'uncommitted',
        undefined,
        NOW
      )
    ).toBe('Ada, 上个月 • Fix it …')
    expect(
      formatInlineBlame(
        commitLine({ authorTime: NOW - 729 * DAY + 1 }),
        null,
        'uncommitted',
        undefined,
        NOW
      )
    ).toBe('Ada, 23个月前 • Fix it …')
    expect(
      formatInlineBlame(
        commitLine({ authorTime: NOW - 729 * DAY }),
        null,
        'uncommitted',
        undefined,
        NOW
      )
    ).toBe('Ada, 去年 • Fix it …')
    expect(
      formatInlineBlame(
        commitLine({ authorTime: NOW - 730 * DAY + 1 }),
        null,
        'uncommitted',
        undefined,
        NOW
      )
    ).toBe('Ada, 去年 • Fix it …')
    expect(
      formatInlineBlame(
        commitLine({ authorTime: NOW - 730 * DAY }),
        null,
        'uncommitted',
        undefined,
        NOW
      )
    ).toBe('Ada, 2年前 • Fix it …')
    expect(
      formatInlineBlame(
        commitLine({ authorTime: NOW + 61 * DAY }),
        null,
        'uncommitted',
        undefined,
        NOW
      )
    ).toBe('Ada, 2个月后 • Fix it …')
  })

  it('truncates instead of rounding for uncommitted inline blame and whole-file annotations in both languages', async () => {
    await setRendererUiLanguage('en')
    expect(
      formatInlineBlame({ kind: 'uncommitted' }, null, 'uncommitted', NOW - 2 * HOUR + 1, NOW)
    ).toBe('You, 1 hour ago • Uncommitted changes')
    expect(
      formatInlineBlame(
        commitLine({ authorTime: NOW + 2 * HOUR - 1 }),
        null,
        'uncommitted',
        undefined,
        NOW
      )
    ).toBe('Ada, in 1 hour • Fix it …')
    expect(trimmedFileAnnotation(commitLine(), NOW)).toContain('last week')
    expect(trimmedFileAnnotation(commitLine({ authorTime: NOW - 730 * DAY }), NOW)).toContain(
      '2 years ago'
    )
    expect(stringWidth(formatFileBlameAnnotation(commitLine(), null, false, undefined, NOW))).toBe(
      FILE_BLAME_WIDTH
    )

    await setRendererUiLanguage('zh')
    expect(
      formatInlineBlame({ kind: 'uncommitted' }, null, 'uncommitted', NOW - 2 * HOUR + 1, NOW)
    ).toBe('你, 1小时前 • 未提交的更改')
    expect(
      formatInlineBlame(
        commitLine({ authorTime: NOW + 2 * HOUR - 1 }),
        null,
        'uncommitted',
        undefined,
        NOW
      )
    ).toBe('Ada, 1小时后 • Fix it …')
    expect(trimmedFileAnnotation(commitLine(), NOW)).toContain('上周')
    expect(trimmedFileAnnotation(commitLine({ authorTime: NOW - 730 * DAY }), NOW)).toContain(
      '2年前'
    )
  })

  it('switches commit hover relative times at the same boundaries between English and Chinese', async () => {
    const timeAt = (timestamp: number) =>
      formatGitCommitTime({
        timestamp,
        committerTimestamp: timestamp,
        now: NOW,
        locale: getIntlLocale(),
        timeZone: 'UTC',
        t: translate
      }).relative

    await setRendererUiLanguage('en')
    expect(timeAt(NOW - 30 * DAY)).toBe('4 weeks ago')
    expect(timeAt(NOW - 31 * DAY)).toBe('last month')
    expect(timeAt(NOW - 7 * DAY)).toBe('last week')
    expect(timeAt(NOW - 729 * DAY + 1)).toBe('23 months ago')
    expect(timeAt(NOW - 729 * DAY)).toBe('last year')
    expect(timeAt(NOW - 730 * DAY + 1)).toBe('last year')
    expect(timeAt(NOW - 730 * DAY)).toBe('2 years ago')
    expect(timeAt(NOW + 7 * DAY)).toBe('next week')
    expect(timeAt(NOW + 61 * DAY)).toBe('in 2 months')
    expect(timeAt(NOW + 729 * DAY)).toBe('next year')
    expect(timeAt(NOW + 730 * DAY)).toBe('in 2 years')

    await setRendererUiLanguage('zh')
    expect(timeAt(NOW - 30 * DAY)).toBe('4周前')
    expect(timeAt(NOW - 31 * DAY)).toBe('上个月')
    expect(timeAt(NOW - 7 * DAY)).toBe('上周')
    expect(timeAt(NOW - 729 * DAY + 1)).toBe('23个月前')
    expect(timeAt(NOW - 729 * DAY)).toBe('去年')
    expect(timeAt(NOW - 730 * DAY + 1)).toBe('去年')
    expect(timeAt(NOW - 730 * DAY)).toBe('2年前')
    expect(timeAt(NOW + 7 * DAY)).toBe('下周')
    expect(timeAt(NOW + 61 * DAY)).toBe('2个月后')
    expect(timeAt(NOW + 729 * DAY)).toBe('明年')
    expect(timeAt(NOW + 730 * DAY)).toBe('2年后')
  })
})
