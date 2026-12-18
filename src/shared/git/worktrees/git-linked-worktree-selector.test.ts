import { describe, expect, it } from 'vitest'
import {
  createFolderNestedGitSelector,
  folderNestedGitOwnerSelector,
  folderWorkspaceIdFromNestedGitSelector
} from '../../folder-workspaces/folder-nested-git'
import {
  createLinkedWorktreeGitSelector,
  isLinkedWorktreeGitSelector,
  parseLinkedWorktreeGitSelector,
  unwrapLinkedWorktreeGitSelector
} from './git-linked-worktree-selector'

describe('git-linked-worktree-selector', () => {
  it('round-trips nested and Windows paths, with or without id: prefix', () => {
    const nestedParent = createFolderNestedGitSelector('folder:ws-1', 'repos/app')
    const selector = createLinkedWorktreeGitSelector(nestedParent, 'C:\\work\\outside-wt')

    expect(isLinkedWorktreeGitSelector(selector)).toBe(true)
    expect(isLinkedWorktreeGitSelector(`id:${selector}`)).toBe(true)
    expect(parseLinkedWorktreeGitSelector(selector)).toEqual({
      parentSelector: nestedParent,
      worktreePath: 'C:\\work\\outside-wt'
    })
    expect(parseLinkedWorktreeGitSelector(`id:${selector}`)).toEqual({
      parentSelector: nestedParent,
      worktreePath: 'C:\\work\\outside-wt'
    })
    expect(unwrapLinkedWorktreeGitSelector(`id:${selector}`)).toBe(nestedParent)
    expect(folderNestedGitOwnerSelector(selector)).toBe('folder:ws-1')
    expect(folderWorkspaceIdFromNestedGitSelector(selector)).toBe('ws-1')
  })

  it('unwraps catalog parent selectors cleanly', () => {
    const selector = createLinkedWorktreeGitSelector('wt-catalog-1', '/tmp/outside-wt')
    expect(folderNestedGitOwnerSelector(selector)).toBe('wt-catalog-1')
    expect(folderWorkspaceIdFromNestedGitSelector(selector)).toBeNull()
  })

  it('rejects malformed or non-linked selectors', () => {
    expect(isLinkedWorktreeGitSelector('nested:folder%3A1:repo')).toBe(false)
    expect(parseLinkedWorktreeGitSelector('linked-worktree:')).toBeNull()
    expect(parseLinkedWorktreeGitSelector('linked-worktree::%2Fpath')).toBeNull()
    expect(parseLinkedWorktreeGitSelector('linked-worktree:parent:')).toBeNull()
    expect(parseLinkedWorktreeGitSelector('linked-worktree:%E0%A4%A:%2Fpath')).toBeNull()
  })
})
