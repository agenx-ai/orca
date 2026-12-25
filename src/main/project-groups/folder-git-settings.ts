import { readFile, realpath, stat } from 'node:fs/promises'
import { join, resolve, sep } from 'node:path'
import { parse, type ParseError } from 'jsonc-parser'
import { isAbsoluteRuntimePath } from '../../shared/remote-runtime/ephemeral-vm-recipes/ephemeral-vm-recipes'
import { FOLDER_ROOT_REPO_PATH } from '../../shared/folder-workspaces/folder-nested-git'
import { rawRelativePathInsideRoot } from '../filesystem/raw-path-containment'
import { nestedRepoPathKey } from './nested-repo-scan-rules'

export const FOLDER_GIT_SETTINGS_FILE = join('.vscode', 'settings.json')
export const IGNORED_REPOSITORIES_KEY = 'git.ignoredRepositories'
const DEFAULT_MAX_DEPTH = 3
const DEFAULT_AUTOFETCH_PERIOD = 180
const MIN_AUTOFETCH_PERIOD = 60

export type FolderGitScanSettings = {
  scanEnabled: boolean
  /** -1 means unlimited, matching git.repositoryScanMaxDepth. */
  maxDepth: number
  ignoredFolders: readonly string[]
  /** Scan roots relative to the folder root, using `/` separators. */
  scanRepositories: readonly string[]
  /** Repositories to drop, relative to the folder root and normalized to `/`. */
  ignoredRelativeRepositories: readonly string[]
  /** Repositories to drop, kept absolute for realpath comparison. */
  ignoredAbsoluteRepositories: readonly string[]
  /** git.detectSubmodules: list initialized submodules inside detected repositories. */
  detectSubmodules: boolean
  /** git.detectSubmodulesLimit: maximum submodules read per repository. */
  detectSubmodulesLimit: number
  /** git.detectWorktrees: list linked worktrees inside detected repositories. */
  detectWorktrees: boolean
  /** git.detectWorktreesLimit: maximum linked worktrees read per repository. */
  detectWorktreesLimit: number
  /** git.autorefresh: poll the selected nested repository for status changes. */
  autorefresh: boolean
  /** git.autofetch: false disables background fetches; 'all' fetches every remote. */
  autofetch: boolean | 'all'
  /** git.autofetchPeriod: seconds between automatic fetches; raised to VS Code's 60s minimum. */
  autofetchPeriod: number
  /** git.ignoreSubmodules: how nested repo status treats submodule changes; null keeps Git defaults. */
  ignoreSubmodules: 'all' | 'dirty' | 'untracked' | null
  invalid: boolean
}

export const DEFAULT_FOLDER_GIT_SCAN_SETTINGS: FolderGitScanSettings = {
  scanEnabled: true,
  maxDepth: DEFAULT_MAX_DEPTH,
  ignoredFolders: [],
  scanRepositories: [],
  ignoredRelativeRepositories: [],
  ignoredAbsoluteRepositories: [],
  detectSubmodules: true,
  detectSubmodulesLimit: 20,
  detectWorktrees: false,
  detectWorktreesLimit: 50,
  autorefresh: true,
  autofetch: false,
  autofetchPeriod: 180,
  ignoreSubmodules: null,
  invalid: false
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readStringArray(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0)
    : []
}

/**
 * Resolves a folder-relative setting like path.join does, rejecting absolute paths and escapes.
 * Matching follows VS Code's case-insensitive comparison on Windows.
 */
function normalizeRelativePath(value: string, scope: readonly string[]): string[] | null {
  if (isAbsoluteRuntimePath(value)) {
    return null
  }
  const segments = [...scope]
  for (const segment of value.replace(/\\/g, '/').split('/')) {
    if (segment === '' || segment === '.') {
      continue
    }
    if (segment === '..') {
      if (segments.length === scope.length) {
        return null
      }
      segments.pop()
      continue
    }
    if (segment === '.git') {
      return null
    }
    segments.push(segment)
  }
  return segments
}

function relativePathKey(segments: readonly string[]): string {
  return nestedRepoPathKey(segments.join('/') || FOLDER_ROOT_REPO_PATH)
}

function readScanRepositories(value: unknown, scope: readonly string[]): string[] {
  return readStringArray(value).flatMap((entry) => {
    const segments = normalizeRelativePath(entry, scope)
    return segments?.length && segments.join('/') !== scope.join('/') ? [segments.join('/')] : []
  })
}

