import { describe, expect, it } from 'vitest'
import type { GitStatusEntry } from '../../../../shared/git/status/git-status-types'
import { scmHeadMarkers, scmStatusBarView, scmStatusEntryMarkers } from './scm-repo-status-view'

const read = {
  statusBranch: 'refs/heads/main',
  statusHead: '0123456789abcdef',
  initialBranch: 'main',
  catalogHead: null,
  markers: '',
  operation: 'unknown' as const,
  upstream: { hasUpstream: true, ahead: 0, behind: 0, upstreamName: 'origin/main' },
  remotes: 'present' as const
}

describe('scmStatusBarView', () => {
  it('shows markers and behind/ahead counts for a sync', () => {
    expect(
      scmStatusBarView({
        ...read,
        markers: '*+',
        upstream: { hasUpstream: true, ahead: 1, behind: 3, upstreamName: 'origin/main' }
      })
    ).toEqual({
      branch: 'main',
      markers: '*+',
      detached: false,
      operation: 'unknown',
      rebasing: false,
      sync: {
        action: 'sync',
        ahead: 1,
        behind: 3,
        upstreamName: 'origin/main',
        counts: '3↓ 1↑',
        blockedReason: null
      }
    })
  })

  it('shows no counts when level with the upstream', () => {
    expect(scmStatusBarView(read)?.sync?.counts).toBe('')
  })

  it('force pushes when the remote only holds patch-equivalent commits', () => {
    expect(
      scmStatusBarView({
        ...read,
        upstream: {
          hasUpstream: true,
          ahead: 2,
          behind: 2,
          behindCommitsArePatchEquivalent: true
        }
      })?.sync?.action
    ).toBe('force_push')
  })

  it('publishes a born branch with a remote', () => {
    expect(
      scmStatusBarView({ ...read, upstream: { hasUpstream: false, ahead: 0, behind: 0 } })?.sync
        ?.action
    ).toBe('publish')
  })

  it('keeps a branch with no remote but disables publishing', () => {
    const view = scmStatusBarView({
      ...read,
      upstream: { hasUpstream: false, ahead: 0, behind: 0 },
      remotes: 'absent'
    })
    expect(view?.branch).toBe('main')
    expect(view?.sync).toMatchObject({ action: 'publish', blockedReason: 'no-remote' })
  })

  it('offers no publish on an unborn branch', () => {
    const view = scmStatusBarView({
      ...read,
      statusHead: '(initial)',
      upstream: { hasUpstream: false, ahead: 0, behind: 0 }
    })
    expect(view?.branch).toBe('main')
    expect(view?.sync).toBeNull()
  })

  it('names a detached HEAD by its short hash and offers no sync', () => {
    const view = scmStatusBarView({ ...read, statusBranch: null, operation: 'rebase' })
    expect(view).toMatchObject({ branch: '01234567', markers: '!', detached: true, rebasing: true })
    expect(view?.sync).toBeNull()
  })

  it('adds `!` only for a merge or rebase in progress', () => {
    expect(scmStatusBarView({ ...read, markers: '*', operation: 'merge' })?.markers).toBe('*!')
    expect(scmStatusBarView({ ...read, markers: '*', operation: 'cherry-pick' })?.markers).toBe('*')
    expect(scmStatusBarView({ ...read, markers: '+', operation: 'revert' })?.markers).toBe('+')
  })

  it('disables Publish without a remote and keeps it while the remote list is pending or unreadable', () => {
    const unpublished = { hasUpstream: false, ahead: 0, behind: 0 }
    expect(
      scmStatusBarView({ ...read, upstream: unpublished, remotes: 'absent' })?.sync
    ).toMatchObject({ action: 'publish', blockedReason: 'no-remote' })
    expect(
      scmStatusBarView({ ...read, upstream: unpublished, remotes: 'pending' })?.sync
    ).toMatchObject({ action: 'publish', blockedReason: null })
    expect(
      scmStatusBarView({ ...read, upstream: unpublished, remotes: 'unknown' })?.sync
    ).toMatchObject({ action: 'publish', blockedReason: null })
    expect(scmStatusBarView({ ...read, upstream: undefined })?.sync).toBeNull()
  })

  it('falls back to the catalog HEAD before the first read', () => {
    const view = scmStatusBarView({
      ...read,
      statusBranch: undefined,
      statusHead: null,
      initialBranch: null,
      catalogHead: 'fedcba9876543210'
    })
    expect(view).toMatchObject({ branch: 'fedcba98', detached: true, sync: null })
  })

  it('hides while neither branch nor HEAD is known', () => {
    expect(
      scmStatusBarView({ ...read, statusBranch: undefined, initialBranch: null, statusHead: null })
    ).toBeNull()
  })
})

describe('scmHeadMarkers', () => {
  it('appends `!` for merge and rebase only', () => {
    expect(scmHeadMarkers('*+', 'merge')).toBe('*+!')
    expect(scmHeadMarkers('', 'rebase')).toBe('!')
    expect(scmHeadMarkers('*', 'cherry-pick')).toBe('*')
    expect(scmHeadMarkers('+', 'revert')).toBe('+')
    expect(scmHeadMarkers('', 'unknown')).toBe('')
  })
})

describe('scmStatusEntryMarkers', () => {
  it('marks working-tree and staged entries, not unresolved conflicts', () => {
    const entries: GitStatusEntry[] = [
      { path: 'a', area: 'unstaged', status: 'modified' },
      { path: 'b', area: 'staged', status: 'added' }
    ]
    expect(scmStatusEntryMarkers(entries)).toBe('*+')
    const conflicted: GitStatusEntry[] = [
      { path: 'c', area: 'unstaged', status: 'modified', conflictStatus: 'unresolved' }
    ]
    expect(scmStatusEntryMarkers(conflicted)).toBe('')
  })
})
