import { getIntlLocale } from './i18n'
import { getUiRelativeTimeFormatter } from './relative-time-format'

const GIT_RELATIVE_TIME_UNITS = [
  ['year', 31_536_000_000, 62_985_600_000],
  ['month', 2_628_000_000],
  ['week', 604_800_000],
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
  ['second', 1000, 0]
] as const

/** GitLens uses whole units, keeps weeks, and transitions from months to years at 24 months. */
export function formatGitRelativeTime(
  time: number,
  now = Date.now(),
  locale = getIntlLocale()
): string {
  const elapsed = time - now
  const formatter = getUiRelativeTimeFormatter(locale)
  for (const [unit, duration, minimum = duration] of GIT_RELATIVE_TIME_UNITS) {
    if (Math.abs(elapsed) >= minimum) {
      const value = Math.trunc(elapsed / duration)
      return formatter.format(value, unit)
    }
  }
  return ''
}
