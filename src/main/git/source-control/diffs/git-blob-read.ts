import { readFile, stat } from 'node:fs/promises'
import { isMissingGitBlobPath } from '../../../../shared/git/diff/git-blob-absence'
import { readGitCommandFailureStderr } from '../../../../shared/git/commands/git-command-failure-text'

import {
  type GitRuntimeOptions,
  gitReadOptionsForWorktree
} from '../../command-runner/git-runtime-options'
import { gitExecFileAsyncBuffer } from '../../command-runner/git-exec-file'
import { offlineGitEnv } from '../../command-runner/git-environment/git-process-env'
import { isMaxBufferOverflowError } from '../../command-runner/process-capture/max-buffer-overflow'
import { MAX_GIT_SHOW_BYTES } from '../git-show-max-bytes'
import { gitReportedPath, literalPathspec } from '../git-pathspec'
import { hasTextconvDriver, resolveCheckoutFilter } from './textconv-driver'
import type { GitDiffEncodingOptions } from '../../../../shared/git/diff/git-diff-encoding'
import { decodeGitDiffBlob } from './git-diff-text-encoding'
import { tryReadGitBlobFromBatchPool } from './git-cat-file-batch-pool'
import { subprojectCommitText } from '../submodules/submodule-gitlink-oid'

export type GitDiffReadOptions = GitRuntimeOptions & GitDiffEncodingOptions

export type GitBlobReadResult = {
  content: string
  isBinary: boolean
  exists: boolean
  utf8DiskSignature?: () => Promise<string>
  /** Unknown presence: never cache a diff whose empty side came from an incomplete read. */
  failed?: boolean
  /** Past MAX_GIT_SHOW_BYTES: left unread and reported binary, so older diff readers stay safe. */
  tooLarge?: boolean
  /** Checkout conversion (`cat-file --filters`) failed, so `content` is the raw blob for display only. */
  conversionFailed?: boolean
}

const TOO_LARGE_BLOB: GitBlobReadResult = {
  content: '',
  isBinary: true,
  exists: true,
  tooLarge: true
}

/**
 * How a converted path is shown: `textconv` is the text `git diff` shows (read-only sides);
 * `checkout` is what checkout writes (clean/smudge filters and textconv fallback), so reverts
 * into an editable side restore real bytes.
 */
export type BlobConversion = {
  mode: 'textconv' | 'checkout'
  hasDriver: Promise<boolean>
  /** Named `filter=<driver>` on checkout mode so optional filters fail closed via `-c filter.<driver>.required=true`. */
  filterDriver?: Promise<string | undefined>
}
type GitBlobConversion = BlobConversion | { mode: 'raw' }

/** Start one driver lookup to share between both sides of a diff. */
export function blobConversion(
  worktreePath: string,
  filePath: string,
  options: GitRuntimeOptions,
  mode: BlobConversion['mode'] = 'textconv'
): BlobConversion {
  if (mode === 'checkout') {
    const info = resolveCheckoutFilter(worktreePath, filePath, options)
    return {
      mode,
      hasDriver: info.then((result) => result.hasDriver),
      filterDriver: info.then((result) => result.filterDriver)
    }
  }
  return {
    mode,
    hasDriver: hasTextconvDriver(worktreePath, filePath, options)
  }
}

/** Omitting `conversion` looks up the path's driver and applies textconv. */
export function readGitBlobAtIndexPath(
  worktreePath: string,
  filePath: string,
  options: GitDiffReadOptions = {},
  conversion?: GitBlobConversion,
  retainUtf8DiskSignature = false
): Promise<GitBlobReadResult> {
  return readGitBlob(
    worktreePath,
    undefined,
    filePath,
    options,
    conversion,
    retainUtf8DiskSignature
  )
}

export function readGitBlobAtOidPath(
  worktreePath: string,
  oid: string,
  filePath: string,
  options: GitDiffReadOptions = {},
  conversion?: GitBlobConversion
): Promise<GitBlobReadResult> {
  return readGitBlob(worktreePath, oid, filePath, options, conversion)
}

