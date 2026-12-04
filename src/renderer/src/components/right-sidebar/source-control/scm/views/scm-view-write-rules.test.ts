import { describe, expect, it } from 'vitest'
import {
  branchPushPlan,
  branchWriteReasons,
  commitWriteOffers,
  commitWriteReasons,
  defaultPushRemote,
  isBranchNotMergedError,
  onlyPushRemote,
  scmWriteReason,
  upstreamRemoteBranch,
  type ScmViewWriteSupport
} from './scm-view-write-rules'

const OK: ScmViewWriteSupport = {
  gateReason: null,
  refActions: true,
  commitActions: true,
  refActionsV2: true,
  headMove: null,
  upgrade: 'Update the host.'
}

describe('scmWriteReason', () => {
  it('puts the write gate before the capability', () => {
    expect(scmWriteReason('Disconnected.', false, 'Update the host.')).toBe('Disconnected.')
  })

  it('names the upgrade only for a host proven to lack the capability', () => {
    expect(scmWriteReason(null, false, 'Update the host.')).toBe('Update the host.')
    expect(scmWriteReason(null, null, 'Update the host.')).toBeNull()
    expect(scmWriteReason(null, true, 'Update the host.')).toBeNull()
  })
})

describe('commitWriteReasons', () => {
  it('offers every commit write on a capable, connected host', () => {
    expect(commitWriteReasons(OK)).toEqual({
      undo: null,
      reset: null,
      cherryPick: null,
      revert: null,
      createBranch: null,
      createTag: null
    })
  })

  it('blocks only the writes that move HEAD while an agent works', () => {
    expect(commitWriteReasons({ ...OK, headMove: 'Agent working.' })).toEqual({
      undo: 'Agent working.',
      reset: 'Agent working.',
      cherryPick: 'Agent working.',
      revert: 'Agent working.',
      createBranch: null,
      createTag: null
    })
  })

  it('asks to update a host without ref actions for undo, reset and tags at a commit', () => {
    expect(commitWriteReasons({ ...OK, refActions: false, headMove: 'Agent working.' })).toEqual({
      undo: 'Update the host.',
      reset: 'Update the host.',
      cherryPick: 'Agent working.',
      revert: 'Agent working.',
      createBranch: null,
      createTag: 'Update the host.'
    })
  })

  it('asks to update a host without commit actions for cherry-pick, revert and branches', () => {
    expect(commitWriteReasons({ ...OK, commitActions: false })).toEqual({
      undo: null,
      reset: null,
      cherryPick: 'Update the host.',
      revert: 'Update the host.',
      createBranch: 'Update the host.',
      createTag: null
    })
  })

  it('reports a disconnected host on every write', () => {
    const reasons = commitWriteReasons({ ...OK, gateReason: 'Disconnected.', refActions: false })
    expect(new Set(Object.values(reasons))).toEqual(new Set(['Disconnected.']))
  })
})

describe('commitWriteOffers', () => {
  const head = 'a'.repeat(40)

  it('offers Undo only on the HEAD commit of a list of HEAD history', () => {
    expect(commitWriteOffers({ commitId: head, head, inHeadHistory: true })).toEqual({
      undo: true,
      cherryPick: false
    })
    expect(commitWriteOffers({ commitId: 'b'.repeat(40), head, inHeadHistory: true })).toEqual({
      undo: false,
      cherryPick: false
    })
  })

  it('never offers Undo on another ref at the HEAD commit', () => {
    expect(commitWriteOffers({ commitId: head, head, inHeadHistory: false }).undo).toBe(false)
  })

  it('never offers Undo on an unborn or unread HEAD', () => {
    expect(commitWriteOffers({ commitId: head, head: null, inHeadHistory: true }).undo).toBe(false)
    expect(commitWriteOffers({ commitId: head, head: '(initial)', inHeadHistory: true }).undo).toBe(
      false
    )
  })

  it('offers Cherry Pick for commits of other refs, but not HEAD itself', () => {
    expect(
      commitWriteOffers({ commitId: 'b'.repeat(40), head, inHeadHistory: false }).cherryPick
    ).toBe(true)
    expect(commitWriteOffers({ commitId: head, head, inHeadHistory: false }).cherryPick).toBe(false)
  })
})

