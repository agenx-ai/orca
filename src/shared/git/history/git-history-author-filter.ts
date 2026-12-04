import type { GitHistoryItem, GitHistoryOptions } from './git-history-types'

/**
 * `--author` for the mailmapped ident: a literal substring, or with `exact` the whole ident
 * (Git matches author patterns against `Name <email>` without the date, so anchors hold).
 */
export function gitHistoryAuthorArgs(author: string, exact: boolean | undefined): string[] {
  return exact
    ? ['--use-mailmap', '--extended-regexp', `--author=^${escapeExtendedRegExp(author)}$`]
    : ['--use-mailmap', '--fixed-strings', `--author=${author}`]
}

// A lone `]` or `}` is already literal in ERE, and escaping an ordinary character is undefined.
function escapeExtendedRegExp(text: string): string {
  return text.replace(/[\\^$.|?*+()[{]/g, '\\$&')
}

/** gitHistoryAuthorArgs in Node, for pages `--follow` lists before the author filter. */
export function filterGitHistoryByAuthor(
  commits: GitHistoryItem[],
  { author, authorExact }: Pick<GitHistoryOptions, 'author' | 'authorExact'>
): GitHistoryItem[] {
  if (!author) {
    return commits
  }
  const ident = (item: GitHistoryItem): string => `${item.author ?? ''} <${item.authorEmail ?? ''}>`
  return commits.filter((item) =>
    authorExact ? ident(item) === author : ident(item).includes(author)
  )
}
