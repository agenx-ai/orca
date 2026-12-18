import type { GitRemoteEntry } from '../../../shared/git/remotes/git-remote-entry'
import {
  isSafeGitRemoteName,
  isSafeGitRemoteUrl
} from '../../../shared/git/remotes/git-remote-entry'
import type { GitRuntimeOptions } from '../command-runner/git-runtime-options'
import {
  gitOptionsForWorktree,
  gitReadOptionsForWorktree
} from '../command-runner/git-runtime-options'
import { gitExecFileAsync } from '../command-runner/git-exec-file'
import type { GitPushRefTarget } from '../../../shared/git/commands/git-ref-actions'
import { isBranchNameValid } from '../../../shared/git/branch-switch-target'
import { readGitCommandFailureStderr } from '../../../shared/git/commands/git-command-failure-text'
import {
  gitRemoteFailureError,
  withGitFailureMessage
} from '../command-runner/git-failure-diagnostic'
import {
  postponeRepoRefMaintenance,
  withRepoRefMaintenancePaused
} from '../refs/maintenance/local-repo-ref-maintenance'
import { runWithGitReadCacheInvalidation } from '../source-control/git-read-cache-invalidation'

const REMOTE_LINE = /^(\S+)\t(.+) \((fetch|push)\)$/

function assertRemoteName(name: string): void {
  if (!isSafeGitRemoteName(name)) {
    throw new Error('Invalid remote name')
  }
}

export async function listGitRemotes(
  worktreePath: string,
  options: GitRuntimeOptions = {}
): Promise<GitRemoteEntry[]> {
  const { stdout } = await gitExecFileAsync(
    ['remote', '-v'],
    gitReadOptionsForWorktree(worktreePath, options)
  )
  const byName = new Map<string, GitRemoteEntry>()
  for (const line of stdout.split('\n')) {
    const match = REMOTE_LINE.exec(line)
    if (!match) {
      continue
    }
    const [, name, url, kind] = match
    const entry = byName.get(name) ?? { name, fetchUrl: null, pushUrl: null }
    if (kind === 'fetch') {
      entry.fetchUrl = url
    } else {
      entry.pushUrl = url
    }
    byName.set(name, entry)
  }
  const refspecs = await readRemoteFetchRefspecs(worktreePath, options)
  if (refspecs) {
    for (const entry of byName.values()) {
      entry.fetchRefspecs = refspecs.get(entry.name) ?? []
    }
  }
  return [...byName.values()]
}

/** `remote.<name>.fetch` values by remote; null when the config cannot be read. */
async function readRemoteFetchRefspecs(
  worktreePath: string,
  options: GitRuntimeOptions
): Promise<Map<string, string[]> | null> {
  const stdout = await gitExecFileAsync(
    ['config', '-z', '--get-regexp', '^remote\\..*\\.fetch$'],
    gitReadOptionsForWorktree(worktreePath, options)
  ).then(
    (result) => result.stdout,
    // Exit 1 with no output: no remote has a fetch refspec.
    (error: unknown) => (readGitCommandFailureStderr(error)?.trim() === '' ? '' : null)
  )
  if (stdout === null) {
    return null
  }
  const byRemote = new Map<string, string[]>()
  // -z: "<key>\n<value>\0"; remote names may contain dots, so trim the fixed parts.
  for (const record of stdout.split('\0')) {
    const newline = record.indexOf('\n')
    if (newline === -1) {
      continue
    }
    const key = record.slice(0, newline)
    const name = key.slice('remote.'.length, -'.fetch'.length)
    byRemote.set(name, [...(byRemote.get(name) ?? []), record.slice(newline + 1)])
  }
  return byRemote
}

export async function addGitRemote(
  worktreePath: string,
  name: string,
  url: string,
  options: GitRuntimeOptions = {}
): Promise<void> {
  assertRemoteName(name)
  if (!isSafeGitRemoteUrl(url)) {
    throw new Error('Invalid remote URL')
  }
  await gitExecFileAsync(['remote', 'add', name, url], gitOptionsForWorktree(worktreePath, options))
}

export async function removeGitRemote(
  worktreePath: string,
  name: string,
  options: GitRuntimeOptions = {}
): Promise<void> {
  assertRemoteName(name)
  await gitExecFileAsync(['remote', 'remove', name], gitOptionsForWorktree(worktreePath, options))
}

