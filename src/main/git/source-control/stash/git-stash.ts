import type {
  GitStashApplyResult,
  GitStashCreateOptions,
  GitStashDropManyResult,
  GitStashEntry
} from '../../../../shared/git/stash/git-stash'
import { readGitCommandFailureStderr } from '../../../../shared/git/commands/git-command-failure-text'
import type { GitRuntimeOptions } from '../../command-runner/git-runtime-options'
import {
  gitOptionsForWorktree,
  gitReadOptionsForWorktree
} from '../../command-runner/git-runtime-options'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'

const FIELD = '\u001f'
const STASH_SELECTOR = /^stash@\{(\d+)\}$/

function messageBranch(message: string): string | null {
  const match = /^(?:WIP on|On) ([^:]+):/.exec(message)
  return match?.[1] ?? null
}

function stashRef(index: number): string {
  if (!Number.isInteger(index) || index < 0) {
    throw new Error('Invalid stash index')
  }
  return `stash@{${index}}`
}

export async function listGitStashes(
  worktreePath: string,
  options: GitRuntimeOptions = {}
): Promise<GitStashEntry[]> {
  const { stdout } = await gitExecFileAsync(
    ['stash', 'list', `--format=%gd${FIELD}%H${FIELD}%ci${FIELD}%P${FIELD}%gs`],
    gitReadOptionsForWorktree(worktreePath, options)
  )
  const entries: GitStashEntry[] = []
  for (const line of stdout.split('\n')) {
    if (!line) {
      continue
    }
    const [selector, commit, date, parents, message] = line.split(FIELD)
    if (!selector) {
      continue
    }
    const index = STASH_SELECTOR.exec(selector)?.[1]
    if (index === undefined) {
      continue
    }
    entries.push({
      index: Number(index),
      selector,
      commit: commit ?? '',
      message: message ?? '',
      branch: messageBranch(message ?? ''),
      date: date || null,
      // `git stash push -u` records untracked files as a third, parentless commit.
      untrackedCommit: parents?.split(' ')[2] || null
    })
  }
  return entries
}

export async function createGitStash(
  worktreePath: string,
  stash: GitStashCreateOptions,
  options: GitRuntimeOptions = {}
): Promise<void> {
  const args = ['stash', 'push']
  if (stash.staged) {
    args.push('--staged')
  }
  if (stash.includeUntracked) {
    args.push('--include-untracked')
  }
  if (stash.message) {
    args.push('-m', stash.message)
  }
  const execution = gitOptionsForWorktree(worktreePath, options)
  try {
    await gitExecFileAsync(args, execution)
  } catch (error) {
    if (stash.staged && /unknown option .?staged/.test(readGitCommandFailureStderr(error) ?? '')) {
      const { stdout } = await gitExecFileAsync(['--version'], execution).catch(() => ({
        stdout: ''
      }))
      const version = /\d+(?:\.\d+)+/.exec(stdout)?.[0]
      throw new Error(
        `Stash Staged needs Git 2.35 or later${version ? `; this host has Git ${version}` : ''}.`
      )
    }
    throw error
  }
}

async function findStashIndex(
  worktreePath: string,
  commit: string,
  options: GitRuntimeOptions
): Promise<number | null> {
  const entries = await listGitStashes(worktreePath, options)
  return entries.find((entry) => entry.commit === commit)?.index ?? null
}

async function requireStashIndex(
  worktreePath: string,
  commit: string,
  options: GitRuntimeOptions
): Promise<number> {
  const index = await findStashIndex(worktreePath, commit, options)
  if (index === null) {
    throw new Error('Stash entry no longer exists; refresh stashes and try again.')
  }
  return index
}

/** A different entry was dropped and could not be put back; its commit is still in the object store. */
class StashRestoreError extends Error {
  constructor(dropped: string, cause: unknown) {
    const reason = cause instanceof Error && cause.message ? ` (${cause.message.trim()})` : ''
    super(
      `The stash list changed and another stash entry was dropped by mistake; restoring it failed${reason}. ` +
        `Recover it with: git stash store -m "restored" ${dropped}`
    )
  }
}

/**
 * Drops `stash@{index}`, which was `commit` when the list was read. Git can only drop by index, so
 * another writer may have shifted the list since: a wrongly dropped entry goes back (as the newest).
 * Resolves false when it had to put one back.
 */