describe('branchPushPlan', () => {
  it('pushes to the configured remote when its branch has the local name', () => {
    expect(
      branchPushPlan({
        name: 'feature/x',
        upstream: {
          name: 'origin/feature/x',
          ahead: 1,
          behind: 0,
          remote: 'origin',
          remoteRef: 'refs/heads/feature/x'
        }
      })
    ).toEqual({ kind: 'upstream', remote: 'origin' })
    expect(
      branchPushPlan({
        name: 'main',
        upstream: {
          name: 'origin/main',
          ahead: 0,
          behind: 0,
          gone: true,
          remote: 'origin',
          remoteRef: 'refs/heads/main'
        }
      })
    ).toEqual({ kind: 'upstream', remote: 'origin' })
  })

  it('refuses an upstream whose remote branch has another name', () => {
    expect(
      branchPushPlan({
        name: 'x',
        upstream: {
          name: 'origin/feature/x',
          ahead: 2,
          behind: 0,
          remote: 'origin',
          remoteRef: 'refs/heads/feature/x'
        }
      })
    ).toEqual({ kind: 'blocked', why: 'renamed', upstream: 'origin/feature/x' })
  })

  it('refuses a local upstream', () => {
    expect(
      branchPushPlan({
        name: 'main',
        upstream: { name: 'main', ahead: 0, behind: 0, remote: '.', remoteRef: 'refs/heads/main' }
      })
    ).toEqual({ kind: 'blocked', why: 'local', upstream: 'main' })
  })

  it('resolves a short upstream name only against the remote list', () => {
    const upstream = { name: 'origin/feature/x', ahead: 1, behind: 0 }
    expect(branchPushPlan({ name: 'feature/x', upstream })).toEqual({
      kind: 'resolve',
      upstream: 'origin/feature/x'
    })
    expect(branchPushPlan({ name: 'feature/x', upstream }, ['origin', 'backup'])).toEqual({
      kind: 'upstream',
      remote: 'origin'
    })
    // `x` tracking origin's feature/x: no remote named origin/feature, so nothing is guessed.
    expect(branchPushPlan({ name: 'x', upstream }, ['origin'])).toEqual({
      kind: 'blocked',
      why: 'unknown',
      upstream: 'origin/feature/x'
    })
    // `x` could track origin's feature/x or origin/feature's x: both remotes prefix the name.
    expect(
      branchPushPlan({ name: 'x', upstream: { name: 'origin/feature/x', ahead: 1, behind: 0 } }, [
        'origin',
        'origin/feature'
      ])
    ).toEqual({ kind: 'blocked', why: 'unknown', upstream: 'origin/feature/x' })
  })

  it('publishes a branch without an upstream or with a gone one of unknown remote', () => {
    expect(branchPushPlan({ name: 'main' })).toEqual({ kind: 'publish' })
    expect(
      branchPushPlan({
        name: 'main',
        upstream: { name: 'origin/main', ahead: 0, behind: 0, gone: true }
      })
    ).toEqual({ kind: 'publish' })
  })
})

describe('push remotes', () => {
  it('prefers origin for tags, then a sole remote, else asks', () => {
    expect(defaultPushRemote(['backup', 'origin'])).toBe('origin')
    expect(defaultPushRemote(['backup'])).toBe('backup')
    expect(defaultPushRemote(['backup', 'fork'])).toBeNull()
    expect(defaultPushRemote([])).toBeNull()
  })

  it('publishes a branch unasked only to a sole remote', () => {
    expect(onlyPushRemote(['backup'])).toBe('backup')
    expect(onlyPushRemote(['backup', 'origin'])).toBeNull()
    expect(onlyPushRemote([])).toBeNull()
  })
})

describe('branchWriteReasons', () => {
  const branch = { occupied: null, pushBlocked: null }

  it('blocks merge and rebase, not push, rename or delete, while an agent works', () => {
    expect(branchWriteReasons({ ...OK, headMove: 'Agent working.' }, branch)).toEqual({
      merge: 'Agent working.',
      rebase: 'Agent working.',
      push: null,
      rename: null,
      delete: null
    })
  })

  it('keeps a branch checked out elsewhere and an unpushable branch from their writes', () => {
    expect(
      branchWriteReasons(OK, { occupied: 'In another worktree.', pushBlocked: 'Renamed.' })
    ).toEqual({
      merge: null,
      rebase: null,
      push: 'Renamed.',
      rename: null,
      delete: 'In another worktree.'
    })
  })

  it('asks to update a host without ref actions before anything else but the gate', () => {
    expect(
      branchWriteReasons(
        { ...OK, refActions: false, headMove: 'Agent working.' },
        { occupied: 'In another worktree.', pushBlocked: 'Renamed.' }
      )
    ).toEqual({
      merge: 'Update the host.',
      rebase: 'Update the host.',
      push: 'Update the host.',
      rename: 'Update the host.',
      delete: 'Update the host.'
    })
  })
})

describe('isBranchNotMergedError', () => {
  it("recognizes Git's refusal to delete an unmerged branch", () => {
    expect(isBranchNotMergedError("error: The branch 'topic' is not fully merged.")).toBe(true)
    expect(isBranchNotMergedError("error: branch 'topic' not found.")).toBe(false)
  })
})

describe('upstreamRemoteBranch', () => {
  const upstream = { name: 'origin/feature/x', ahead: 0, behind: 0 }

  it('names the branch on the remote, which may differ from the local name', () => {
    expect(
      upstreamRemoteBranch({
        upstream: { ...upstream, remote: 'origin', remoteRef: 'refs/heads/feature/x' }
      })
    ).toEqual({ remote: 'origin', name: 'feature/x' })
    expect(
      upstreamRemoteBranch({
        upstream: { ...upstream, remote: 'fork', remoteRef: 'refs/heads/other' }
      })
    ).toEqual({ remote: 'fork', name: 'other' })
  })

  it('offers nothing without a remote branch to delete', () => {
    expect(upstreamRemoteBranch({})).toBeNull()
    expect(
      upstreamRemoteBranch({
        upstream: { ...upstream, gone: true, remote: 'origin', remoteRef: 'refs/heads/feature/x' }
      })
    ).toBeNull()
    expect(
      upstreamRemoteBranch({ upstream: { ...upstream, remote: '.', remoteRef: 'refs/heads/main' } })
    ).toBeNull()
    // An older host names the upstream only by its short form.
    expect(upstreamRemoteBranch({ upstream })).toBeNull()
  })
})
