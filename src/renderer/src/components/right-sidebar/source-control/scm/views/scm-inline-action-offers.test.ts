import { describe, expect, it } from 'vitest'
import { branchInlineActionOffers, commitInlineActionOffers } from './scm-inline-action-offers'

const branch = { kind: 'local', hasRemote: true, hasReviewUrl: false, alt: false } as const
const synced = { ahead: 0, behind: 0 }

describe('branch inline actions', () => {
  it('offers switch and working tree comparison for the current branch, with create review after fetch', () => {
    expect(
      branchInlineActionOffers({ ...branch, kind: 'current', upstream: synced, hasReviewUrl: true })
    ).toEqual(['switch', 'fetch', 'create-review', 'compare-working'])
    expect(
      branchInlineActionOffers({ ...branch, kind: 'current', upstream: synced, alt: true })
    ).toEqual(['switch', 'pull', 'compare-working'])
  })

  it('replaces checkout with Open Worktree for an occupied branch', () => {
    expect(branchInlineActionOffers({ ...branch, kind: 'occupied', hasRemote: false })).toEqual([
      'open-worktree',
      'compare-head'
    ])
  })

  it('swaps fetch and both comparisons when Alt is held on a synced branch', () => {
    expect(branchInlineActionOffers({ ...branch, upstream: synced })).toEqual([
      'switch-to',
      'fetch',
      'compare-head'
    ])
    expect(branchInlineActionOffers({ ...branch, upstream: synced, alt: true })).toEqual([
      'switch-to',
      'pull',
      'compare-working'
    ])
  })

  it.each([
    { ahead: 0, behind: 1 },
    { ahead: 2, behind: 1 }
  ])('prefers Pull when behind, with Alt Fetch (%o)', (upstream) => {
    expect(branchInlineActionOffers({ ...branch, upstream })).toEqual([
      'switch-to',
      'pull',
      'compare-head'
    ])
    expect(branchInlineActionOffers({ ...branch, upstream, alt: true })).toEqual([
      'switch-to',
      'fetch',
      'compare-working'
    ])
  })

  it('never replaces Push or Publish with another sync action', () => {
    expect(
      branchInlineActionOffers({ ...branch, upstream: { ahead: 1, behind: 0 }, alt: true })
    ).toEqual(['switch-to', 'push', 'compare-working'])
    expect(branchInlineActionOffers({ ...branch })).toEqual([
      'switch-to',
      'publish',
      'compare-head'
    ])
    expect(branchInlineActionOffers({ ...branch, alt: true })).toEqual([
      'switch-to',
      'publish',
      'compare-working'
    ])
    expect(branchInlineActionOffers({ ...branch, hasRemote: false, hasReviewUrl: true })).toEqual([
      'switch-to',
      'compare-head'
    ])
  })

  it('offers Fetch but not checkout or Pull for remote branches', () => {
    expect(branchInlineActionOffers({ ...branch, kind: 'remote', hasReviewUrl: true })).toEqual([
      'fetch',
      'create-review',
      'compare-head'
    ])
    expect(branchInlineActionOffers({ ...branch, kind: 'remote', alt: true })).toEqual([
      'fetch',
      'compare-working'
    ])
  })
})

const commit = {
  head: false,
  currentHistory: true,
  unpushed: false,
  hasRemote: true,
  hasUpstream: true,
  hasHostedRemote: false,
  alt: false
}
const readActions = ['open-changes', 'compare-head', 'copy-sha']

describe('commit inline actions', () => {
  it('keeps Undo on HEAD regardless of publication, and only offers Push while unpublished with remotes', () => {
    expect(commitInlineActionOffers({ ...commit, head: true })).toEqual(['undo', ...readActions])
    expect(
      commitInlineActionOffers({ ...commit, head: true, unpushed: true, hasUpstream: false })
    ).toEqual(['undo', 'push', ...readActions])
    expect(
      commitInlineActionOffers({
        ...commit,
        head: true,
        unpushed: true,
        hasRemote: false,
        hasUpstream: false
      })
    ).toEqual(['undo', ...readActions])
  })

  it('omits HEAD writes when the same commit appears outside current branch history', () => {
    expect(
      commitInlineActionOffers({ ...commit, head: true, unpushed: true, currentHistory: false })
    ).toEqual(readActions)
  })

  it('offers Push to Here only for unpublished non-HEAD commits with a tracking branch in current history', () => {
    expect(commitInlineActionOffers({ ...commit, unpushed: true })).toEqual([
      'push-to',
      ...readActions
    ])
    expect(commitInlineActionOffers({ ...commit, unpushed: true, hasUpstream: false })).toEqual(
      readActions
    )
    expect(commitInlineActionOffers({ ...commit, unpushed: true, currentHistory: false })).toEqual(
      readActions
    )
    expect(commitInlineActionOffers(commit)).toEqual(readActions)
  })

  it('preserves action order and switches all four read actions with Alt on a hosted remote', () => {
    expect(commitInlineActionOffers({ ...commit, hasHostedRemote: true })).toEqual([
      ...readActions,
      'open-remote'
    ])
    expect(
      commitInlineActionOffers({
        ...commit,
        head: true,
        unpushed: true,
        hasHostedRemote: true,
        alt: true
      })
    ).toEqual([
      'undo',
      'push',
      'open-working-changes',
      'compare-working',
      'copy-message',
      'copy-remote'
    ])
    expect(commitInlineActionOffers({ ...commit, alt: true })).toEqual([
      'open-working-changes',
      'compare-working',
      'copy-message'
    ])
  })
})