function readIgnoredRepositories(
  value: unknown,
  scope: readonly string[]
): {
  relative: string[]
  absolute: string[]
} {
  const relative: string[] = []
  const absolute: string[] = []
  for (const entry of readStringArray(value)) {
    if (isAbsoluteRuntimePath(entry)) {
      absolute.push(entry)
      continue
    }
    const segments = normalizeRelativePath(entry, scope)
    if (segments) {
      relative.push(relativePathKey(segments))
    }
  }
  return { relative, absolute }
}

function readMaxDepth(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_MAX_DEPTH
  }
  const depth = Math.trunc(value)
  return depth === -1 ? -1 : Math.max(0, depth)
}

function readCount(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(0, Math.trunc(value))
    : fallback
}

function readAutofetchPeriod(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(MIN_AUTOFETCH_PERIOD, Math.trunc(value))
    : DEFAULT_AUTOFETCH_PERIOD
}

function readIgnoreSubmodules(value: unknown): 'all' | 'dirty' | 'untracked' | null {
  if (value === true) {
    return 'all'
  }
  return value === 'all' || value === 'dirty' || value === 'untracked' ? value : null
}

export function parseFolderGitScanSettings(
  parsed: unknown,
  scope: readonly string[] = []
): FolderGitScanSettings {
  if (!isRecord(parsed)) {
    return { ...DEFAULT_FOLDER_GIT_SCAN_SETTINGS, invalid: true }
  }
  const detection = parsed['git.autoRepositoryDetection']
  const ignored = readIgnoredRepositories(parsed[IGNORED_REPOSITORIES_KEY], scope)
  return {
    scanEnabled: detection !== false,
    maxDepth: readMaxDepth(parsed['git.repositoryScanMaxDepth']),
    ignoredFolders: readStringArray(parsed['git.repositoryScanIgnoredFolders']),
    scanRepositories: readScanRepositories(parsed['git.scanRepositories'], scope),
    ignoredRelativeRepositories: ignored.relative,
    ignoredAbsoluteRepositories: ignored.absolute,
    detectSubmodules: parsed['git.detectSubmodules'] !== false,
    detectSubmodulesLimit: readCount(
      parsed['git.detectSubmodulesLimit'],
      DEFAULT_FOLDER_GIT_SCAN_SETTINGS.detectSubmodulesLimit
    ),
    detectWorktrees: parsed['git.detectWorktrees'] === true,
    detectWorktreesLimit: readCount(parsed['git.detectWorktreesLimit'], 50),
    autorefresh: parsed['git.autorefresh'] !== false,
    autofetch: parsed['git.autofetch'] === 'all' ? 'all' : parsed['git.autofetch'] === true,
    autofetchPeriod: readAutofetchPeriod(parsed['git.autofetchPeriod']),
    ignoreSubmodules: readIgnoreSubmodules(parsed['git.ignoreSubmodules']),
    invalid: false
  }
}

/** Stable across settings edits that leave the effective scan configuration unchanged. */
export function folderGitSettingsFingerprint(settings: Partial<FolderGitScanSettings>): string {
  return JSON.stringify({
    ...settings,
    ignoredFolders: settings.ignoredFolders && [...settings.ignoredFolders].sort(),
    scanRepositories: settings.scanRepositories && [...settings.scanRepositories].sort(),
    ignoredRelativeRepositories:
      settings.ignoredRelativeRepositories && [...settings.ignoredRelativeRepositories].sort(),
    ignoredAbsoluteRepositories:
      settings.ignoredAbsoluteRepositories && [...settings.ignoredAbsoluteRepositories].sort()
  })
}

const SCOPED_KEYS = {
  'git.autoRepositoryDetection': ['scanEnabled'],
  'git.repositoryScanMaxDepth': ['maxDepth'],
  'git.repositoryScanIgnoredFolders': ['ignoredFolders'],
  'git.scanRepositories': ['scanRepositories'],
  [IGNORED_REPOSITORIES_KEY]: ['ignoredRelativeRepositories', 'ignoredAbsoluteRepositories'],
  'git.detectSubmodules': ['detectSubmodules'],
  'git.detectSubmodulesLimit': ['detectSubmodulesLimit'],
  'git.detectWorktrees': ['detectWorktrees'],
  'git.detectWorktreesLimit': ['detectWorktreesLimit'],
  'git.autorefresh': ['autorefresh'],
  'git.autofetch': ['autofetch'],
  'git.autofetchPeriod': ['autofetchPeriod'],
  'git.ignoreSubmodules': ['ignoreSubmodules']
} as const satisfies Record<string, readonly (keyof FolderGitScanSettings)[]>

