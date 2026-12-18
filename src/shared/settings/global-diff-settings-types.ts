import type { GitDiffEncoding } from '../git/diff/git-diff-encoding'

export type GlobalDiffSettings = {
  diffDefaultView: 'inline' | 'side-by-side'
  diffGuessFileEncoding?: boolean
  diffFileEncoding?: GitDiffEncoding
  diffWordWrap: boolean
  diffShowWhitespace: boolean
  /** Opt-in: single-file diffs collapse unchanged regions, as the combined diff view already does; optional for legacy settings. */
  diffCollapseUnchangedRegions?: boolean
  combinedDiffFileTreeVisibleByDefault: boolean
}
