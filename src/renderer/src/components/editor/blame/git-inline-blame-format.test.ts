import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import stringWidth from 'string-width'
import type { GitBlameCommit } from '../../../../../shared/git/blame/git-blame-types'
import { setRendererUiLanguage } from '@/i18n/i18n'
import { formatInlineBlame } from './git-inline-blame-format'

const NOW = Date.UTC(2026, 11, 1)

function commitLine(summary: string): {
  kind: 'commit'
  commit: GitBlameCommit
} {
  return {
    kind: 'commit',
    commit: {
      oid: 'a'.repeat(40),
      author: 'Ada',
      authorEmail: 'ada@example.com',
      authorTime: NOW - 60_000,
      summary
    }
  }
}

describe('formatInlineBlame', () => {
  beforeEach(async () => {
    await setRendererUiLanguage('en')
  })

  afterEach(async () => {
    await setRendererUiLanguage('en')
  })

  it('measures wide characters with string-width and expands GitHub shortcodes in the subject', () => {
    const known = formatInlineBlame(
      commitLine('修复 :rocket: 显示'),
      null,
      'uncommitted',
      undefined,
      NOW
    )
    expect(known).toContain('\u{1F680}')
    expect(known).not.toContain(':rocket:')
    expect(stringWidth(known.split(' • ').at(1) ?? '')).toBeLessThanOrEqual(51)

    const unknown = formatInlineBlame(
      commitLine('保留 :not_a_github_shortcode:'),
      null,
      'uncommitted',
      undefined,
      NOW
    )
    expect(unknown).toContain(':not_a_github_shortcode:')

    const wide = formatInlineBlame(
      commitLine('宽字符'.repeat(20)),
      null,
      'uncommitted',
      undefined,
      NOW
    )
    const subject = wide.slice(wide.indexOf(' • ') + 3)
    expect(subject.endsWith('…')).toBe(true)
    expect(stringWidth(subject)).toBeLessThanOrEqual(50)
  })

  it('formats a non-self author with the elapsed time and keeps the author name outside the current user', () => {
    const line = commitLine('fix: show the line')
    const now = NOW + 2 * 3_600_000
    expect(
      formatInlineBlame(
        line,
        { name: 'Me', email: 'me@example.com' },
        'uncommitted',
        undefined,
        now
      )
    ).toBe('Ada, 2 hours ago • fix: show the line …')
  })

  it('shows You, the line time, and the working-line label for the current user and uncommitted lines', () => {
    const line = commitLine('fix: show the line')
    expect(
      formatInlineBlame(
        line,
        { name: 'Ada', email: 'ada@example.com' },
        'uncommitted',
        undefined,
        NOW
      )
    ).toBe('You, 1 minute ago • fix: show the line …')
    expect(
      formatInlineBlame({ kind: 'uncommitted' }, null, 'uncommitted', NOW - 5 * 60_000, NOW)
    ).toBe('You, 5 minutes ago • Uncommitted changes')
  })
})
