import type { Nodes } from 'mdast'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { formatGitRelativeTime } from '@/i18n/git-relative-time-format'
import type { Translate } from '@/i18n/use-translate'
import type { GitBranchChangeEntry } from '../../../../shared/git/diff/git-diff-compare-types'
import { expandGitCommitEmoji } from './git-commit-emoji'

const commitMarkdownParser = unified().use(remarkParse).use(remarkGfm)

export function formatGitCommitMessage(message: string): string {
  const markdown = expandGitCommitEmoji(message.trim()).replace(/\r\n?/g, '\n')
  const escaped: string[] = []
  let offset = 0
  // Escape actual markup, not angle brackets inside code spans or Markdown link destinations.
  function visit(node: Nodes): void {
    const start = node.position?.start.offset
    const end = node.position?.end.offset
    if (start !== undefined && end !== undefined) {
      if (node.type === 'html') {
        escaped.push(
          markdown.slice(offset, start),
          markdown
            .slice(start, end)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
        )
        offset = end
        return
      }
      if (node.type === 'image' || node.type === 'imageReference') {
        escaped.push(markdown.slice(offset, start), '&#33;&#91;')
        offset = start + 2
        return
      }
    }
    if ('children' in node) {
      node.children.forEach(visit)
    }
  }
  visit(commitMarkdownParser.parse(markdown))
  escaped.push(markdown.slice(offset))
  return escaped.join('')
}

export function formatGitCommitTime({
  timestamp,
  committerTimestamp,
  now,
  locale,
  timeZone,
  t
}: {
  timestamp: number
  committerTimestamp?: number
  now: number
  locale: string
  timeZone?: string
  t: Translate
}): { relative: string; absolute: string } {
  const relative = formatGitRelativeTime(timestamp, now, locale)
  const committerRelative =
    committerTimestamp === undefined
      ? relative
      : formatGitRelativeTime(committerTimestamp, now, locale)
  const date = new Intl.DateTimeFormat(locale, {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    timeZone
  }).format(timestamp)
  return {
    relative,
    absolute:
      relative === committerRelative
        ? date
        : t('sourceControl.commitHover.committedAt', '{{date}}, committed {{time}}', {
            date,
            time: committerRelative
          })
  }
}

export function formatGitCommitStats(entries: readonly GitBranchChangeEntry[], t: Translate) {
  let added = 0
  let modified = 0
  let deleted = 0
  let insertions = 0
  let deletions = 0
  for (const entry of entries) {
    if (entry.status === 'added') {
      added += 1
    } else if (entry.status === 'deleted') {
      deleted += 1
    } else {
      modified += 1
    }
    insertions += entry.added ?? 0
    deletions += entry.removed ?? 0
  }
  const files = [
    added &&
      t('sourceControl.commitHover.filesAdded', '{{count}} files added', {
        count: added,
        defaultValue_one: '{{count}} file added'
      }),
    modified &&
      t('sourceControl.commitHover.filesModified', '{{count}} files changed', {
        count: modified,
        defaultValue_one: '{{count}} file changed'
      }),
    deleted &&
      t('sourceControl.commitHover.filesDeleted', '{{count}} files deleted', {
        count: deleted,
        defaultValue_one: '{{count}} file deleted'
      })
  ].filter(Boolean)
  return {
    added,
    modified,
    deleted,
    files: files.length
      ? files.join(', ')
      : t('sourceControl.commitHover.noFiles', 'No files changed'),
    insertions: t('sourceControl.commitHover.insertions', '{{count}} additions', {
      count: insertions,
      defaultValue_one: '{{count}} addition'
    }),
    deletions: t('sourceControl.commitHover.deletions', '{{count}} deletions', {
      count: deletions,
      defaultValue_one: '{{count}} deletion'
    })
  }
}
