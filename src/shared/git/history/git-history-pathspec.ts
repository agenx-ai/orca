import { isCaseInsensitiveRuntimeRoot } from '../../file-access/cross-platform-path'
import type { GitHistoryExecutor, GitHistoryOptions } from './git-history-types'

export async function resolveFileHistoryArgs(
  git: GitHistoryExecutor,
  cwd: string,
  options: Pick<GitHistoryOptions, 'path' | 'follow'>
): Promise<{ follow: boolean; pathArgs: string[] }> {
  if (!options.path) {
    return { follow: false, pathArgs: [] }
  }
  const follow = options.follow === true
  const path = await resolveIndexedPath(git, cwd, options.path)
  // Explicit either way so a user's log.follow cannot change what a path means.
  return { follow, pathArgs: [follow ? '--follow' : '--no-follow', '--', `:(literal)${path}`] }
}

async function resolveIndexedPath(git: GitHistoryExecutor, cwd: string, path: string) {
  if (!isCaseInsensitiveRuntimeRoot(cwd)) {
    return path
  }
  // Git log --follow does not support icase; use the exact spelling or a unique case match instead.
  const { stdout } = await git(['ls-files', '-z', '--', `:(literal,icase)${path}`], cwd)
  const folded = path.toLowerCase()
  const matches = new Set(stdout.split('\0').filter((entry) => entry.toLowerCase() === folded))
  return matches.size === 1 ? (matches.values().next().value ?? path) : path
}
