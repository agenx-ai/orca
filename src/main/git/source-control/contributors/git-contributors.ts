import { isGitUser } from '../../../../shared/git/git-user-identity'
import { readGitUserIdent } from '../git-current-user'
import type {
  GitContributor,
  GitContributorScope
} from '../../../../shared/git/contributors/git-contributor'
import type { GitRuntimeOptions } from '../../command-runner/git-runtime-options'
import { gitReadOptionsForWorktree } from '../../command-runner/git-runtime-options'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { withGitFailureMessage } from '../../command-runner/git-failure-diagnostic'
import { readGitCommandFailureStderr } from '../../../../shared/git/commands/git-command-failure-text'

const SHORTLOG_LINE = /^\s*(\d+)\t(.*) <([^<>]*)>$/

/** Commit counts per mailmapped author, most commits first; Git aggregates, so no commit reaches Node. */
export async function listGitContributors(
  worktreePath: string,
  scope: GitContributorScope = 'head',
  options: GitRuntimeOptions = {}
): Promise<GitContributor[]> {
  const execution = gitReadOptionsForWorktree(worktreePath, options)
  return withGitFailureMessage('Git could not list contributors.', async () => {
    // An unborn HEAD is no revision, but branches may still exist (an orphan checkout).
    // `all` counts what git.history's refs 'all' lists: HEAD and every branch, remote branch and tag;
    // without a HEAD commit it counts only local and remote-tracking branches.
    const hasHead = await hasHeadCommit(execution)
    const revisions = [
      ...(hasHead ? ['HEAD'] : []),
      ...(scope === 'all' ? ['--branches', '--remotes', ...(hasHead ? ['--tags'] : [])] : [])
    ]
    const [{ stdout }, user] = await Promise.all([
      // With no revision shortlog reads a log from stdin; empty stdin then lists nobody.
      gitExecFileAsync(['shortlog', '-sne', ...revisions, '--'], { ...execution, stdin: '' }),
      readGitUserIdent(execution)
    ])
    const contributors: GitContributor[] = []
    for (const line of stdout.split('\n')) {
      const match = SHORTLOG_LINE.exec(line.trimEnd())
      if (match) {
        const contributor = { name: match[2], email: match[3], commitCount: Number(match[1]) }
        contributors.push(
          user && isGitUser(user, contributor) ? { ...contributor, current: true } : contributor
        )
      }
    }
    return contributors
  })
}

/** False only when HEAD names no commit; Git failures (not a repo, timeouts) reject. */
async function hasHeadCommit(
  execution: ReturnType<typeof gitReadOptionsForWorktree>
): Promise<boolean> {
  try {
    await gitExecFileAsync(['rev-parse', '-q', '--verify', 'HEAD^{commit}'], execution)
    return true
  } catch (error) {
    if (readGitCommandFailureStderr(error)?.trim() === '') {
      return false
    }
    throw error
  }
}
