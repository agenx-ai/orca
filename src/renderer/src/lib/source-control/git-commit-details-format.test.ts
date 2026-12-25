import { describe, expect, it } from 'vitest'
import {
  formatGitCommitAuthor,
  formatGitCommitDate,
  formatGitCommitDetails
} from './git-commit-details-format'

describe('formatGitCommitAuthor', () => {
  it('combines name and email, falling back when either is missing', () => {
    expect(formatGitCommitAuthor('Ada Lovelace', 'ada@example.com')).toBe(
      'Ada Lovelace <ada@example.com>'
    )
    expect(formatGitCommitAuthor('Ada Lovelace', undefined)).toBe('Ada Lovelace')
    expect(formatGitCommitAuthor('  ', 'ada@example.com')).toBe('<ada@example.com>')
    expect(formatGitCommitAuthor('', '')).toBe('')
  })
})

describe('formatGitCommitDate', () => {
  it('formats git default date across positive, negative, and zero UTC offsets', () => {
    const timestamp = Date.UTC(2026, 11, 3, 5, 56, 56)
    expect(formatGitCommitDate(timestamp, 480)).toBe('Thu Dec 3 13:56:56 2026 +0800')
    expect(formatGitCommitDate(timestamp, -300)).toBe('Thu Dec 3 00:56:56 2026 -0500')
    expect(formatGitCommitDate(timestamp, 0)).toBe('Thu Dec 3 05:56:56 2026 +0000')
    expect(formatGitCommitDate(timestamp, -330)).toBe('Thu Dec 3 00:26:56 2026 -0530')
  })
})

describe('formatGitCommitDetails', () => {
  it('formats full commit details in git show medium style', () => {
    const timestamp = Date.UTC(2026, 11, 3, 5, 56, 56)
    const text = formatGitCommitDetails(
      {
        id: '4d22a22df4201c412ca995743c06d284ee14a347',
        author: 'Ada Lovelace',
        authorEmail: 'ada@example.com',
        timestamp,
        subject: 'Add commit details copy',
        message: 'Add commit details copy\r\n\r\nInclude author email and full body.\r\n'
      },
      { utcOffsetMinutes: 480 }
    )

    expect(text).toBe(
      [
        'commit 4d22a22df4201c412ca995743c06d284ee14a347',
        'Author: Ada Lovelace <ada@example.com>',
        'Date:   Thu Dec 3 13:56:56 2026 +0800',
        '',
        '    Add commit details copy',
        '    ',
        '    Include author email and full body.'
      ].join('\n')
    )
  })

  it('includes a Merge header with 7-char parent SHAs only for merge commits', () => {
    const timestamp = Date.UTC(2026, 11, 3, 5, 56, 56)
    const mergeText = formatGitCommitDetails(
      {
        id: '4d22a22df4201c412ca995743c06d284ee14a347',
        parentIds: [
          '1111111222222233333334444444555555566666',
          'aaaaaaa999999988888887777777666666655555'
        ],
        author: 'Ada Lovelace',
        authorEmail: 'ada@example.com',
        timestamp,
        subject: 'Merge feature branch',
        message: 'Merge feature branch'
      },
      { utcOffsetMinutes: 0 }
    )
    expect(mergeText).toBe(
      [
        'commit 4d22a22df4201c412ca995743c06d284ee14a347',
        'Merge: 1111111 aaaaaaa',
        'Author: Ada Lovelace <ada@example.com>',
        'Date:   Thu Dec 3 05:56:56 2026 +0000',
        '',
        '    Merge feature branch'
      ].join('\n')
    )

    const singleParentText = formatGitCommitDetails({
      id: '4d22a22df4201c412ca995743c06d284ee14a347',
      parentIds: ['1111111222222233333334444444555555566666'],
      subject: 'Single parent',
      message: 'Single parent'
    })
    expect(singleParentText).not.toContain('Merge:')
  })

  it('omits missing optional headers and falls back to subject', () => {
    const text = formatGitCommitDetails({
      id: 'abcdef1234567890',
      subject: 'Initial commit',
      message: ''
    })

    expect(text).toBe('commit abcdef1234567890\n\n    Initial commit')
  })
})