async function dropStashAt(
  worktreePath: string,
  index: number,
  commit: string,
  options: GitRuntimeOptions
): Promise<boolean> {
  const execution = gitOptionsForWorktree(worktreePath, options)
  const { stdout } = await gitExecFileAsync(['stash', 'drop', stashRef(index)], execution)
  // "Dropped stash@{N} (<oid>)"; output is pinned to English.
  const dropped = /\(([0-9a-f]{40}|[0-9a-f]{64})\)\s*$/.exec(stdout.trim())?.[1]
  if (!dropped || dropped === commit) {
    return true
  }
  try {
    const { stdout: subject } = await gitExecFileAsync(
      ['log', '-1', '--format=%s', dropped],
      execution
    )
    await gitExecFileAsync(['stash', 'store', '-m', subject.trim(), dropped], execution)
  } catch (error) {
    throw new StashRestoreError(dropped, error)
  }
  return false
}

export async function dropGitStashEntry(
  worktreePath: string,
  index: number,
  commit: string,
  options: GitRuntimeOptions = {}
): Promise<void> {
  if (!(await dropStashAt(worktreePath, index, commit, options))) {
    throw new Error('The stash list changed; refresh stashes and try again.')
  }
}

/**
 * Drops the applied entry by commit, relocating it once if the list moved. The apply already
 * landed, so a drop that still fails keeps the entry instead of failing: a retry would apply it twice.
 */
async function dropAppliedStash(
  worktreePath: string,
  commit: string,
  options: GitRuntimeOptions
): Promise<GitStashApplyResult> {
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const index = await findStashIndex(worktreePath, commit, options)
      if (index === null || (await dropStashAt(worktreePath, index, commit, options))) {
        return {}
      }
    } catch (error) {
      if (error instanceof StashRestoreError) {
        throw error
      }
    }
  }
  return { stashKept: true }
}

/** With `commit`, that entry wherever it is now; `index` is used only without it. */
export async function applyGitStash(
  worktreePath: string,
  index: number,
  pop: boolean,
  options: GitRuntimeOptions = {},
  commit?: string
): Promise<GitStashApplyResult> {
  const execution = gitOptionsForWorktree(worktreePath, options)
  if (!commit) {
    await gitExecFileAsync(['stash', pop ? 'pop' : 'apply', stashRef(index)], execution)
    return {}
  }
  await requireStashIndex(worktreePath, commit, options)
  // Apply by commit id: a shifted index cannot apply another entry. A failed apply keeps the entry, as pop does.
  await gitExecFileAsync(['stash', 'apply', commit], execution)
  return pop ? dropAppliedStash(worktreePath, commit, options) : {}
}

/** With `commit`, that entry wherever it is now; `index` is used only without it. */
export async function dropGitStash(
  worktreePath: string,
  index: number,
  options: GitRuntimeOptions = {},
  commit?: string
): Promise<void> {
  if (!commit) {
    await gitExecFileAsync(
      ['stash', 'drop', stashRef(index)],
      gitOptionsForWorktree(worktreePath, options)
    )
    return
  }
  await dropGitStashEntry(
    worktreePath,
    await requireStashIndex(worktreePath, commit, options),
    commit,
    options
  )
}

/**
 * Drops each listed entry by commit rather than `git stash clear`, so a stash another writer pushed
 * after the user confirmed is kept, even one storing a listed commit again: a commit goes at most
 * as many times as it was listed, oldest entries first. Drops run from the bottom, leaving the
 * indices still to come; a list that moved anyway is read again. Entries already gone are skipped.
 */
export async function dropGitStashes(
  worktreePath: string,
  commits: readonly string[],
  options: GitRuntimeOptions = {}
): Promise<GitStashDropManyResult> {
  const pending = new Map<string, number>()
  for (const commit of commits) {
    pending.set(commit, (pending.get(commit) ?? 0) + 1)
  }
  let dropped = 0
  for (let pass = 0; pass < 3; pass++) {
    const taken = new Map<string, number>()
    const entries = (await listGitStashes(worktreePath, options))
      .sort((a, b) => b.index - a.index)
      .filter((entry) => {
        const count = (taken.get(entry.commit) ?? 0) + 1
        taken.set(entry.commit, count)
        return count <= (pending.get(entry.commit) ?? 0)
      })
    let moved = false
    for (const entry of entries) {
      if (!(await dropStashAt(worktreePath, entry.index, entry.commit, options))) {
        moved = true
        break
      }
      pending.set(entry.commit, (pending.get(entry.commit) ?? 0) - 1)
      dropped++
    }
    if (!moved) {
      return { dropped }
    }
  }
  throw new Error('The stash list changed; refresh stashes and try again.')
}
