import { describe, expect, it } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { isMobilePublishableOpenFile } from './mobile-session-surfaces'

const diffTab = (diffSource: OpenFile['diffSource']): OpenFile => ({
  id: `wt::diff::${diffSource}::a.txt`,
  filePath: '/repo/a.txt',
  relativePath: 'a.txt',
  worktreeId: 'wt',
  language: 'plaintext',
  mode: 'diff',
  diffSource,
  isDirty: false,
  runtimeEnvironmentId: null
})

describe('mobile file diff tabs', () => {
  it('publishes no ref ↔ working tree diff, which mobile would show as a working-tree diff', () => {
    expect(isMobilePublishableOpenFile(diffTab('ref-worktree'))).toBe(false)
    expect(isMobilePublishableOpenFile(diffTab('combined-ref-worktree'))).toBe(false)
    expect(isMobilePublishableOpenFile(diffTab('unstaged'))).toBe(true)
  })
})
