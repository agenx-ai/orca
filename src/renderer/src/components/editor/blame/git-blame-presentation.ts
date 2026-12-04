import { formatUiCoarseRelativeTime } from '@/i18n/relative-time-format'
import { translate } from '@/i18n/i18n'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import type { GitBlameCommit } from '../../../../../shared/git/blame/git-blame-types'
import type { GitUserIdentity } from '../../../../../shared/git/git-user-identity'
import type { LineBlame } from './git-blame-line-store'
import { isBlameCurrentUser } from './git-inline-blame-format'

const DATE_FORMAT: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }

/** `Ada Lovelace, 3 months ago` (or `You, ...` for the repo's Git user) for the status bar. */
export function formatLineBlameSummary(
  line: LineBlame,
  currentUser?: GitUserIdentity | null,
  now = Date.now()
): string {
  if (line.kind === 'uncommitted') {
    return translate('editor.gitBlame.uncommitted', 'Uncommitted changes')
  }
  const { author, authorTime } = line.commit
  const name = isBlameCurrentUser(line.commit, currentUser)
    ? translate('editor.gitBlame.you', 'You')
    : author
  return `${name}, ${formatUiCoarseRelativeTime(authorTime - now)}`
}

export function formatBlameCommitDetails(commit: GitBlameCommit): {
  heading: string
  date: string
  shortOid: string
  summary: string
} {
  return {
    heading: commit.authorEmail ? `${commit.author} <${commit.authorEmail}>` : commit.author,
    date: uiDateTimeFormat(DATE_FORMAT).format(commit.authorTime),
    shortOid: commit.oid.slice(0, 8),
    summary: commit.summary
  }
}
