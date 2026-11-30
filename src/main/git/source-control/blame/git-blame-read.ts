import { stat } from 'node:fs/promises'
import { resolveWorktreeHostPath } from '../../../../shared/git/metadata/git-metadata-path'
import { basename, dirname, join } from 'node:path'
import type {
  GitBlameResult,
  GitBlameWorkingTree
} from '../../../../shared/git/blame/git-blame-types'
import { parseGitBlameIncremental } from '../../../../shared/git/blame/git-blame-incremental-parser'
import { InFlightPromiseDedupe } from '../../../../shared/concurrency/in-flight-promise-dedupe'
import {
  type GitRuntimeOptions,
  gitReadOptionsForWorktree
} from '../../command-runner/git-runtime-options'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { isMaxBufferOverflowError } from '../../command-runner/process-capture/max-buffer-overflow'
import {
  readGitBlobAtIndexPath,
  readGitBlobAtOidPath,
  type BlobConversion
} from '../diffs/git-blob-read'
import { literalPathspec } from '../git-pathspec'
import { readGitCommandFailureStderr } from '../../../../shared/git/commands/git-command-failure-text'
import { GitBlameResultCache } from './git-blame-result-cache'
import { getCachedGitCurrentUser } from '../git-current-user'
import { addWslEnvKeys } from '../../../../shared/shell/wsl/wsl-env'

const UNAVAILABLE: GitBlameResult = { kind: 'unavailable' }
// No filter or textconv pass, and no attribute lookup to decide one.
const RAW_BLOB: BlobConversion = { mode: 'checkout', hasDriver: Promise.resolve(false) }

// Keyed by commit, so entries never go stale; HEAD moving produces a new key.
const blameCache = new GitBlameResultCache()
const blameReadDedupe = new InFlightPromiseDedupe<GitBlameResult>(180_000)

/**
 * Blame `filePath` as committed at HEAD. Git runs from the file's own directory so it finds the
 * repo that owns the file, which may be a child repo of a folder workspace. With `revision`, blame
 * the file as committed there instead; its directory may no longer exist, so git runs from
 * `worktreePath` and the working tree is not read.
 */
export async function getBlame(
  worktreePath: string,
  filePath: string,
  options: GitRuntimeOptions = {},
  knownHeadOid?: string,
  includeWorkingTree?: boolean,
  revision?: string
): Promise<GitBlameResult> {
  const fileDir = revision ? worktreePath : join(worktreePath, dirname(filePath))
  const fileName = revision ? filePath : basename(filePath)
  const readWorkingTree = includeWorkingTree && !revision
  const [head, workingTree, worktreeMtime] = await Promise.all([
    resolveHead(fileDir, options, revision),
    readWorkingTree ? readBlameWorkingTree(fileDir, fileName, options) : undefined,
    readWorkingTree ? readWorktreeMtime(join(fileDir, fileName), options) : undefined
  ])
  const worktree = { ...workingTree, ...(worktreeMtime === undefined ? {} : { worktreeMtime }) }
  if (!head) {
    return workingTree ? { kind: 'untracked', ...worktree } : UNAVAILABLE
  }
  const repoRoot = head.prefix
    .split('/')
    .filter(Boolean)
    .reduce((dir) => dirname(dir), fileDir)
  const user = getCachedGitCurrentUser(repoRoot, { ...options, admissionTier: 'background' })
  // Unshallowing keeps HEAD but changes blame, so shallowness is part of the baseline identity.
  const baseline = head.shallow ? `${head.oid}+shallow` : head.oid
  if (baseline === knownHeadOid) {
    return { kind: 'unchanged', ...worktree, currentUser: (await user) ?? null }
  }
  const repoPath = `${head.prefix}${fileName}`
  const key = `${head.commonDir}\0${baseline}\0${repoPath}`
  const cached = blameCache.get(key)
  const result =
    cached ??
    (await blameReadDedupe.run(key, async () => {
      const result = await readBlame(fileDir, fileName, repoPath, head.oid, options)
      if (result.kind === 'ready') {
        result.headOid = baseline
      }
      if (result.kind !== 'unavailable') {
        blameCache.set(key, result)
      }
      return result
    }))
  return { ...result, ...worktree, currentUser: (await user) ?? null }
}

async function readWorktreeMtime(
  filePath: string,
  options: GitRuntimeOptions
): Promise<number | undefined> {
  const hostPath = resolveWorktreeHostPath(filePath, options)
  return hostPath ? (await stat(hostPath).catch(() => undefined))?.mtimeMs : undefined
}

