import type { GitTagEntry } from '../../../../shared/git/tags/git-tag'
import { isSafeGitTagName } from '../../../../shared/git/tags/git-tag'
import type { GitRuntimeOptions } from '../../command-runner/git-runtime-options'
import {
  gitOptionsForWorktree,
  gitReadOptionsForWorktree
} from '../../command-runner/git-runtime-options'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { requireExactCommitId } from '../../refs/resolution/commit-object-ref'
import { withGitFailureMessage } from '../../command-runner/git-failure-diagnostic'

const FIELD = '\u001f'

function assertTagName(name: string): void {
  if (!isSafeGitTagName(name)) {
    throw new Error('Invalid tag name')
  }
}

export async function listGitTags(
  worktreePath: string,
  options: GitRuntimeOptions = {}
): Promise<GitTagEntry[]> {
  const { stdout } = await gitExecFileAsync(
    [
      'for-each-ref',
      'refs/tags',
      `--format=%(refname:lstrip=2)${FIELD}%(objectname)${FIELD}%(objecttype)${FIELD}%(*objectname)${FIELD}%(*objecttype)${FIELD}%(creatordate:iso-strict)${FIELD}%(contents:subject)`
    ],
    gitReadOptionsForWorktree(worktreePath, options)
  )
  const tags: GitTagEntry[] = []
  for (const line of stdout.split('\n')) {
    if (!line) {
      continue
    }
    const [name, commit, objectType, peeled, peeledType, date, message] = line.split(FIELD)
    if (!name) {
      continue
    }
    // Only annotated tags carry their own message; a lightweight tag inherits the commit subject.
    tags.push({
      name,
      commit: commit ?? '',
      message: objectType === 'tag' ? message || null : null,
      target:
        objectType === 'commit'
          ? (commit ?? null)
          : peeledType === 'commit'
            ? (peeled ?? null)
            : null,
      date: date || null
    })
  }
  return tags
}

export async function createGitTag(
  worktreePath: string,
  name: string,
  message: string | undefined,
  target: string | undefined,
  options: GitRuntimeOptions = {}
): Promise<void> {
  assertTagName(name)
  const execution = gitOptionsForWorktree(worktreePath, options)
  await withGitFailureMessage(`Git could not create the tag ${name}.`, async () => {
    const args = message ? ['tag', '-a', name, '-m', message] : ['tag', name]
    if (target !== undefined) {
      args.push(
        await requireExactCommitId((gitArgs) => gitExecFileAsync(gitArgs, execution), target)
      )
    }
    await gitExecFileAsync(args, execution)
  })
}

export async function deleteGitTag(
  worktreePath: string,
  name: string,
  options: GitRuntimeOptions = {}
): Promise<void> {
  assertTagName(name)
  await gitExecFileAsync(['tag', '-d', name], gitOptionsForWorktree(worktreePath, options))
}