/** For fixed commit and branch diffs: an unreadable side throws instead of showing an empty file. */
export async function readComparedBlobAtOidPath(
  worktreePath: string,
  oid: string,
  filePath: string,
  options: GitDiffReadOptions,
  conversion: BlobConversion
): Promise<GitBlobReadResult> {
  const blob = await readGitBlob(worktreePath, oid, filePath, options, conversion)
  if (!blob.failed) {
    return blob
  }
  // Gitlinks and directories have no blob; a gitlink shows its pointer as the working-tree diff does.
  const entry = await readTreeEntry(worktreePath, oid, filePath, options)
  if (entry?.type === 'commit') {
    return { content: subprojectCommitText(entry.oid), isBinary: false, exists: true }
  }
  if (entry?.type === 'tree') {
    return blob
  }
  options.signal?.throwIfAborted()
  throw new Error(`Git could not read ${filePath} at ${oid.slice(0, 7)}.`)
}

/** Runs only after a failed read. */
async function readTreeEntry(
  worktreePath: string,
  oid: string,
  filePath: string,
  options: GitRuntimeOptions
): Promise<{ type: string; oid: string } | undefined> {
  const stdout = await listPathEntry(
    worktreePath,
    oid,
    gitReportedPath(filePath, worktreePath, options),
    options,
    // The failed read already tried any partial-clone fetch; don't wait on the network again.
    offlineGitEnv()
  )
  // `<mode> SP <type> SP <oid> TAB <path>`
  const match = stdout?.toString('utf8').match(/^\d+ (\w+) ([0-9a-f]+)\t/)
  return match ? { type: match[1], oid: match[2] } : undefined
}

async function readGitBlob(
  worktreePath: string,
  oid: string | undefined,
  filePath: string,
  options: GitDiffReadOptions,
  conversion: GitBlobConversion | undefined,
  retainUtf8DiskSignature = false
): Promise<GitBlobReadResult> {
  // Blob specs need '/', but only Windows and WSL treat '\\' as a separator.
  const gitPath = gitReportedPath(filePath, worktreePath, options)
  // Peeling reads the tree, so "path does not exist in <rev>" cannot come from a missing commit.
  const rev = oid === undefined ? undefined : `${oid}^{tree}`
  const spec = `${rev ?? ''}:${gitPath}`
  const readOptions = {
    ...gitReadOptionsForWorktree(worktreePath, options),
    maxBuffer: MAX_GIT_SHOW_BYTES
  }
  const selectedConversion = conversion ?? blobConversion(worktreePath, filePath, options)
  let raw: Buffer | null = null
  const batched = await tryReadGitBlobFromBatchPool({
    worktreePath,
    oid,
    spec,
    maxBytes: MAX_GIT_SHOW_BYTES,
    options
  })
  if (batched.kind === 'too-large') {
    return TOO_LARGE_BLOB
  }
  if (batched.kind === 'blob') {
    raw = batched.buffer
  }
  if (raw === null) {
    try {
      // The raw read proves a blob is there: `cat-file --textconv` would print a tree listing.
      raw = (await gitExecFileAsyncBuffer(['cat-file', 'blob', '--', spec], readOptions)).stdout
    } catch (error) {
      if (isMaxBufferOverflowError(error)) {
        return TOO_LARGE_BLOB
      }
      return {
        content: '',
        isBinary: false,
        exists: false,
        failed: !(await verifyMissingBlobPath(error, worktreePath, gitPath, options, rev))
      }
    }
  }
  if (selectedConversion.mode === 'raw') {
    return decodeGitDiffBlob(raw, filePath, undefined)
  }
  const { mode, hasDriver, filterDriver } = selectedConversion
  const retainSignature = retainUtf8DiskSignature || mode === 'checkout'
  if (!(await hasDriver)) {
    return decodeGitDiffBlob(raw, filePath, options, retainSignature)
  }
  const driver = mode === 'checkout' ? await filterDriver : undefined
  const requiredFilterArgs =
    driver && !driver.includes('=') && !driver.includes('\n')
      ? ['-c', `filter.${driver}.required=true`]
      : []
  try {
    const { stdout } = await gitExecFileAsyncBuffer(
      [
        ...requiredFilterArgs,
        'cat-file',
        mode === 'checkout' ? '--filters' : '--textconv',
        '--',
        spec
      ],
      readOptions
    )
    return await decodeGitDiffBlob(stdout, filePath, options, retainSignature)
  } catch (error) {
    if (isMaxBufferOverflowError(error)) {
      return TOO_LARGE_BLOB
    }
    // A driver or filter missing from this host's PATH, or failing, must not hide the stored blob.
    return {
      ...(await decodeGitDiffBlob(raw, filePath, options, retainSignature)),
      exists: true,
      ...(mode === 'checkout' ? { conversionFailed: true } : {})
    }
  }
}

