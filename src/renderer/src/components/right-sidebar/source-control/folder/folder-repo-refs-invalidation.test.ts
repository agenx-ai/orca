import { describe, expect, it } from 'vitest'
import { createFolderNestedGitSelector } from '../../../../../../shared/folder-workspaces/folder-nested-git'
import {
  invalidateFolderRepoRefs,
  observeFolderRepoStatusSignature,
  readFolderRepoRefsRevision,
  settleFolderRepoStatusSignature
} from './folder-repo-refs-invalidation'

function statusRead(worktreeId: string, signature: string): void {
  settleFolderRepoStatusSignature(worktreeId, signature)
  observeFolderRepoStatusSignature(worktreeId, signature)
}

describe('folder repo refs invalidation', () => {
  it('publishes each outside move, including one right after another', () => {
    const id = createFolderNestedGitSelector('folder:refs-outside', 'repo')
    statusRead(id, 'head-a')
    const start = readFolderRepoRefsRevision(id)
    statusRead(id, 'head-b')
    expect(readFolderRepoRefsRevision(id)).toBe(start + 1)
    statusRead(id, 'head-c')
    expect(readFolderRepoRefsRevision(id)).toBe(start + 2)
    statusRead(id, 'head-c')
    expect(readFolderRepoRefsRevision(id)).toBe(start + 2)
  })

  it('adopts the read after our own invalidation without publishing it again', () => {
    const id = createFolderNestedGitSelector('folder:refs-own', 'repo')
    statusRead(id, 'head-a')
    expect(invalidateFolderRepoRefs(id)).toBe(true)
    const afterWrite = readFolderRepoRefsRevision(id)
    statusRead(id, 'head-b')
    expect(readFolderRepoRefsRevision(id)).toBe(afterWrite)
  })
})
