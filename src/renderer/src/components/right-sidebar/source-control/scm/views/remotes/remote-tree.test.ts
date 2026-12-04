import { describe, expect, it } from 'vitest'
import type {
  GitHistoryItem,
  GitHistoryItemRef
} from '../../../../../../../../shared/git/history/git-history-types'
import {
  groupRemoteBranches,
  remoteBranchTipTimes,
  remoteTrackingSourceBranch
} from './remote-tree'

function remoteRef(name: string, revision?: string): GitHistoryItemRef {
  return {
    id: `refs/remotes/${name}`,
    name,
    category: 'remote branches',
    ...(revision ? { revision } : {})
  }
}

function remote(name: string): { name: string; fetchUrl: string; pushUrl: string } {
  return { name, fetchUrl: `git@host:${name}.git`, pushUrl: `git@host:${name}.git` }
}

describe('groupRemoteBranches', () => {
  it('files each ref under the longest matching remote and drops unknown remotes', () => {
    const groups = groupRemoteBranches(
      [remote('origin'), remote('origin/x'), remote('sync')],
      [
        remoteRef('origin/main'),
        remoteRef('origin/x/main'),
        remoteRef('origin/feature/a'),
        remoteRef('gone/main'),
        remoteRef('sync/main')
      ]
    )
    expect(
      groups.map((group) => [group.remote.name, group.branches.map((entry) => entry.shortName)])
    ).toEqual([
      ['origin', ['main', 'feature/a']],
      ['origin/x', ['main']],
      ['sync', ['main']]
    ])
  })

  it('keeps remotes without branches', () => {
    expect(groupRemoteBranches([remote('backup')], [])).toEqual([
      { remote: remote('backup'), branches: [] }
    ])
  })
})

describe('remoteBranchTipTimes', () => {
  it('maps each branch to its tip commit time when the tip is listed', () => {
    const branches = [
      { ref: remoteRef('origin/main', 'aaa'), shortName: 'main' },
      { ref: remoteRef('origin/old', 'ccc'), shortName: 'old' },
      { ref: remoteRef('origin/dev'), shortName: 'dev' }
    ]
    const items: GitHistoryItem[] = [
      { id: 'aaa', parentIds: ['bbb'], subject: 's', message: 's', timestamp: 2000 },
      { id: 'bbb', parentIds: [], subject: 's', message: 's', timestamp: 1000 }
    ]
    expect([...remoteBranchTipTimes(branches, items)]).toEqual([['refs/remotes/origin/main', 2000]])
  })
})

describe('remoteTrackingSourceBranch', () => {
  const standard = '+refs/heads/*:refs/remotes/origin/*'

  it('reverses the standard refspec, branch folders included', () => {
    expect(remoteTrackingSourceBranch('refs/remotes/origin/feature/x', [standard])).toBe(
      'feature/x'
    )
  })

  it('names the remote branch a renamed mapping fetches, not the tracking name', () => {
    expect(
      remoteTrackingSourceBranch('refs/remotes/origin/topic', [
        '+refs/heads/feature:refs/remotes/origin/topic'
      ])
    ).toBe('feature')
  })

  it('refuses refs fetched from outside refs/heads or from two sources', () => {
    const pulls = '+refs/pull/*/head:refs/remotes/origin/pr/*'
    expect(remoteTrackingSourceBranch('refs/remotes/origin/pr/5', [pulls])).toBeNull()
    expect(remoteTrackingSourceBranch('refs/remotes/origin/pr/5', [standard, pulls])).toBeNull()
    expect(remoteTrackingSourceBranch('refs/remotes/origin/main', [standard, pulls])).toBe('main')
  })

  it('refuses refs no refspec maps, excluded sources, and refspecs it does not know', () => {
    expect(remoteTrackingSourceBranch('refs/remotes/origin/main', [])).toBeNull()
    expect(
      remoteTrackingSourceBranch('refs/remotes/origin/main', ['+refs/heads/*:refs/remotes/up/*'])
    ).toBeNull()
    expect(
      remoteTrackingSourceBranch('refs/remotes/origin/wip/a', [standard, '^refs/heads/wip/*'])
    ).toBeNull()
    expect(remoteTrackingSourceBranch('refs/remotes/origin/main', undefined)).toBeNull()
  })
})
