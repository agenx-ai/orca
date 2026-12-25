import type { GitUserIdentity } from '../../../shared/git/git-user-identity'
import {
  gitReadOptionsForWorktree,
  type GitRuntimeOptions
} from '../command-runner/git-runtime-options'
import { gitExecFileAsync } from '../command-runner/git-exec-file'
import { gitRuntimeOptionsKey } from './git-runtime-options-cache-key'

const currentUsers = new Map<
  string,
  { expiresAt: number; user: Promise<GitUserIdentity | undefined> }
>()

export function getCachedGitCurrentUser(
  worktreePath: string,
  options: GitRuntimeOptions
): Promise<GitUserIdentity | undefined> {
  // Worktree-specific config and includeIf can give two checkouts different identities.
  const key = JSON.stringify([worktreePath, ...gitRuntimeOptionsKey(options)])
  const now = Date.now()
  const cached = currentUsers.get(key)
  if (cached && now < cached.expiresAt) {
    return cached.user
  }
  currentUsers.delete(key)
  const user = readGitUserIdent(gitReadOptionsForWorktree(worktreePath, options))
  currentUsers.set(key, { expiresAt: now + 60_000, user })
  if (currentUsers.size > 256) {
    const [oldest] = currentUsers.keys()
    currentUsers.delete(oldest)
  }
  return user
}

/** `user.name`/`user.email` mailmapped like shortlog's idents; undefined when neither is set. */
export async function readGitUserIdent(
  execution: ReturnType<typeof gitReadOptionsForWorktree>
): Promise<GitUserIdentity | undefined> {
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
    return name ? { name } : undefined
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