async function verifyMissingBlobPath(
  error: unknown,
  worktreePath: string,
  gitPath: string,
  options: GitRuntimeOptions,
  rev?: string
): Promise<boolean> {
  if (isMissingGitBlobPath(error, gitPath, rev)) {
    return true
  }
  if (
    typeof error !== 'object' ||
    error === null ||
    !('code' in error) ||
    error.code !== 128 ||
    options.signal?.aborted
  ) {
    return false
  }
  const stderr = readGitCommandFailureStderr(error)?.replace(/\r?\n$/, '')
  if (
    stderr !== `fatal: Not a valid object name ${rev ?? ''}:${gitPath}` &&
    !(rev === 'HEAD^{tree}' && stderr === "fatal: invalid object name 'HEAD^{tree}'.")
  ) {
    return false
  }
  const entry = await listPathEntry(worktreePath, rev, gitPath, options)
  if (entry !== undefined) {
    return entry.length === 0
  }
  if (rev !== 'HEAD^{tree}') {
    return false
  }
  // An unborn HEAD names a branch without a ref. A present ref with an unreadable tree is not absence.
  const readOptions = gitReadOptionsForWorktree(worktreePath, options)
  try {
    const { stdout } = await gitExecFileAsyncBuffer(
      ['symbolic-ref', '--quiet', 'HEAD'],
      readOptions
    )
    return await gitExecFileAsyncBuffer(
      ['show-ref', '--verify', '--quiet', stdout.toString('utf8').trimEnd()],
      readOptions
    ).then(
      () => false,
      (error: unknown) =>
        typeof error === 'object' && error !== null && 'code' in error && error.code === 1
    )
  } catch {
    return false
  }
}

/** The index entry (no `rev`) or tree entry at `gitPath`; undefined when Git could not list it. */
async function listPathEntry(
  worktreePath: string,
  rev: string | undefined,
  gitPath: string,
  options: GitRuntimeOptions,
  env?: NodeJS.ProcessEnv
): Promise<Buffer | undefined> {
  if (rev?.startsWith('-')) {
    return undefined
  }
  const pathspec = literalPathspec(gitPath, worktreePath, options)
  try {
    const { stdout } = await gitExecFileAsyncBuffer(
      rev === undefined
        ? ['ls-files', '--stage', '-z', '--', pathspec]
        : ['ls-tree', '-z', rev, '--', pathspec],
      { ...gitReadOptionsForWorktree(worktreePath, options), env, maxBuffer: MAX_GIT_SHOW_BYTES }
    )
    return stdout
  } catch {
    return undefined
  }
}

export async function readWorkingTreeFile(
  filePath: string,
  options: GitDiffEncodingOptions = {}
): Promise<GitBlobReadResult> {
  let fileStat
  try {
    fileStat = await stat(filePath)
  } catch (error) {
    // Only ENOENT proves deletion; other stat errors leave presence unknown.
    const missing = (error as NodeJS.ErrnoException)?.code === 'ENOENT'
    return { content: '', isBinary: false, exists: !missing, ...(missing ? {} : { failed: true }) }
  }
  if (!fileStat.isFile()) {
    return { content: '', isBinary: false, exists: false }
  }
  if (fileStat.size > MAX_GIT_SHOW_BYTES) {
    // Mirror the Git buffer cap so filesystem reads cannot load huge assets.
    return TOO_LARGE_BLOB
  }
  try {
    const buffer = await readFile(filePath)
    return await decodeGitDiffBlob(buffer, filePath, options, true)
  } catch {
    return { content: '', isBinary: false, exists: true, failed: true }
  }
}
