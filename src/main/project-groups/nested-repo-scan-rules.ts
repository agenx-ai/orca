import type { NestedRepoScanOptions } from '../../shared/project/groups/project-group-types'

export type NestedRepoDirectoryEntry = {
  name: string
  isDirectory: boolean
  isSymlink?: boolean
}

export type NestedRepoScanFilesystem = {
  readDirectory: (dirPath: string) => Promise<NestedRepoDirectoryEntry[]>
  readTextFile?: (filePath: string) => Promise<string>
  joinPath: (parentPath: string, childName: string) => string
  basename: (path: string) => string
  hasGitMarker: (path: string, checkoutOnly?: boolean) => Promise<boolean> | boolean
  isSelectedPathGitRepo: (path: string) => Promise<boolean> | boolean
}

type IgnoreRule = {
  pattern: string
  segmentPatterns: GlobSegment[]
  memoizePathWalk: boolean
  negate: boolean
  basenameOnly: boolean
  baseSegments: string[]
}

type GlobSegment = string | { pattern: string }

export type TraversalFolder = {
  path: string
  depth: number
  segments: string[]
  ignoreRules: IgnoreRule[]
  /** Entries read when the folder was checked for a repository, so it is not listed twice. */
  entries?: NestedRepoDirectoryEntry[]
}

export type NormalizedNestedRepoScanOptions = {
  maxDepth: number
  maxRepos: number
  timeoutMs: number | null
}

const DEFAULT_MAX_DEPTH = 3
const DEFAULT_MAX_REPOS = 100

const SKIPPED_DIRS = new Set([
  'node_modules',
  '.next',
  'dist',
  'build',
  '.cache',
  'vendor',
  '__pycache__',
  '.turbo',
  '.parcel-cache'
])

const VCS_METADATA_DIRS = new Set(['.git', '.svn', '.hg', '.jj', '.sl', '.repo', 'CVS'])

export function normalizeNestedRepoScanOptions(options: unknown): NormalizedNestedRepoScanOptions {
  const raw = options && typeof options === 'object' ? (options as NestedRepoScanOptions) : {}
  return {
    maxDepth:
      typeof raw.maxDepth === 'number' && Number.isFinite(raw.maxDepth)
        ? Math.trunc(raw.maxDepth) === -1
          ? -1
          : Math.max(0, Math.trunc(raw.maxDepth))
        : DEFAULT_MAX_DEPTH,
    maxRepos:
      typeof raw.maxRepos === 'number' && Number.isFinite(raw.maxRepos)
        ? Math.max(1, Math.min(500, Math.floor(raw.maxRepos)))
        : DEFAULT_MAX_REPOS,
    timeoutMs:
      raw.timeoutMs === null
        ? null
        : typeof raw.timeoutMs === 'number' && Number.isFinite(raw.timeoutMs)
          ? Math.max(500, Math.min(30_000, Math.floor(raw.timeoutMs)))
          : null
  }
}

function shouldSkipDirectory(
  name: string,
  depth: number,
  extraIgnoredFolders?: ReadonlySet<string>
): boolean {
  if (VCS_METADATA_DIRS.has(name)) {
    return true
  }
  if (SKIPPED_DIRS.has(name) || extraIgnoredFolders?.has(name)) {
    return true
  }
  return depth > 0 && name.startsWith('.')
}

/** Built-in skips apply even to explicit git.scanRepositories candidates. */
export function isHardSkippedNestedRepoPath(segments: readonly string[]): boolean {
  return segments.some((segment, depth) => shouldSkipDirectory(segment, depth))
}

/** Windows paths compare case-insensitively for repository config matching. */
export function nestedRepoPathKey(path: string): string {
  return process.platform === 'win32' ? path.toLowerCase() : path
}

function compileGlobSegment(pattern: string): GlobSegment {
  if (!pattern.includes('*') && !pattern.includes('?')) {
    return pattern
  }
  return { pattern }
}

let globMatchSteps = 0

/** Monotonic matcher work counter lets budget tests measure deltas independent of machine speed. */
export function readNestedRepoGlobMatchSteps(): number {
  return globMatchSteps
}

function globSegmentMatches(segment: GlobSegment, value: string): boolean {
  globMatchSteps++
  if (typeof segment === 'string') {
    return segment === value
  }
  const { pattern } = segment
  let patternIndex = 0
  let valueIndex = 0
  let starIndex = -1
  let starMatchIndex = 0
  // Retry only the latest star, avoiding combinatorial regular-expression backtracking.
  while (valueIndex < value.length) {
    globMatchSteps++
    const token = pattern[patternIndex]
    if (token === '*') {
      starIndex = patternIndex++
      starMatchIndex = valueIndex
    } else if (token === value[valueIndex] || (token === '?' && value[valueIndex] !== '/')) {
      patternIndex++
      valueIndex++
    } else if (starIndex !== -1 && value[starMatchIndex] !== '/') {
      patternIndex = starIndex + 1
      valueIndex = ++starMatchIndex
    } else {
      return false
    }
  }
  while (pattern[patternIndex] === '*') {
    patternIndex++
  }
  return patternIndex === pattern.length
}

