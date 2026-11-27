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
    // `all` counts what git.history's refs 'all' lists: HEAD and every branch, remote branch and tag.
    const revisions = [
      ...((await hasHeadCommit(execution)) ? ['HEAD'] : []),
      ...(scope === 'all' ? ['--branches', '--remotes', '--tags'] : [])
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

type GitUserIdent = { name?: string; email?: string }

/** Every configured part matches, as GitLens marks the current user; emails ignore case. */
function isGitUser(user: GitUserIdent, contributor: Pick<GitContributor, 'name' | 'email'>) {
  return (
    (user.name === undefined || user.name === contributor.name) &&
    (user.email === undefined || user.email.toLowerCase() === contributor.email.toLowerCase())
  )
}

/** `user.name`/`user.email` mailmapped like shortlog's idents; null when neither is set. */
async function readGitUserIdent(
  execution: ReturnType<typeof gitReadOptionsForWorktree>
): Promise<GitUserIdent | null> {
  const read = async (key: string): Promise<string | undefined> => {
    try {
      return (
        (await gitExecFileAsync(['config', '--get', key], execution)).stdout.trim() || undefined
      )
    } catch {
      // Unset (exit 1) or unreadable: nobody is marked, the list still loads.
      return undefined
    }
  }
  const [name, email] = await Promise.all([read('user.name'), read('user.email')])
  if (!email) {
    return name ? { name } : null
  }
  try {
    const { stdout } = await gitExecFileAsync(
      // `--`: a name starting with `-` is an ident, not an option.
      ['check-mailmap', '--', name ? `${name} <${email}>` : `<${email}>`],
      execution
    )
    const mapped = /^(.*?) ?<([^<>]*)>$/.exec(stdout.trim())
    if (mapped) {
      return { ...(name ? { name: mapped[1] || name } : {}), email: mapped[2] }
    }
  } catch {
    // Unmapped below.
  }
  return { name, email }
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