export type FolderGitSettingsDeclaration = {
  values: Partial<Omit<FolderGitScanSettings, 'invalid'>>
  invalid: boolean
  stamp?: string
}

const MISSING_SETTINGS: FolderGitSettingsDeclaration = { values: {}, invalid: false }

export async function readFolderGitSettingsDeclaration(
  folderPath: string,
  segments: readonly string[],
  signal?: AbortSignal,
  previous?: FolderGitSettingsDeclaration
): Promise<FolderGitSettingsDeclaration> {
  signal?.throwIfAborted()
  let content: string
  let stamp: string
  try {
    const path = join(folderPath, ...segments, FOLDER_GIT_SETTINGS_FILE)
    const { dev, ino, size, mtimeNs, ctimeNs } = await stat(path, { bigint: true })
    const canonical = await realpath(path)
    if (rawRelativePathInsideRoot(folderPath, canonical) === null) {
      return { values: {}, invalid: true }
    }
    stamp = `${canonical}\0${dev}:${ino}:${size}:${mtimeNs}:${ctimeNs}`
    if (previous?.stamp === stamp) {
      return previous
    }
    content = await readFile(canonical, { encoding: 'utf8', signal })
  } catch (error) {
    signal?.throwIfAborted()
    const code = error && typeof error === 'object' && 'code' in error ? error.code : undefined
    return code === 'ENOENT' ? MISSING_SETTINGS : { values: {}, invalid: true }
  }
  if (content.charCodeAt(0) === 0xfeff) {
    content = content.slice(1)
  }
  const errors: ParseError[] = []
  const parsed = parse(content, errors, { allowTrailingComma: true, disallowComments: false })
  if (errors.length > 0 || !isRecord(parsed)) {
    return { values: {}, invalid: true, stamp }
  }
  const settings = parseFolderGitScanSettings(parsed, segments)
  const values: FolderGitSettingsDeclaration['values'] = {}
  for (const [key, fields] of Object.entries(SCOPED_KEYS)) {
    if (Object.hasOwn(parsed, key)) {
      for (const field of fields) {
        Object.assign(values, { [field]: settings[field] })
      }
    }
  }
  return { values, invalid: false, stamp }
}

export async function readFolderGitScanSettings(
  folderPath: string,
  signal?: AbortSignal
): Promise<FolderGitScanSettings> {
  const { values, invalid } = await readFolderGitSettingsDeclaration(
    await realpath(folderPath),
    [],
    signal
  )
  return { ...DEFAULT_FOLDER_GIT_SCAN_SETTINGS, ...values, invalid }
}

/** git.scanRepositories paths, canonicalized and constrained to the declaring subtree. */
export async function resolveFolderGitScanRoots(
  folderPath: string,
  scope: readonly string[],
  scanRepositories: readonly string[],
  signal?: AbortSignal
): Promise<{ path: string; segments: string[] }[]> {
  const scopePath = join(folderPath, ...scope)
  const roots: { path: string; segments: string[] }[] = []
  const seen = new Set<string>()
  for (const relativePath of scanRepositories) {
    if (signal?.aborted) {
      break
    }
    const canonical = await realpath(resolve(folderPath, ...relativePath.split('/'))).catch(
      () => null
    )
    if (canonical && rawRelativePathInsideRoot(scopePath, canonical) && !seen.has(canonical)) {
      const segments = folderGitPathSegments(folderPath, canonical)
      if (segments?.length) {
        seen.add(canonical)
        roots.push({ path: canonical, segments })
      }
    }
  }
  return roots
}

export function folderGitPathSegments(folderPath: string, path: string): string[] | null {
  const inside = rawRelativePathInsideRoot(folderPath, path)
  return inside === null ? null : inside.split(sep === '\\' ? /[\\/]/ : '/').filter(Boolean)
}

/** Absolute git.ignoredRepositories entries compare by realpath, as VS Code does. */
export async function resolveFolderGitIgnoredRepositories(
  folderPath: string,
  scope: readonly string[],
  ignoredRepositories: readonly string[],
  signal?: AbortSignal
): Promise<string[]> {
  const scopePath = join(folderPath, ...scope)
  const relativePaths: string[] = []
  for (const repositoryPath of ignoredRepositories) {
    if (signal?.aborted) {
      break
    }
    const canonical = await realpath(repositoryPath).catch(() => null)
    if (canonical && rawRelativePathInsideRoot(scopePath, canonical) !== null) {
      const segments = folderGitPathSegments(folderPath, canonical)
      if (segments) {
        relativePaths.push(relativePathKey(segments))
      }
    }
  }
  return relativePaths
}
