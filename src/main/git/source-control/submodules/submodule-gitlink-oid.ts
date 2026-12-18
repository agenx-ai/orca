import {
  type GitRuntimeOptions,
  gitOptionsForWorktree
} from '../../command-runner/git-runtime-options'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { gitOptionalLocksDisabledEnv } from '../../command-runner/git-environment/git-process-env'
import { bulkPathspecCommands, literalPathspec } from '../git-pathspec'
import { iterateNulDelimitedFields } from '../../../../shared/git/commands/nul-delimited-fields'

/** The text `git diff` shows for a gitlink side. */
export function subprojectCommitText(oid: string): string {
  return `Subproject commit ${oid}\n`
}

export async function readGitlinkOidFromTree(
  worktreePath: string,
  ref: string,
  submodulePath: string,
  options: GitRuntimeOptions
): Promise<string> {
  try {
    const { stdout } = await gitExecFileAsync(
      ['ls-tree', ref, '--', literalPathspec(submodulePath, worktreePath, options)],
      {
        ...gitOptionsForWorktree(worktreePath, options),
        env: gitOptionalLocksDisabledEnv()
      }
    )
    return stdout.match(/^160000 commit ([0-9a-f]+)\t/m)?.[1] ?? ''
  } catch {
    return ''
  }
}

export async function readGitlinkOidFromIndex(
  worktreePath: string,
  submodulePath: string,
  options: GitRuntimeOptions
): Promise<string> {
  try {
    const { stdout } = await gitExecFileAsync(
      ['ls-files', '-s', '--', literalPathspec(submodulePath, worktreePath, options)],
      {
        ...gitOptionsForWorktree(worktreePath, options),
        env: gitOptionalLocksDisabledEnv()
      }
    )
    return stdout.match(/^160000 ([0-9a-f]+) /m)?.[1] ?? ''
  } catch {
    return ''
  }
}

export async function readWorkingSubmoduleHead(
  submoduleWorktreePath: string,
  options: GitRuntimeOptions
): Promise<string> {
  try {
    const { stdout } = await gitExecFileAsync(['rev-parse', 'HEAD'], {
      ...gitOptionsForWorktree(submoduleWorktreePath, options),
      env: gitOptionalLocksDisabledEnv()
    })
    return stdout.trim()
  } catch {
    return ''
  }
}

/** Which of `submodulePaths` (Git paths, e.g. from .gitmodules) are gitlinks in the index. */
export async function listIndexedGitlinks(
  worktreePath: string,
  submodulePaths: readonly string[],
  options: GitRuntimeOptions = {}
): Promise<string[]> {
  const wanted = new Set(submodulePaths)
  const gitlinks: string[] = []
  for (const args of bulkPathspecCommands(
    ['ls-files', '--stage', '-z', '--'],
    submodulePaths,
    worktreePath,
    options,
    'git'
  )) {
    const { stdout } = await gitExecFileAsync(args, {
      ...gitOptionsForWorktree(worktreePath, options),
      env: gitOptionalLocksDisabledEnv()
    })
    for (const record of iterateNulDelimitedFields(stdout)) {
      const entryPath = record.slice(record.indexOf('\t') + 1)
      if (record.startsWith('160000 ') && wanted.has(entryPath)) {
        gitlinks.push(entryPath)
      }
    }
  }
  return gitlinks
}
