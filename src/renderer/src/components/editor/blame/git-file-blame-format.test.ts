import { describe, expect, it } from 'vitest'
import stringWidth from 'string-width'
import type { GitBlameCommit } from '../../../../../shared/git/blame/git-blame-types'
import {
  createBlameHeatmap,
  FILE_BLAME_BLANK,
  FILE_BLAME_WIDTH,
  formatFileBlameAnnotation
} from './git-file-blame-format'

const NOW = Date.UTC(2026, 11, 1)
const DAY = 86_400_000

function commitLine(author: string, authorTime: number) {
  const commit: GitBlameCommit = {
    oid: 'a'.repeat(40),
    author,
    authorEmail: 'ada@example.com',
    authorTime,
    summary: 'Fix it'
  }
  return { kind: 'commit' as const, commit }
}

const plain = (text: string): string => text.replaceAll('\u00a0', ' ')

describe('formatFileBlameAnnotation', () => {
  it('shows the author and the right-aligned date in fixed no-break columns', () => {
    const text = formatFileBlameAnnotation(
      commitLine('Ada', NOW - 3 * DAY),
      null,
      false,
      undefined,
      NOW
    )
    expect(text).not.toContain(' ')
    expect(plain(text)).toBe(`   Ada${' '.repeat(17)} ${' '.repeat(4)}3 days ago  `)
    expect(stringWidth(text)).toBe(FILE_BLAME_WIDTH)
    expect(stringWidth(FILE_BLAME_BLANK)).toBe(FILE_BLAME_WIDTH)
  })

  it('cuts a long or wide author name to the column', () => {
    for (const author of ['x'.repeat(40), '很长的作者名字很长的作者名字很长']) {
      const text = formatFileBlameAnnotation(
        commitLine(author, NOW - DAY),
        null,
        false,
        undefined,
        NOW
      )
      expect(stringWidth(text)).toBe(FILE_BLAME_WIDTH)
      expect(plain(text)).toContain('…')
    }
  })

  it('names the current user and labels uncommitted lines with the working tree time', () => {
    const you = formatFileBlameAnnotation(
      commitLine('Ada', NOW - DAY),
      { name: 'Ada', email: 'ada@example.com' },
      false,
      undefined,
      NOW
    )
    expect(plain(you).trim().startsWith('You ')).toBe(true)
    const text = formatFileBlameAnnotation(
      { kind: 'uncommitted' },
      null,
      false,
      NOW - 5 * 60_000,
      NOW
    )
    expect(plain(text).trim().startsWith('Uncommitted changes')).toBe(true)
    expect(plain(text).trimEnd().endsWith('5 minutes ago')).toBe(true)
  })
})

describe('createBlameHeatmap', () => {
  it('colors the newest commit hottest and old commits from the cold half', () => {
    const dates = [NOW - DAY, NOW - 10 * DAY, NOW - 400 * DAY, NOW - 800 * DAY]
    const heat = createBlameHeatmap(dates, NOW)
    expect(heat(NOW - DAY)).toBe('rgba(246,106,10,1)')
    expect(heat(NOW - 400 * DAY)).toBe('rgba(169,101,179,1)')
    expect(heat(NOW - 800 * DAY)).toMatch(/^rgba\(10,96,246,0\.6\)$/)
  })

  it('uses one scale when every commit is on the same side of the threshold', () => {
    const heat = createBlameHeatmap([NOW - DAY, NOW - 2 * DAY, NOW - 3 * DAY], NOW)
    expect(heat(NOW - DAY)).toBe('rgba(246,106,10,1)')
    expect(heat(NOW - 3 * DAY)).toBe('rgba(179,101,169,0.6)')
  })
})
