import { readFileSync, realpathSync, statSync, type Stats } from 'node:fs'
import { readFile, realpath, stat } from 'node:fs/promises'
import { resolveRealPathSync } from '../../../../shared/file-access/real-path-sync'
import { dirname, isAbsolute, join, relative } from 'node:path'
import { normalizeRuntimePathSeparators } from '../../../../shared/file-access/cross-platform-path'
import { resolveGitMetadataPath } from '../../../../shared/git/metadata/git-metadata-path'
import { parseGitdirMarkerPayload } from '../../../../shared/git/metadata/gitdir-marker-payload'

export type GitMarkerScanResult =
  | { status: 'valid'; rootPath: string }
  | { status: 'absent' | 'invalid' }

type MarkerRead = { kind: 'stat' | 'text' | 'realpath' | 'resolve'; path: string }
type MarkerReadResult = { stat?: Stats; text?: string | null }
type MarkerReads<T> = Generator<MarkerRead, T, MarkerReadResult>

/** Keep both entry points on the same fallback rules when Git cannot answer cleanly. */
export function scanGitMarkerSync(path: string): GitMarkerScanResult {
  const reads = scanGitMarker(path)
  let step = reads.next()
  while (!step.done) {
    try {
      step = reads.next(readMarkerSync(step.value))
    } catch (error) {
      step = reads.throw(error)
    }
  }
  return step.value
}

export async function scanGitMarkerAsync(path: string): Promise<GitMarkerScanResult> {
  const reads = scanGitMarker(path)
  let step = reads.next()
  while (!step.done) {
    try {
      step = reads.next(await readMarker(step.value))
    } catch (error) {
      step = reads.throw(error)
    }
  }
  return step.value
}

function readMarkerSync({ kind, path }: MarkerRead): MarkerReadResult {
  switch (kind) {
    case 'stat':
      return { stat: statSync(path) }
    case 'text':
      return { text: readFileSync(path, 'utf8') }
    case 'realpath':
      return { text: realpathSync.native(path) }
    case 'resolve':
      return { text: resolveRealPathSync(path) }
  }
}

async function readMarker({ kind, path }: MarkerRead): Promise<MarkerReadResult> {
  switch (kind) {
    case 'stat':
      return { stat: await stat(path) }
    case 'text':
      return { text: await readFile(path, 'utf8') }
    case 'realpath':
      return { text: await realpath(path) }
    case 'resolve':
      return { text: await realpath(path).catch(() => null) }
  }
}

function* scanGitMarker(path: string): MarkerReads<GitMarkerScanResult> {
  const realPath = (yield { kind: 'resolve', path }).text
  if (realPath && realPath !== path) {
    const lexicalScan = yield* scanGitMarkerAncestors(path)
    const realPathScan = yield* scanGitMarkerAncestors(realPath)
    if (
      lexicalScan.status === 'valid' &&
      realPathScan.status === 'valid' &&
      (yield* pathsReferToSameEntry(lexicalScan.rootPath, realPathScan.rootPath))
    ) {
      // Why: preserve lexical spellings, but let a cross-repo symlink bind to its real target.
      return lexicalScan
    }
    return realPathScan
  }
  return yield* scanGitMarkerAncestors(path)
}

function* scanGitMarkerAncestors(path: string): MarkerReads<GitMarkerScanResult> {
  for (const candidate of ancestorDirectories(path)) {
    if (!(yield* isInsideDotGitMarker(candidate, path))) {
      const worktreeMarker = yield* scanWorktreeMarker(candidate)
      if (worktreeMarker.status !== 'absent') {
        return worktreeMarker
      }
    }
    if (yield* hasValidBareRepoMarker(candidate)) {
      return { status: 'valid', rootPath: candidate }
    }
  }
  return { status: 'absent' }
}

export function ancestorDirectories(path: string): string[] {
  const directories: string[] = []
  let current = path
  while (true) {
    directories.push(current)
    const parent = dirname(current)
    if (parent === current) {
      return directories
    }
    current = parent
  }
}

function* isInsideDotGitMarker(rootPath: string, targetPath: string): MarkerReads<boolean> {
  const relativePath = relative(rootPath, targetPath)
  if (!relativePath || relativePath.startsWith('..') || isAbsolute(relativePath)) {
    return false
  }
  const firstSegment = relativePath.split(/[\\/]+/)[0]
  if (firstSegment === '.git') {
    return true
  }
  if (firstSegment.toLowerCase() !== '.git') {
    return false
  }
  return yield* pathsReferToSameEntry(join(rootPath, firstSegment), join(rootPath, '.git'))
}

