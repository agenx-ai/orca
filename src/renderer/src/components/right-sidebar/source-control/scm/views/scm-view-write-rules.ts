import type { GitHistoryItemRef } from '../../../../../../../shared/git/history/git-history-types'

/**
 * Why a views-pane write is off: the write gate first, then a host lacking the capability. A host
 * still being probed (null) counts as capable; the client refuses older hosts itself.
 */
export function scmWriteReason(
  gateReason: string | null,
  supported: boolean | null,
  upgrade: string
): string | null {
  return gateReason ?? (supported === false ? upgrade : null)
}

/** What a views-pane menu knows about its repository when it opens. */
export type ScmViewWriteSupport = {
  gateReason: string | null
  /** `git.ref-actions.v1`: undo, reset, merge, rebase, branch delete/rename, pushRef, prune, tag at a commit. */
  refActions: boolean | null
  /** `git.commit-actions.v1`: cherry-pick, revert, create branch at a commit. */
  commitActions: boolean | null
  /** `git.ref-actions.v2`: delete a remote branch or tag, stash staged changes, drop all stashes. */
  refActionsV2: boolean | null
  /** Why HEAD must not move now (the branch switch rules); null when it may. */
  headMove: string | null
  upgrade: string
}

export type CommitWriteReasons = {
  undo: string | null
  reset: string | null
  cherryPick: string | null
  revert: string | null
  createBranch: string | null
  createTag: string | null
}

/** Moving HEAD (undo, reset, cherry-pick, revert) also waits on the switch rules; creating refs does not. */
export function commitWriteReasons(support: ScmViewWriteSupport): CommitWriteReasons {
  const { gateReason, refActions, commitActions, headMove, upgrade } = support
  const ref = scmWriteReason(gateReason, refActions, upgrade)
  const commit = scmWriteReason(gateReason, commitActions, upgrade)
  return {
    undo: ref ?? headMove,
    reset: ref ?? headMove,
    cherryPick: commit ?? headMove,
    revert: commit ?? headMove,
    createBranch: commit,
    createTag: ref
  }
}

/**
 * Which commit-row writes are offered: Undo only on HEAD's own commit in a list of HEAD's history
 * (never on an unborn HEAD, nor on another branch's row at the same commit), Cherry Pick only for
 * commits outside HEAD's history.
 */
export function commitWriteOffers(args: {
  commitId: string
  head: string | null | undefined
  inHeadHistory: boolean
}): { undo: boolean; cherryPick: boolean } {
  const isHead = !!args.head && args.head === args.commitId
  return { undo: args.inHeadHistory && isHead, cherryPick: !args.inHeadHistory && !isHead }
}

/**
 * Where Push sends a local branch, from its configured remote and merge ref. pushRef pushes to
 * the branch's own name, so an upstream of another name or a local one cannot take it, and an
 * upstream from an older host (short name only, e.g. `origin/feature/x`) cannot say which part is
 * the remote: given the remote names, it takes the one remote prefixing the short name when that
 * name is `<remote>/<branch>`, and refuses when two remotes could own it; without
 * them the plan is `resolve`, decided when the push runs. Without an upstream the push publishes
 * and sets one.
 */
export type BranchPushPlan =
  | { kind: 'upstream'; remote: string }
  | { kind: 'publish' }
  | { kind: 'resolve'; upstream: string }
  | { kind: 'blocked'; why: 'renamed' | 'local' | 'unknown'; upstream: string }

export function branchPushPlan(
  branch: Pick<GitHistoryItemRef, 'name' | 'upstream'>,
  remotes?: readonly string[]
): BranchPushPlan {
  const upstream = branch.upstream
  if (!upstream) {
    return { kind: 'publish' }
  }
  const { remote, remoteRef } = upstream
  if (remote === undefined || remoteRef === undefined) {
    if (upstream.gone) {
      return { kind: 'publish' }
    }
    if (!remotes) {
      return { kind: 'resolve', upstream: upstream.name }
    }
    // Any other remote that also prefixes the short name could own it under another branch name.
    const owners = remotes.filter((name) => upstream.name.startsWith(`${name}/`))
    return owners.length === 1 && upstream.name === `${owners[0]}/${branch.name}`
      ? { kind: 'upstream', remote: owners[0] }
      : { kind: 'blocked', why: 'unknown', upstream: upstream.name }
  }
  if (remote === '.') {
    return { kind: 'blocked', why: 'local', upstream: upstream.name }
  }
  return remoteRef === `refs/heads/${branch.name}`
    ? { kind: 'upstream', remote }
    : { kind: 'blocked', why: 'renamed', upstream: upstream.name }
}

/** The remote a tag push uses unasked: origin, else the only remote; null asks the user. */
export function defaultPushRemote(remotes: readonly string[]): string | null {
  if (remotes.includes('origin')) {
    return 'origin'
  }
  return onlyPushRemote(remotes)
}

/** The remote a branch publish uses unasked: only a lone one; with several the user picks. */
export function onlyPushRemote(remotes: readonly string[]): string | null {
  return remotes.length === 1 ? remotes[0] : null
}

export type BranchWriteReasons = {
  merge: string | null
  rebase: string | null
  push: string | null
  rename: string | null
  delete: string | null
}

/**
 * Merge and rebase move HEAD, so they also wait on the HEAD-move rules; a branch checked out in
 * another worktree cannot be deleted, and one whose upstream pushRef cannot reach is not pushed.
 */
export function branchWriteReasons(
  support: ScmViewWriteSupport,
  branch: { occupied: string | null; pushBlocked: string | null }
): BranchWriteReasons {
  const ref = scmWriteReason(support.gateReason, support.refActions, support.upgrade)
  return {
    merge: ref ?? support.headMove,
    rebase: ref ?? support.headMove,
    push: ref ?? branch.pushBlocked,
    rename: ref,
    delete: ref ?? branch.occupied
  }
}

/**
 * The remote branch a local branch's upstream names, which Delete Remote Branch deletes; null
 * without one: no upstream, a gone or local one, or an older host that names it only in short form.
 */
export function upstreamRemoteBranch(
  branch: Pick<GitHistoryItemRef, 'upstream'>
): { remote: string; name: string } | null {
  const upstream = branch.upstream
  const prefix = 'refs/heads/'
  if (
    !upstream ||
    upstream.gone ||
    !upstream.remote ||
    upstream.remote === '.' ||
    !upstream.remoteRef?.startsWith(prefix)
  ) {
    return null
  }
  return { remote: upstream.remote, name: upstream.remoteRef.slice(prefix.length) }
}

/** Git refusing `branch -d` for a branch whose commits are not merged anywhere. */
export function isBranchNotMergedError(message: string): boolean {
  return /not fully merged/i.test(message)
}
