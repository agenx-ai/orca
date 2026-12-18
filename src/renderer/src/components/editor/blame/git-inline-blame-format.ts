import stringWidth from 'string-width'
import { expandGitCommitEmoji } from '@/lib/source-control/git-commit-emoji'
import { getIntlLocale, translate } from '@/i18n/i18n'
import { formatGitRelativeTime } from '@/i18n/git-relative-time-format'
import type { GitUserIdentity } from '../../../../../shared/git/git-user-identity'
import type { GitBlameCommit } from '../../../../../shared/git/blame/git-blame-types'
import { UNCOMMITTED_LINE } from './blame-line-mapping'
import type { LineBlame } from './git-blame-line-store'

export type InlineWorkingLine = 'uncommitted' | 'staged' | 'conflict'

/** Classify a line as merge conflict, staged in the index, or unstaged working-tree edit. */
export function classifyBlameWorkingLine(
  line: LineBlame,
  lineNumber: number,
  conflicted: boolean,
  indexLineAt: (lineNumber: number) => number | undefined
): InlineWorkingLine {
  if (conflicted) {
    return 'conflict'
  }
  if (line.kind !== 'uncommitted') {
    return 'uncommitted'
  }
  const indexLine = indexLineAt(lineNumber)
  return indexLine !== undefined && indexLine !== UNCOMMITTED_LINE ? 'staged' : 'uncommitted'
}

let subjectSegmenter: { locale: string; formatter: Intl.Segmenter } | undefined
function truncateSubject(summary: string): string {
  const firstLine = summary.split(/\r?\n/, 1)[0].trim()
  if (!firstLine) {
    return ''
  }
  // Blame only knows the subject; GitLens marks an unloaded full message with an ellipsis.
  const subject = `${expandGitCommitEmoji(firstLine)} …`
  if (stringWidth(subject) <= 50) {
    return subject
  }
  const locale = getIntlLocale()
  if (subjectSegmenter?.locale !== locale) {
    subjectSegmenter = {
      locale,
      formatter: new Intl.Segmenter(locale, { granularity: 'grapheme' })
    }
  }
  let width = 0
  for (const { segment, index } of subjectSegmenter.formatter.segment(subject)) {
    width += stringWidth(segment)
    if (width > 49) {
      return `${subject.slice(0, index).trimEnd()}…`
    }
  }
  return subject
}

export function workingLineSubject(workingLine: InlineWorkingLine): string {
  return workingLine === 'conflict'
    ? translate('editor.gitBlame.mergeChanges', 'Merge changes')
    : workingLine === 'staged'
      ? translate('editor.gitBlame.stagedChanges', 'Staged changes')
      : translate('editor.gitBlame.uncommitted', 'Uncommitted changes')
}

export function isBlameCurrentUser(
  commit: GitBlameCommit,
  currentUser: GitUserIdentity | null | undefined
): boolean {
  return !!currentUser?.email && currentUser.email === commit.authorEmail
}

export function formatInlineBlame(
  line: LineBlame,
  currentUser: GitUserIdentity | null | undefined,
  workingLine: InlineWorkingLine,
  worktreeMtime?: number,
  now = Date.now()
): string {
  const you = translate('editor.gitBlame.you', 'You')
  if (line.kind === 'uncommitted') {
    const subject = workingLineSubject(workingLine)
    const time =
      worktreeMtime === undefined
        ? translate('editor.gitBlame.now', 'now')
        : formatGitRelativeTime(worktreeMtime, now)
    return `${you}, ${time} • ${subject}`
  }
  const { author, authorTime, summary } = line.commit
  const name = isBlameCurrentUser(line.commit, currentUser) ? you : author
  const subject = truncateSubject(summary)
  return `${name}, ${formatGitRelativeTime(authorTime, now)}${subject ? ` • ${subject}` : ''}`
}