function* pathsReferToSameEntry(leftPath: string, rightPath: string): MarkerReads<boolean> {
  try {
    const leftStat = (yield { kind: 'stat', path: leftPath }).stat!
    const rightStat = (yield { kind: 'stat', path: rightPath }).stat!
    if (leftStat.ino !== 0 && leftStat.dev === rightStat.dev && leftStat.ino === rightStat.ino) {
      return true
    }
    const leftRealPath = normalizeRuntimePathSeparators(
      (yield { kind: 'realpath', path: leftPath }).text!
    )
    const rightRealPath = normalizeRuntimePathSeparators(
      (yield { kind: 'realpath', path: rightPath }).text!
    )
    return process.platform === 'win32'
      ? leftRealPath.toLowerCase() === rightRealPath.toLowerCase()
      : leftRealPath === rightRealPath
  } catch {
    return false
  }
}

function* scanWorktreeMarker(worktreePath: string): MarkerReads<GitMarkerScanResult> {
  const dotGit = join(worktreePath, '.git')
  let marker: Stats
  try {
    marker = (yield { kind: 'stat', path: dotGit }).stat!
  } catch {
    return { status: 'absent' }
  }

  if (marker.isDirectory()) {
    return (yield* hasValidGitDirectory(dotGit))
      ? { status: 'valid', rootPath: worktreePath }
      : { status: 'invalid' }
  }
  if (marker.isFile()) {
    let gitDir: string | null
    try {
      gitDir = parseGitdirFile(worktreePath, (yield { kind: 'text', path: dotGit }).text!)
    } catch {
      return { status: 'invalid' }
    }
    return gitDir !== null && (yield* hasValidGitDirectory(gitDir))
      ? { status: 'valid', rootPath: worktreePath }
      : { status: 'invalid' }
  }
  return { status: 'invalid' }
}

function parseGitdirFile(basePath: string, content: string): string | null {
  const payload = parseGitdirMarkerPayload(content)
  return payload === null ? null : resolveGitMetadataPath(basePath, payload)
}

function* hasValidGitDirectory(gitDir: string): MarkerReads<boolean> {
  return (
    (yield* hasValidCommonGitDirectory(gitDir)) ||
    (yield* hasValidLinkedWorktreeGitDirectory(gitDir))
  )
}

function* hasValidCommonGitDirectory(gitDir: string): MarkerReads<boolean> {
  try {
    return (
      (yield { kind: 'stat', path: join(gitDir, 'HEAD') }).stat!.isFile() &&
      (yield { kind: 'stat', path: join(gitDir, 'objects') }).stat!.isDirectory() &&
      (yield { kind: 'stat', path: join(gitDir, 'refs') }).stat!.isDirectory()
    )
  } catch {
    return false
  }
}

function* hasValidLinkedWorktreeGitDirectory(gitDir: string): MarkerReads<boolean> {
  try {
    if (
      !(yield { kind: 'stat', path: join(gitDir, 'HEAD') }).stat!.isFile() ||
      !(yield { kind: 'stat', path: join(gitDir, 'commondir') }).stat!.isFile()
    ) {
      return false
    }
    const commonDir = resolveGitMetadataPath(
      gitDir,
      (yield { kind: 'text', path: join(gitDir, 'commondir') }).text!
    )
    return commonDir !== null && (yield* hasValidCommonGitDirectory(commonDir))
  } catch {
    return false
  }
}

function* hasValidBareRepoMarker(path: string): MarkerReads<boolean> {
  return (yield* hasValidCommonGitDirectory(path)) && !(yield* gitConfigDeclaresNonBare(path))
}

function* gitConfigDeclaresNonBare(gitDir: string): MarkerReads<boolean> {
  try {
    const config = (yield { kind: 'text', path: join(gitDir, 'config') }).text!
    let inCoreSection = false
    for (const line of config.split(/\r?\n/)) {
      const section = line.match(/^\s*\[([^\]]+)\]/)
      if (section) {
        inCoreSection = section[1].trim().toLowerCase() === 'core'
        continue
      }
      const bare = line.match(/^\s*bare\s*=\s*(.*?)\s*$/i)
      if (inCoreSection && bare) {
        return isGitBooleanFalse(normalizeGitConfigValue(bare[1]))
      }
    }
    return false
  } catch {
    return false
  }
}

function normalizeGitConfigValue(value: string): string {
  const unescaped = stripGitConfigInlineComment(value).trim().replace(/\\"/g, '"')
  if (
    unescaped.length >= 2 &&
    ((unescaped.startsWith('"') && unescaped.endsWith('"')) ||
      (unescaped.startsWith("'") && unescaped.endsWith("'")))
  ) {
    return unescaped.slice(1, -1)
  }
  return unescaped
}

function stripGitConfigInlineComment(value: string): string {
  let quote: '"' | "'" | null = null
  let escaped = false
  for (let i = 0; i < value.length; i++) {
    const char = value[i]
    if (escaped) {
      escaped = false
      continue
    }
    if (char === '\\') {
      escaped = true
      continue
    }
    if (quote) {
      if (char === quote) {
        quote = null
      }
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      continue
    }
    if (char === '#' || char === ';') {
      return value.slice(0, i)
    }
  }
  return value
}

function isGitBooleanFalse(value: string): boolean {
  return ['', 'false', 'no', 'off', '0'].includes(value.toLowerCase())
}
