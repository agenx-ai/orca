import { isMissingGitBlobPath } from '../../../../shared/git/diff/git-blob-absence'
import { readGitCommandFailureStderr } from '../../../../shared/git/commands/git-command-failure-text'
import {
  type GitRuntimeOptions,
  gitReadOptionsForWorktree
} from '../../command-runner/git-runtime-options'
import { gitExecFileAsyncBuffer } from '../../command-runner/git-exec-file'
import { MAX_GIT_SHOW_BYTES } from '../git-show-max-bytes'
import { literalPathspec } from '../git-pathspec'

export async function verifyMissingBlobPath(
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
export async function listPathEntry(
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
