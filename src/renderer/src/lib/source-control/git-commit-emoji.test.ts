import { describe, expect, it } from 'vitest'
import { expandGitCommitEmoji } from './git-commit-emoji'

describe('expandGitCommitEmoji', () => {
  it('expands known GitHub shortcodes and leaves unknown ones intact', () => {
    expect(expandGitCommitEmoji('Fix :rocket: and :SMILE:')).toBe('Fix \u{1F680} and \u{1F604}')
    expect(expandGitCommitEmoji('Keep :not_a_github_shortcode: as typed')).toBe(
      'Keep :not_a_github_shortcode: as typed'
    )
  })
})
