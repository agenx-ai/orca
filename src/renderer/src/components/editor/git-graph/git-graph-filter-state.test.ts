import { beforeEach, describe, expect, it } from 'vitest'
import { useAppStore } from '@/store/index'
import {
  adoptResolvedGitGraphFilter,
  readGitGraphFilter,
  writeGitGraphFilter
} from './git-graph-filter-state'

const WORKTREE = 'r::/repo'
const filters = () => useAppStore.getState().gitGraphFiltersByWorktree

describe('git graph filters per host', () => {
  beforeEach(() => {
    useAppStore.setState({ gitGraphFiltersByWorktree: { [WORKTREE]: ['refs/heads/old'] } })
  })

  it('keeps a filter saved before keys carried hosts until a host sets its own', () => {
    expect(readGitGraphFilter(filters(), WORKTREE, 'local')).toEqual(['refs/heads/old'])

    writeGitGraphFilter(WORKTREE, 'local', ['refs/heads/main'])

    expect(readGitGraphFilter(filters(), WORKTREE, 'local')).toEqual(['refs/heads/main'])
    expect(readGitGraphFilter(filters(), WORKTREE, 'ssh:box')).toEqual(['refs/heads/old'])
  })

  it('drops refs another host lacks only from that host’s filter', () => {
    writeGitGraphFilter(WORKTREE, 'local', ['refs/heads/feature'])
    writeGitGraphFilter(WORKTREE, 'ssh:box', ['refs/heads/feature'])

    adoptResolvedGitGraphFilter(WORKTREE, 'ssh:box', ['refs/heads/feature'], {
      items: [],
      hasMore: false,
      hasIncomingChanges: false,
      hasOutgoingChanges: false,
      limit: 50,
      resolvedRefs: []
    })

    expect(readGitGraphFilter(filters(), WORKTREE, 'ssh:box')).toBe('head')
    expect(readGitGraphFilter(filters(), WORKTREE, 'local')).toEqual(['refs/heads/feature'])
  })
})
