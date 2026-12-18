import { lstat, readlink } from 'node:fs/promises'
import * as path from 'node:path'
import type { GitRefWorkingTreeDiffResult } from '../../../../shared/git/diff/git-diff-compare-types'
import { resolveWorktreeHostPath } from '../../../../shared/git/metadata/git-metadata-path'
import {
  type GitRuntimeOptions,
  gitReadOptionsForWorktree
} from '../../command-runner/git-runtime-options'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { withGitFailureMessage } from '../../command-runner/git-failure-diagnostic'
import { literalPathspec } from '../git-pathspec'
import { buildDiffResult } from '../diffs/diff-result'
import {
  blobConversion,
  type GitBlobReadResult,
  readGitBlobAtOidPath,
  readWorkingTreeFile
} from '../diffs/git-blob-read'
import { listSubmodulePaths, resolveSubmoduleWorktreePath } from '../submodules/submodule-paths'
import { buildSubmodulePointerDiff } from '../submodules/submodule-diff'

const MISSING: GitBlobReadResult = { content: '', isBinary: false, exists: false }

/** The ref's tree entry for `filePath`, or null when the ref has no such path. */
async function readTreeEntryMode(
  worktreePath: string,
  commitOid: string,
  filePath: string,
  options: GitRuntimeOptions
): Promise<{ mode: string; oid: string } | null> {
  const { stdout } = await withGitFailureMessage(`Git could not read ${filePath}.`, () =>
    gitExecFileAsync(
      ['ls-tree', '-z', commitOid, '--', literalPathspec(filePath, worktreePath, options)],
      gitReadOptionsForWorktree(worktreePath, options)
    )
  )
  const record = stdout.split('\0').find((line) => line.endsWith(`\t${filePath}`))
  const match = record && /^([0-7]{6}) \w+ ([0-9a-f]+)\t/.exec(record)
  return match ? { mode: match[1]!, oid: match[2]! } : null
}

async function readRefSide(
  worktreePath: string,
  commitOid: string,
  leftPath: string,
  entry: { mode: string; oid: string } | null,
  options: GitRuntimeOptions
): Promise<GitBlobReadResult> {
  if (!entry) {
    return MISSING
  }
  if (entry.mode === '120000') {
    // A symbolic link's blob is its target; checkout filters do not apply to it.
    const { stdout } = await withGitFailureMessage(`Git could not read ${leftPath}.`, () =>
      gitExecFileAsync(
        ['cat-file', 'blob', entry.oid],
        gitReadOptionsForWorktree(worktreePath, options)
      )
    )
    return { content: stdout, isBinary: false, exists: true }
  }
  // The ref side is shown as checkout writes it, since the working-tree side is editable.
  const conversion = blobConversion(worktreePath, leftPath, options, 'checkout')
  const blob = await readGitBlobAtOidPath(worktreePath, commitOid, leftPath, options, conversion)
  if (blob.failed) {
    throw new Error(`Git could not read ${leftPath} at the compared commit.`)
  }
  return blob
}

/** Read the working-tree side as it is on disk; a failed read is an error, never an empty file. */
async function readDiskSide(
  diskPath: string,
  filePath: string
): Promise<{ blob: GitBlobReadResult; editable: boolean }> {
  const failed = (): Error => new Error(`Orca could not read ${filePath} from the working tree.`)
  const stat = await lstat(diskPath).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      return null
    }
    throw failed()
  })
  if (!stat) {
    return { blob: MISSING, editable: false }
  }
  if (stat.isSymbolicLink()) {
    const target = await readlink(diskPath).catch(() => {
      throw failed()
    })
    return { blob: { content: target, isBinary: false, exists: true }, editable: false }
  }
  if (!stat.isFile()) {
    return { blob: { content: '', isBinary: false, exists: true }, editable: false }
  }
  const blob = await readWorkingTreeFile(diskPath)
  if (blob.failed) {
    throw failed()
  }
  return { blob, editable: blob.exists && !blob.isBinary && blob.tooLarge !== true }
}

/**
 * Left: the ref's `oldPath ?? filePath` at `commitOid`; right: the working-tree file. Only an existing
 * regular text file is editable; links, gitlinks, directories and missing paths are shown read-only.
 */
export async function getRefWorkingTreeDiff(
  worktreePath: string,
  args: { commitOid: string; filePath: string; oldPath?: string },
  options: GitRuntimeOptions = {}
): Promise<GitRefWorkingTreeDiffResult> {
  const { commitOid, filePath } = args
  const leftPath = args.oldPath ?? filePath
  // WSL Git can use a Linux cwd while Node needs its Win32 spelling.
  const hostWorktreePath = resolveWorktreeHostPath(worktreePath, options)
  if (!hostWorktreePath) {
    throw new Error(`Orca could not read ${filePath} from the working tree.`)
  }
  const [leftEntry, submodulePaths] = await Promise.all([
    readTreeEntryMode(worktreePath, commitOid, leftPath, options),
    listSubmodulePaths(worktreePath, options)
  ])
  if (leftEntry?.mode === '160000' || submodulePaths.includes(filePath)) {
    const pointer = await buildSubmodulePointerDiff(
      worktreePath,
      filePath,
      false,
      true,
      options,
      resolveSubmoduleWorktreePath(worktreePath, filePath),
      commitOid
    )
    return { ...pointer, workingTreeEditable: false }
  }
  const [left, right] = await Promise.all([
    readRefSide(worktreePath, commitOid, leftPath, leftEntry, options),
    readDiskSide(path.join(hostWorktreePath, filePath), filePath)
  ])
  const result = buildDiffResult(
    left.content,
    right.blob.content,
    left.isBinary,
    right.blob.isBinary,
    filePath,
    left.tooLarge === true || right.blob.tooLarge === true
  )
  const workingTreeEditable = right.editable
  if (result.kind === 'binary' && !right.blob.exists) {
    return { ...result, modifiedDeleted: true, workingTreeEditable }
  }
  if (result.kind === 'text') {
    // A decoded non-UTF-8 disk side keeps its UTF-8 baseline so saves can prove the file unchanged.
    if (!result.largeDiffRenderLimit && right.blob.utf8DiskSignature) {
      result.modifiedUtf8DiskSignature = await right.blob.utf8DiskSignature()
    }
    if (left.conversionFailed === true) {
      return { ...result, originalConversionFailed: true, workingTreeEditable }
    }
  }
  return { ...result, workingTreeEditable }
}