export async function fetchGitRemote(
  worktreePath: string,
  name: string,
  options: GitRuntimeOptions = {}
): Promise<void> {
  assertRemoteName(name)
  await gitExecFileAsync(['fetch', name], gitOptionsForWorktree(worktreePath, options))
}

/** Drop remote-tracking refs whose branch is gone on the remote; contacts the remote like fetch. */
export async function pruneGitRemote(
  worktreePath: string,
  name: string,
  options: GitRuntimeOptions = {}
): Promise<void> {
  assertRemoteName(name)
  // Pruning needs packed-refs.lock; wait for an idle pack's rewrite window rather than failing.
  postponeRepoRefMaintenance()
  await withRepoRefMaintenancePaused('git-remote-prune', () =>
    withGitFailureMessage(
      `Git could not prune ${name}.`,
      () =>
        runWithGitReadCacheInvalidation(() =>
          gitExecFileAsync(['remote', 'prune', name], gitOptionsForWorktree(worktreePath, options))
        ),
      gitRemoteFailureError
    )
  )
}

/** Push exactly one local branch or tag to the same name on a configured remote. */
export async function pushGitRef(
  worktreePath: string,
  remote: string,
  ref: GitPushRefTarget,
  setUpstream: boolean,
  options: GitRuntimeOptions = {}
): Promise<void> {
  assertRemoteName(remote)
  if (!isBranchNameValid(ref.name)) {
    throw new Error('Invalid ref name')
  }
  const remotes = await withGitFailureMessage('Git could not read the remotes.', () =>
    listGitRemotes(worktreePath, options)
  )
  if (!remotes.some((entry) => entry.name === remote)) {
    throw new Error(`There is no remote named ${remote}.`)
  }
  const fullRef = `refs/${ref.kind === 'tag' ? 'tags' : 'heads'}/${ref.name}`
  const args = [
    'push',
    '--no-follow-tags',
    ...(setUpstream && ref.kind === 'branch' ? ['--set-upstream'] : []),
    remote,
    `${fullRef}:${fullRef}`
  ]
  try {
    await runWithGitReadCacheInvalidation(() =>
      gitExecFileAsync(args, gitOptionsForWorktree(worktreePath, options))
    )
  } catch (error) {
    // Not the current branch, so the pull/sync guidance of a plain push does not apply.
    if (/\[rejected\]/.test(readGitCommandFailureStderr(error) ?? '')) {
      throw new Error(
        ref.kind === 'tag'
          ? `${remote} already has a different tag ${ref.name}.`
          : `${remote}/${ref.name} has commits that ${ref.name} does not. Integrate them, then push again.`
      )
    }
    throw gitRemoteFailureError(error, `Git could not push ${ref.name} to ${remote}.`)
  }
}

/** Delete one branch or tag on a configured remote; Git drops the matching remote-tracking branch. */
export async function deleteGitRemoteRef(
  worktreePath: string,
  remote: string,
  ref: GitPushRefTarget,
  options: GitRuntimeOptions = {}
): Promise<void> {
  assertRemoteName(remote)
  if (!isBranchNameValid(ref.name)) {
    throw new Error('Invalid ref name')
  }
  const remotes = await withGitFailureMessage('Git could not read the remotes.', () =>
    listGitRemotes(worktreePath, options)
  )
  if (!remotes.some((entry) => entry.name === remote)) {
    throw new Error(`There is no remote named ${remote}.`)
  }
  // The full name: a short one fails when the remote has a branch and a tag of that name.
  const fullRef = `refs/${ref.kind === 'tag' ? 'tags' : 'heads'}/${ref.name}`
  // Dropping the remote-tracking ref may rewrite packed-refs; wait for an idle pack's window.
  postponeRepoRefMaintenance()
  await withRepoRefMaintenancePaused('git-remote-ref-delete', () =>
    withGitFailureMessage(
      `Git could not delete ${ref.name} on ${remote}.`,
      () =>
        runWithGitReadCacheInvalidation(() =>
          gitExecFileAsync(
            ['push', '--no-follow-tags', remote, '--delete', fullRef],
            gitOptionsForWorktree(worktreePath, options)
          )
        ),
      gitRemoteFailureError
    )
  )
}