async function readBlameWorkingTree(
  fileDir: string,
  fileName: string,
  options: GitRuntimeOptions
): Promise<GitBlameWorkingTree | undefined> {
  const readOptions = { ...options, admissionTier: options.admissionTier ?? 'background' }
  try {
    const { stdout } = await gitExecFileAsync(
      [
        'diff',
        '--cached',
        '--raw',
        '-z',
        '--no-relative',
        '--no-renames',
        '--',
        literalPathspec(fileName, fileDir, options)
      ],
      gitReadOptionsForWorktree(fileDir, readOptions)
    )
    const [header, repoPath] = stdout.split('\0', 2)
    if (header.endsWith(' U')) {
      return { workingTreeState: 'conflict' }
    }
    if (repoPath && / [AMT]$/.test(header)) {
      const blob = await readGitBlobAtIndexPath(fileDir, repoPath, readOptions, RAW_BLOB)
      if (blob.exists && !blob.isBinary && !blob.tooLarge && !blob.failed) {
        return { workingTreeState: 'working', indexText: blob.content }
      }
    }
    return { workingTreeState: 'working' }
  } catch {
    return undefined
  }
}

async function resolveHead(
  fileDir: string,
  options: GitRuntimeOptions,
  revision = 'HEAD'
): Promise<{ oid: string; commonDir: string; prefix: string; shallow: boolean } | null> {
  try {
    const { stdout } = await gitExecFileAsync(
      [
        'rev-parse',
        '--git-common-dir',
        '--show-prefix',
        '--is-shallow-repository',
        '--verify',
        '--quiet',
        `${revision}^{commit}`
      ],
      gitReadOptionsForWorktree(fileDir, options)
    )
    // The prefix line is empty at the repo root, so split without trimming inner lines.
    const [commonDir, prefix, shallow, oid] = stdout
      .replace(/\r/g, '')
      .replace(/\n$/, '')
      .split('\n')
    if (!commonDir || prefix === undefined || !oid) {
      return null
    }
    const isAbsolute = /^([a-zA-Z]:)?[\\/]/.test(commonDir)
    return {
      oid,
      prefix,
      commonDir: isAbsolute ? commonDir : `${fileDir}/${commonDir}`,
      shallow: shallow === 'true'
    }
  } catch {
    // No commits yet, or not inside a repository.
    return null
  }
}

function withoutGlobalGitConfig(): NodeJS.ProcessEnv {
  const env = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' }
  // WSL git only sees variables listed in WSLENV.
  addWslEnvKeys(env, ['GIT_CONFIG_GLOBAL'])
  return env
}

export async function runBlame(
  fileDir: string,
  fileName: string,
  oid: string,
  options: GitRuntimeOptions,
  line?: number,
  withoutGlobalConfig = false
): Promise<{ stdout: string } | 'too-large' | null> {
  try {
    const { stdout } = await gitExecFileAsync(
      // Source-line coordinates: a textconv driver would renumber lines away from headText.
      [
        '-c',
        'core.quotePath=false',
        'blame',
        '--root',
        '--incremental',
        '--no-textconv',
        ...(line === undefined ? [] : ['-L', `${line},${line}`]),
        oid,
        '--',
        fileName
      ],
      {
        ...gitReadOptionsForWorktree(fileDir, options),
        ...(withoutGlobalConfig ? { env: withoutGlobalGitConfig() } : {})
      }
    )
    return { stdout }
  } catch (error) {
    if (isMaxBufferOverflowError(error)) {
      return 'too-large'
    }
    // A global blame.ignoreRevsFile naming a file this repo lacks fails every blame, and git can't
    // clear that multi-valued key from the command line, so retry once without global config.
    const stderr = readGitCommandFailureStderr(error) ?? ''
    if (!withoutGlobalConfig && stderr.includes('could not open object name list')) {
      return runBlame(fileDir, fileName, oid, options, line, true)
    }
    return null
  }
}

async function readBlame(
  fileDir: string,
  fileName: string,
  repoPath: string,
  oid: string,
  options: GitRuntimeOptions
): Promise<GitBlameResult> {
  const readOptions = { ...options, admissionTier: options.admissionTier ?? 'background' }
  // The raw blob, in the same line coordinates as `blame --no-textconv`; filtered lines read as
  // edits rather than shifting attribution. `oid:path` is repo-root relative from any cwd.
  const blobRead = readGitBlobAtOidPath(fileDir, oid, repoPath, readOptions, RAW_BLOB)
  const [blob, blameOutput] = await Promise.all([
    blobRead,
    runBlame(fileDir, fileName, oid, readOptions)
  ])

  if (blob.tooLarge || blameOutput === 'too-large') {
    return { kind: 'too-large' }
  }
  if (!blob.exists) {
    return blob.failed ? UNAVAILABLE : { kind: 'untracked' }
  }
  if (blob.isBinary || blameOutput === null) {
    return UNAVAILABLE
  }
  return {
    kind: 'ready',
    headOid: oid,
    headText: blob.content,
    ...parseGitBlameIncremental(blameOutput.stdout)
  }
}
