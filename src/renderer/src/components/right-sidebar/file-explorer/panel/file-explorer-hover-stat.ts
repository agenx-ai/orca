import { formatBytes } from '../../../../../../shared/text/format-bytes'
import { normalizeRuntimePathForComparison } from '../../../../../../shared/file-access/cross-platform-path'
import { formatUiCoarseRelativeTime } from '@/i18n/relative-time-format'
import { uiDateTimeFormat } from '@/i18n/ui-intl-formatters'
import type { Translate } from '@/i18n/use-translate'

export const DEFAULT_FILE_EXPLORER_HOVER_STAT_TTL_MS = 30_000
export const DEFAULT_FILE_EXPLORER_HOVER_STAT_MAX_ENTRIES = 500

const HOVER_LOCAL_DATE_TIME_OPTIONS: Intl.DateTimeFormatOptions = {
  dateStyle: 'medium',
  timeStyle: 'short'
}

export type FileExplorerHoverStat = {
  size: number
  mtime: number
  isDirectory: boolean
}

export type FormattedFileExplorerHoverStat = {
  sizeLabel: string
  modifiedLabel: string | null
}

export type FileExplorerHoverStatCache = {
  get: (path: string, now?: number) => FileExplorerHoverStat | null
  load: (
    path: string,
    fetchStat: () => Promise<FileExplorerHoverStat | null>
  ) => Promise<FileExplorerHoverStat | null>
  invalidate: (path: string) => void
  clear: () => void
  subscribeInvalidation: (listener: (normalizedPath: string | null) => void) => () => void
}

export function getFileExplorerHoverDisplayPath(node: {
  name: string
  path: string
  relativePath: string
  outsideProject?: true
}): string {
  if (node.outsideProject) {
    return node.path
  }
  return node.relativePath || node.name
}

export function formatFileExplorerHoverStat(
  stat: FileExplorerHoverStat,
  options: { now: number; intlLocale?: string; t: Translate }
): FormattedFileExplorerHoverStat | null {
  if (stat.isDirectory) {
    return null
  }
  const { now, intlLocale, t } = options
  const sizeLabel = t('fileExplorer.hover.size', 'Size: {{size}}', {
    size: formatBytes(stat.size)
  })
  const modifiedLabel =
    Number.isFinite(stat.mtime) && stat.mtime > 0
      ? t('fileExplorer.hover.modified', 'Modified: {{relative}} ({{local}})', {
          relative: formatUiCoarseRelativeTime(stat.mtime - now, intlLocale),
          local: uiDateTimeFormat(HOVER_LOCAL_DATE_TIME_OPTIONS, intlLocale).format(
            new Date(stat.mtime)
          )
        })
      : null
  return { sizeLabel, modifiedLabel }
}

export function createFileExplorerHoverStatCache(
  options: { ttlMs?: number; maxEntries?: number; now?: () => number } = {}
): FileExplorerHoverStatCache {
  const ttlMs = options.ttlMs ?? DEFAULT_FILE_EXPLORER_HOVER_STAT_TTL_MS
  const maxEntries = options.maxEntries ?? DEFAULT_FILE_EXPLORER_HOVER_STAT_MAX_ENTRIES
  const now = options.now ?? Date.now

  const entries = new Map<string, { stat: FileExplorerHoverStat; fetchedAt: number }>()
  const inFlight = new Map<
    string,
    { token: symbol; promise: Promise<FileExplorerHoverStat | null> }
  >()
  const listeners = new Set<(normalizedPath: string | null) => void>()
  let generation = 0

  const setEntry = (key: string, stat: FileExplorerHoverStat, fetchedAt: number): void => {
    entries.delete(key)
    if (entries.size >= maxEntries) {
      const oldestKey = entries.keys().next().value
      if (oldestKey !== undefined) {
        entries.delete(oldestKey)
      }
    }
    entries.set(key, { stat, fetchedAt })
  }

  const get = (path: string, currentNow = now()): FileExplorerHoverStat | null => {
    const key = normalizeRuntimePathForComparison(path)
    const entry = entries.get(key)
    if (!entry) {
      return null
    }
    if (currentNow - entry.fetchedAt > ttlMs) {
      entries.delete(key)
      return null
    }
    return entry.stat
  }

  const load = (
    path: string,
    fetchStat: () => Promise<FileExplorerHoverStat | null>
  ): Promise<FileExplorerHoverStat | null> => {
    const cached = get(path)
    if (cached) {
      return Promise.resolve(cached)
    }
    const key = normalizeRuntimePathForComparison(path)
    const existing = inFlight.get(key)
    if (existing) {
      return existing.promise
    }
    const requestGeneration = generation
    const token = Symbol()
    let settled = false
    const promise: Promise<FileExplorerHoverStat | null> = (async () => {
      try {
        const stat = await fetchStat()
        const isCurrent = generation === requestGeneration && inFlight.get(key)?.token === token
        if (!isCurrent) {
          settled = true
          return null
        }
        inFlight.delete(key)
        if (stat) {
          setEntry(key, stat, now())
        }
        settled = true
        return stat
      } catch {
        if (generation === requestGeneration && inFlight.get(key)?.token === token) {
          inFlight.delete(key)
        }
        settled = true
        return null
      }
    })()
    if (!settled) {
      inFlight.set(key, { token, promise })
    }
    return promise
  }

  const invalidate = (path: string): void => {
    const key = normalizeRuntimePathForComparison(path)
    entries.delete(key)
    inFlight.delete(key)
    for (const listener of listeners) {
      listener(key)
    }
  }

  const clear = (): void => {
    generation += 1
    entries.clear()
    inFlight.clear()
    for (const listener of listeners) {
      listener(null)
    }
  }

  const subscribeInvalidation = (
    listener: (normalizedPath: string | null) => void
  ): (() => void) => {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }

  return { get, load, invalidate, clear, subscribeInvalidation }
}
