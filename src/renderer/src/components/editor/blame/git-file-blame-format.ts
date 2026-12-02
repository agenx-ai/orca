import stringWidth from 'string-width'
import { getIntlLocale, translate } from '@/i18n/i18n'
import { formatGitRelativeTime } from '@/i18n/git-relative-time-format'
import type { GitUserIdentity } from '../../../../../shared/git/git-user-identity'
import type { LineBlame } from './git-blame-line-store'
import { isBlameCurrentUser, workingLineSubject } from './git-inline-blame-format'

// Columns: the avatar, the author, the relative date (GitLens `${agoOrDate|14-}`), then a gap.
const AVATAR_WIDTH = 3
const AUTHOR_WIDTH = 20
const DATE_WIDTH = 14
const GAP_WIDTH = 2
export const FILE_BLAME_WIDTH = AVATAR_WIDTH + AUTHOR_WIDTH + 1 + DATE_WIDTH + GAP_WIDTH
// No-break spaces: Monaco wraps injected text like line text, and must not break inside it.
const NBSP = '\u00a0'
/** The annotation of a line that continues its commit's run, or has no blame. */
export const FILE_BLAME_BLANK = NBSP.repeat(FILE_BLAME_WIDTH)

let segmenter: { locale: string; formatter: Intl.Segmenter } | undefined

/** `text` cut with an ellipsis or padded to exactly `width` columns, padding on `align`'s other side. */
export function fitColumns(text: string, width: number, align: 'start' | 'end' = 'start'): string {
  let fitted = text
  if (stringWidth(text) > width) {
    const locale = getIntlLocale()
    if (segmenter?.locale !== locale) {
      segmenter = { locale, formatter: new Intl.Segmenter(locale, { granularity: 'grapheme' }) }
    }
    let used = 0
    fitted = ''
    for (const { segment } of segmenter.formatter.segment(text)) {
      used += stringWidth(segment)
      if (used > width - 1) {
        break
      }
      fitted += segment
    }
    fitted = `${fitted.trimEnd()}…`
  }
  const padding = ' '.repeat(Math.max(0, width - stringWidth(fitted)))
  return align === 'start' ? fitted + padding : padding + fitted
}

/**
 * The first line of a whole-file blame run, as V10 asks: room for the author's avatar, the author
 * cut to a fixed width, and the relative date right-aligned. Every annotation is
 * FILE_BLAME_WIDTH columns of no-break text so the code after it lines up.
 */
export function formatFileBlameAnnotation(
  line: LineBlame,
  currentUser: GitUserIdentity | null | undefined,
  conflicted: boolean,
  worktreeMtime?: number,
  now = Date.now()
): string {
  const author =
    line.kind === 'uncommitted'
      ? workingLineSubject(conflicted ? 'conflict' : 'uncommitted')
      : isBlameCurrentUser(line.commit, currentUser)
        ? translate('editor.gitBlame.you', 'You')
        : line.commit.author
  const time =
    line.kind === 'commit'
      ? formatGitRelativeTime(line.commit.authorTime, now)
      : (worktreeMtime !== undefined && formatGitRelativeTime(worktreeMtime, now)) ||
        translate('editor.gitBlame.now', 'now')
  const text = `${' '.repeat(AVATAR_WIDTH)}${fitColumns(author, AUTHOR_WIDTH)} ${fitColumns(time, DATE_WIDTH, 'end')}${' '.repeat(GAP_WIDTH)}`
  return text.replaceAll(' ', NBSP)
}

// GitLens's default heatmap palette, hottest first: 10 hot, then 10 cold.
const HEATMAP_COLORS = [
  [246, 106, 10],
  [239, 105, 57],
  [233, 105, 80],
  [226, 104, 98],
  [219, 104, 113],
  [211, 103, 126],
  [204, 103, 138],
  [196, 102, 150],
  [187, 102, 160],
  [179, 101, 169],
  [169, 101, 179],
  [160, 100, 187],
  [150, 100, 196],
  [138, 99, 204],
  [126, 99, 211],
  [113, 98, 219],
  [98, 98, 226],
  [80, 97, 233],
  [57, 97, 239],
  [10, 96, 246]
] as const
// `gitlens.heatmap.ageThreshold`: commits older than this many days use the cold colors.
const AGE_THRESHOLD_MS = 90 * 86_400_000

/** Ten descending age stops around the median of ascending `dates`. */
function heatmapStops(dates: number[]): number[] {
  const middle = Math.floor(dates.length / 2)
  const median = dates.length % 2 ? dates[middle] : (dates[middle - 1] + dates[middle]) / 2
  const stops: number[] = []
  const newerStep = ((dates.at(-1) ?? median) - median) / 5
  for (let step = 5; step > 0; step--) {
    stops.push(median + newerStep * step)
  }
  stops.push(median)
  const olderStep = (median - dates[0]) / 4
  for (let step = 1; step <= 4; step++) {
    stops.push(median - olderStep * step)
  }
  return stops
}

/**
 * GitLens's blame heatmap: each date's color relative to the file's other commit dates, split at
 * the age threshold. Returns `rgba(...)` for the annotation's right border.
 */
export function createBlameHeatmap(
  commitDates: readonly number[],
  now = Date.now()
): (date: number) => string {
  const sorted = [...commitDates].sort((a, b) => a - b)
  const threshold = now - AGE_THRESHOLD_MS
  const hot = sorted.filter((date) => date >= threshold)
  const cold = sorted.filter((date) => date < threshold)
  const split = hot.length > 0 && cold.length > 0
  const all = split ? [] : heatmapStops(sorted)
  const hotStops = split ? heatmapStops(hot) : all
  const coldStops = split ? heatmapStops(cold) : all
  return (date: number): string => {
    const isCold = date < threshold
    const stops = isCold ? coldStops : hotStops
    let age = 0
    while (age < stops.length - 1 && date < stops[age]) {
      age++
    }
    const [r, g, b] = HEATMAP_COLORS[(isCold ? 10 : 0) + age]
    const alpha = age === 0 ? 1 : age <= 5 ? 0.8 : 0.6
    return `rgba(${r},${g},${b},${alpha})`
  }
}
