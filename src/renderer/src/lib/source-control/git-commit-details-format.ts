import type { GitHistoryItem } from '../../../../shared/git/history/git-history-types'

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const
const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec'
] as const

const pad2 = (value: number): string => String(value).padStart(2, '0')

/** Formats an author display string as `Name <email>` (falling back when either part is absent). */
export function formatGitCommitAuthor(author?: string, authorEmail?: string): string {
  const name = author?.trim() ?? ''
  const email = authorEmail?.trim() ?? ''
  if (name && email) {
    return `${name} <${email}>`
  }
  if (email) {
    return `<${email}>`
  }
  return name
}

/** Formats epoch milliseconds in Git's default date format (`DDD MMM D HH:mm:ss YYYY +ZZZZ`). */
export function formatGitCommitDate(timestamp: number, utcOffsetMinutes?: number): string {
  const offset = utcOffsetMinutes ?? -new Date(timestamp).getTimezoneOffset()
  const shifted = new Date(timestamp + offset * 60_000)
  const sign = offset >= 0 ? '+' : '-'
  const absOffset = Math.abs(offset)
  const tz = `${sign}${pad2(Math.floor(absOffset / 60))}${pad2(absOffset % 60)}`
  return `${WEEKDAYS[shifted.getUTCDay()]} ${MONTHS[shifted.getUTCMonth()]} ${shifted.getUTCDate()} ${pad2(shifted.getUTCHours())}:${pad2(shifted.getUTCMinutes())}:${pad2(shifted.getUTCSeconds())} ${shifted.getUTCFullYear()} ${tz}`
}

/** Formats commit details in the style of `git show -s --format=medium`. */
export function formatGitCommitDetails(
  item: Pick<
    GitHistoryItem,
    'id' | 'subject' | 'message' | 'author' | 'authorEmail' | 'timestamp'
  > & { parentIds?: readonly string[] },
  options?: { utcOffsetMinutes?: number }
): string {
  const headers = [`commit ${item.id}`]
  if (item.parentIds && item.parentIds.length > 1) {
    headers.push(`Merge: ${item.parentIds.map((parentId) => parentId.slice(0, 7)).join(' ')}`)
  }
  const author = formatGitCommitAuthor(item.author, item.authorEmail)
  if (author) {
    headers.push(`Author: ${author}`)
  }
  if (item.timestamp !== undefined) {
    headers.push(`Date:   ${formatGitCommitDate(item.timestamp, options?.utcOffsetMinutes)}`)
  }
  const message = (item.message || item.subject).replace(/\r\n?/g, '\n').trimEnd()
  if (!message) {
    return headers.join('\n')
  }
  const indented = message
    .split('\n')
    .map((line) => `    ${line}`)
    .join('\n')
  return `${headers.join('\n')}\n\n${indented}`
}
