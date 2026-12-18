import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { dirname } from '@/lib/path'
import { getEditorDisplayLabel } from '@/components/editor/panel/header/editor-labels'

const ELLIPSIS = '…'

/** VS Code's `shorten` (base/common/labels.ts): each path's shortest sub-path no other path contains. */
export function shortenPaths(paths: readonly string[], separator: string): string[] {
  const shortened: string[] = []
  let match = false
  for (let pathIndex = 0; pathIndex < paths.length; pathIndex++) {
    const originalPath = paths[pathIndex]
    if (originalPath === '') {
      shortened[pathIndex] = `.${separator}`
      continue
    }
    match = true
    let prefix = ''
    let trimmedPath = originalPath
    if (trimmedPath.startsWith('\\\\')) {
      prefix = '\\\\'
      trimmedPath = trimmedPath.slice(2)
    } else if (trimmedPath.startsWith(separator)) {
      prefix = separator
      trimmedPath = trimmedPath.slice(separator.length)
    } else if (trimmedPath.startsWith('~')) {
      prefix = '~'
      trimmedPath = trimmedPath.slice(1)
    }
    const segments = trimmedPath.split(separator)
    for (let length = 1; match && length <= segments.length; length++) {
      for (let start = segments.length - length; match && start >= 0; start--) {
        match = false
        let subpath = segments.slice(start, start + length).join(separator)
        for (let other = 0; !match && other < paths.length; other++) {
          const otherPath = paths[other]
          if (other !== pathIndex && otherPath && otherPath.includes(subpath)) {
            const isSubpathEnding = start + length === segments.length
            // A trailing match only counts as a whole directory name, not as a string suffix.
            const subpathWithSep =
              start > 0 && otherPath.includes(separator) ? separator + subpath : subpath
            match = !isSubpathEnding || otherPath.endsWith(subpathWithSep)
          }
        }
        if (!match) {
          let result = ''
          let subpathStart = start
          let subpathLength = length
          if (segments[0].endsWith(':') || prefix !== '') {
            if (subpathStart === 1) {
              subpathStart = 0
              subpathLength++
              subpath = segments[0] + separator + subpath
            }
            if (subpathStart > 0) {
              result = segments[0] + separator
            }
            result = prefix + result
          }
          if (subpathStart > 0) {
            result = result + ELLIPSIS + separator
          }
          result = result + subpath
          if (subpathStart + subpathLength < segments.length) {
            result = result + separator + ELLIPSIS
          }
          shortened[pathIndex] = result
        }
      }
    }
    if (match) {
      shortened[pathIndex] = originalPath
    }
  }
  return shortened
}

export type TabLabelEntry = {
  id: string
  name: string
  /** Parent folder relative to the workspace ('' at its root). */
  description: string
  /** Absolute parent folder, used when relative ones cannot tell tabs apart. */
  longDescription: string
}

function groupBy(entries: readonly TabLabelEntry[], key: (entry: TabLabelEntry) => string) {
  const groups = new Map<string, TabLabelEntry[]>()
  for (const entry of entries) {
    const group = groups.get(key(entry))
    if (group) {
      group.push(entry)
    } else {
      groups.set(key(entry), [entry])
    }
  }
  return groups
}

function pathSeparator(paths: readonly string[]): string {
  return paths.some((path) => path.includes('\\')) && !paths.some((path) => path.includes('/'))
    ? '\\'
    : '/'
}

/** VS Code's `computeTabLabels` with `labelFormat: default`: only duplicate names get a description. */
export function computeTabLabelDescriptions(
  entries: readonly TabLabelEntry[]
): Map<string, string> {
  const result = new Map<string, string>()
  for (const duplicates of groupBy(entries, (entry) => entry.name).values()) {
    if (duplicates.length === 1) {
      continue
    }
    let byDescription = groupBy(duplicates, (entry) => entry.description)
    const useLong = [...byDescription.values()].some(
      (group) =>
        group.length > 1 &&
        group.some((entry) => entry.longDescription !== group[0].longDescription)
    )
    if (useLong) {
      byDescription = groupBy(duplicates, (entry) => entry.longDescription)
    }
    const descriptions = [...byDescription.keys()]
    if (descriptions.length === 1) {
      continue
    }
    const shortened = shortenPaths(descriptions, pathSeparator(descriptions))
    descriptions.forEach((description, index) => {
      for (const entry of byDescription.get(description) ?? []) {
        result.set(entry.id, shortened[index])
      }
    })
  }
  return result
}

function parentFolder(path: string): string {
  const parent = dirname(path)
  return parent === '.' ? '' : parent
}

/** Descriptions for one tab strip's editor tabs, keyed by tab item id. */
export function computeEditorTabDescriptions(
  files: readonly { id: string; file: OpenFile }[]
): Map<string, string> {
  const entries: TabLabelEntry[] = []
  const comparisons: { id: string; name: string; pair: NonNullable<OpenFile['fileComparison']> }[] =
    []
  for (const { id, file } of files) {
    // Combined diffs, conflict review and Git Graph name no single file.
    if (
      file.mode === 'conflict-review' ||
      file.mode === 'git-graph' ||
      file.mode === 'check-details' ||
      file.diffSource?.startsWith('combined-')
    ) {
      continue
    }
    const name = getEditorDisplayLabel(file)
    if (file.fileComparison) {
      comparisons.push({ id, name, pair: file.fileComparison })
      continue
    }
    entries.push({
      id,
      name,
      description: parentFolder(file.relativePath),
      longDescription: parentFolder(file.filePath)
    })
  }
  const descriptions = computeTabLabelDescriptions(entries)
  const describeSide = (side: 'left' | 'right') =>
    computeTabLabelDescriptions(
      comparisons.map(({ id, name, pair }) => ({
        id,
        name,
        description: parentFolder(pair[side].relativePath),
        longDescription: parentFolder(pair[side].filePath)
      }))
    )
  const leftDescriptions = describeSide('left')
  const rightDescriptions = describeSide('right')
  for (const { id, pair } of comparisons) {
    const left = leftDescriptions.get(id)
    const right = rightDescriptions.get(id)
    if (left !== undefined || right !== undefined) {
      descriptions.set(
        id,
        `${left ?? (parentFolder(pair.left.relativePath) || './')} ↔ ${right ?? (parentFolder(pair.right.relativePath) || './')}`
      )
    }
  }
  return descriptions
}