function pathSegmentsMatch(
  patternSegments: GlobSegment[],
  candidateSegments: string[],
  memoize: boolean
): boolean {
  const memoStride = candidateSegments.length + 1
  // Memoize only patterns that can revisit a pair; ordinary walks cost less than a table.
  const visited = memoize ? new Map<number, boolean>() : undefined
  const matchFrom = (patternIndex: number, candidateIndex: number): boolean => {
    globMatchSteps++
    if (patternIndex >= patternSegments.length) {
      return candidateIndex >= candidateSegments.length
    }
    const memoKey = patternIndex * memoStride + candidateIndex
    const memoized = visited?.get(memoKey)
    if (memoized !== undefined) {
      return memoized
    }
    const pattern = patternSegments[patternIndex]
    const matched =
      pattern === '**'
        ? matchFrom(patternIndex + 1, candidateIndex) ||
          (candidateIndex < candidateSegments.length && matchFrom(patternIndex, candidateIndex + 1))
        : candidateIndex < candidateSegments.length &&
          globSegmentMatches(pattern, candidateSegments[candidateIndex] ?? '') &&
          matchFrom(patternIndex + 1, candidateIndex + 1)
    visited?.set(memoKey, matched)
    return matched
  }
  return matchFrom(0, 0)
}

function compilePathSegments(pattern: string): GlobSegment[] {
  const segments: GlobSegment[] = []
  for (const segment of pattern.split('/')) {
    // Consecutive ** matches are equivalent; collapse them to bound adversarial path branching.
    if (segment === '**') {
      if (segments.at(-1) !== '**') {
        segments.push(segment)
      }
      continue
    }
    segments.push(compileGlobSegment(segment))
  }
  return segments
}

function parseGitignoreRules(content: string, baseSegments: string[]): IgnoreRule[] {
  return content
    .split(/\r?\n/)
    .map((rawLine) => rawLine.trim())
    .filter((line) => line.length > 0 && !line.startsWith('#'))
    .map((line) => {
      const negate = line.startsWith('!')
      const unprefixed = negate ? line.slice(1) : line
      const anchored = unprefixed.startsWith('/')
      const pattern = unprefixed.replace(/^\/+/, '').replace(/\/+$/, '')
      const basenameOnly = !anchored && !pattern.includes('/')
      const segmentPatterns = basenameOnly
        ? [compileGlobSegment(pattern)]
        : compilePathSegments(pattern)
      return {
        pattern,
        segmentPatterns,
        // Multiple ** segments can revisit pattern/candidate pairs exponentially.
        memoizePathWalk: segmentPatterns.filter((segment) => segment === '**').length > 1,
        negate,
        basenameOnly,
        baseSegments
      }
    })
    .filter((rule) => rule.pattern.length > 0)
}

/**
 * 'skipped' for built-in and configured folder skips; 'gitignored' when only .gitignore rules hide
 * it (folder scans still check such a folder itself for a repository, as VS Code does).
 */
export function nestedRepoDirectoryIgnore(
  name: string,
  segments: string[],
  rules: IgnoreRule[],
  extraIgnoredFolders?: ReadonlySet<string>
): 'skipped' | 'gitignored' | null {
  if (shouldSkipDirectory(name, segments.length - 1, extraIgnoredFolders)) {
    return 'skipped'
  }
  let ignored = false
  for (const rule of rules) {
    if (segments.length <= rule.baseSegments.length) {
      continue
    }
    const relativeSegments = segments.slice(rule.baseSegments.length)
    const matches = rule.basenameOnly
      ? relativeSegments.some((segment) => globSegmentMatches(rule.segmentPatterns[0], segment))
      : pathSegmentsMatch(rule.segmentPatterns, relativeSegments, rule.memoizePathWalk)
    if (matches) {
      ignored = !rule.negate
    }
  }
  return ignored ? 'gitignored' : null
}

export async function readNestedRepoGitignoreRules(args: {
  folderPath: string
  entries: NestedRepoDirectoryEntry[]
  filesystem: NestedRepoScanFilesystem
  baseSegments: string[]
}): Promise<IgnoreRule[]> {
  if (!args.filesystem.readTextFile || !args.entries.some((entry) => entry.name === '.gitignore')) {
    return []
  }
  try {
    const content = await args.filesystem.readTextFile(
      args.filesystem.joinPath(args.folderPath, '.gitignore')
    )
    return parseGitignoreRules(content, args.baseSegments)
  } catch {
    return []
  }
}
