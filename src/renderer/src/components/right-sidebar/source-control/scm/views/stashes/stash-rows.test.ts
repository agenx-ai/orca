import { describe, expect, it } from 'vitest'
import { gitDateMs } from '../scm-view-git-date'
import { openAllStashChanges, stashHistoryItem, stashSubject } from './stash-rows'

describe('stashSubject', () => {
  it('drops the branch prefix of messages and WIP entries', () => {
    expect(stashSubject({ message: 'On main: fix: parser', selector: 'stash@{0}' })).toBe(
      'fix: parser'
    )
    expect(stashSubject({ message: 'WIP on feature/x: 1a2b3c4 base', selector: 'stash@{1}' })).toBe(
      '1a2b3c4 base'
    )
  })

  it('falls back to the selector without a message', () => {
    expect(stashSubject({ message: '', selector: 'stash@{2}' })).toBe('stash@{2}')
  })
})

describe('stashHistoryItem', () => {
  it('maps a stash to a history item dated by its %ci date', () => {
    expect(
      stashHistoryItem({
        index: 0,
        selector: 'stash@{0}',
        commit: 'abc123',
        message: 'On main: wip',
        branch: 'main',
        date: '2024-01-02 03:04:05 +0800'
      })
    ).toEqual({
      id: 'abc123',
      parentIds: [],
      subject: 'wip',
      message: 'On main: wip',
      displayId: 'stash@{0}',
      timestamp: 1704135845000
    })
  })
})

describe('openAllStashChanges', () => {
  const entry = {
    index: 0,
    selector: 'stash@{0}',
    commit: 'abc123',
    untrackedCommit: 'def456',
    message: 'On main: wip',
    branch: 'main',
    date: null
  }
  const stash = { id: 'abc123', parentIds: [], subject: 'wip', message: 'On main: wip' }

  async function openedIds(trackedFiles: string[]): Promise<string[]> {
    const opened: string[] = []
    await openAllStashChanges(entry, stash, {
      loadCommitFiles: async () => trackedFiles,
      openHistoryCommitDiff: async (item) => {
        opened.push(item.id)
      }
    })
    return opened
  }

  it('opens the untracked files from their own commit after the tracked changes', async () => {
    expect(await openedIds(['src/a.ts'])).toEqual(['abc123', 'def456'])
  })

  it('opens only the untracked files when the stash has no tracked changes', async () => {
    expect(await openedIds([])).toEqual(['def456'])
  })
})

describe('gitDateMs', () => {
  it('reads %ci and ISO 8601 strict dates', () => {
    expect(gitDateMs('2024-01-02 03:04:05 +0800')).toBe(1704135845000)
    expect(gitDateMs('2024-01-02T03:04:05+08:00')).toBe(1704135845000)
    expect(gitDateMs('2024-01-01 19:04:05 -0000')).toBe(1704135845000)
  })

  it('is null for absent or unreadable dates', () => {
    expect(gitDateMs(null)).toBeNull()
    expect(gitDateMs('soon')).toBeNull()
  })
})
