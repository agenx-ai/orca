import {
  type GitRuntimeOptions,
  gitOptionsForWorktree,
  gitReadOptionsForWorktree
} from '../../command-runner/git-runtime-options'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { invalidateGitReadCaches } from '../git-read-cache-invalidation'
import { gitReportedPath, literalPathspec } from '../git-pathspec'
import { hasTextconvDriver, isNamedGitAttr } from '../diffs/textconv-driver'
import { GIT_STAGE_CONTENT_FILTERED_MESSAGE } from '../../../../shared/source-control/runtime/source-control-runtime-capabilities'

/** Whether a named `filter=<driver>` attribute applies to the path (LFS and other clean/smudge drivers). */
async function hasFilterAttribute(
  worktreePath: string,
  indexPath: string,
  options: GitRuntimeOptions
): Promise<boolean> {
  const { stdout } = await gitExecFileAsync(
    ['check-attr', '-z', 'filter', '--', indexPath],
    gitReadOptionsForWorktree(worktreePath, options)
  )
  // -z output is `<path>\0filter\0<value>\0`; set/unset/unspecified name no filter driver.
  const value = stdout.split('\0')[2]
  return isNamedGitAttr(value)
}

/**
 * The HEAD path a staged rename moved to `indexPath`, paired as status pairs it; the staged diff
 * reads its HEAD side there. With no commit, `diff --cached` compares against an empty tree.
 */
async function stagedRenameSource(
  worktreePath: string,
  indexPath: string,
  options: GitRuntimeOptions
): Promise<string | null> {
  const { stdout } = await gitExecFileAsync(
    ['diff', '--cached', '--name-status', '-M', '-z'],
    gitReadOptionsForWorktree(worktreePath, options)
  )
  // -z output is `<status>\0<path>\0`, or `<R|C><score>\0<from>\0<to>\0` for a rename or copy.
  const fields = stdout.split('\0')
  for (let index = 0; index < fields.length - 1;) {
    const paired = /^[RC]/.test(fields[index])
    if (paired && fields[index + 2] === indexPath) {
      return fields[index + 1]
    }
    index += paired ? 3 : 2
  }
  return null
}

/** Whether a filter or textconv makes the diff text of `filePath` differ from its blob. */
async function showsConvertedText(
  worktreePath: string,
  filePath: string,
  options: GitRuntimeOptions
): Promise<boolean> {
  const [filtered, textconv] = await Promise.all([
    hasFilterAttribute(worktreePath, gitReportedPath(filePath, worktreePath, options), options),
    hasTextconvDriver(worktreePath, filePath, options)
  ])
  return filtered || textconv
}

/**
 * VS Code's Repository.stage(path, data): write `content` as the path's index entry, keeping its
 * index mode, or adding it as a plain file when the index has no entry. Hashing with `--path`
 * applies the path's line-ending conversion, as `git add` would. Paths with a filter or textconv
 * are refused: their diff text is not the index blob, so writing it back would corrupt the entry.
 * A staged rename's source counts too, since unstaging starts from the HEAD text read there.
 */
export async function stageFileContent(
  worktreePath: string,
  filePath: string,
  content: string,
  options: GitRuntimeOptions = {}
): Promise<void> {
  const gitOptions = gitOptionsForWorktree(worktreePath, options)
  const indexPath = gitReportedPath(filePath, worktreePath, options)
  const renamedFrom = await stagedRenameSource(worktreePath, indexPath, options)
  const converted = await Promise.all(
    [filePath, ...(renamedFrom ? [renamedFrom] : [])].map((path) =>
      showsConvertedText(worktreePath, path, options)
    )
  )
  if (converted.includes(true)) {
    throw new Error(GIT_STAGE_CONTENT_FILTERED_MESSAGE)
  }
  invalidateGitReadCaches()
  try {
    const { stdout: hashOut } = await gitExecFileAsync(
      ['hash-object', '-w', '--stdin', '--path', indexPath],
      { ...gitOptions, stdin: content }
    )
    const { stdout: lsOut } = await gitExecFileAsync(
      ['ls-files', '--stage', '-z', '--', literalPathspec(filePath, worktreePath, options)],
      gitOptions
    )
    // `<mode> <oid> <stage>\t<path>`; a conflicted path lists several stages that share one mode.
    const record = lsOut.split('\0').find((line) => line.endsWith(`\t${indexPath}`))
    const mode = record?.split(' ')[0] ?? '100644'
    await gitExecFileAsync(
      [
        'update-index',
        ...(record ? [] : ['--add']),
        '--cacheinfo',
        mode,
        hashOut.trim(),
        indexPath
      ],
      gitOptions
    )
  } finally {
    invalidateGitReadCaches()
  }
}
