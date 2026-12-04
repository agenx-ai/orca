import { describe, expect, it } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { getEditorDisplayLabel } from './editor-labels'

const BRANCH_FILE: OpenFile = {
  id: 'branch',
  filePath: '/repo',
  relativePath: 'Branch Changes',
  worktreeId: 'wt',
  language: 'plaintext',
  isDirty: false,
  mode: 'diff',
  diffSource: 'combined-branch',
  branchCompare: {
    baseRef: 'refs/heads/main',
    baseOid: null,
    compareRef: 'HEAD',
    headOid: null,
    mergeBase: null,
    compareVersion: 'v1'
  }
}

describe('getEditorDisplayLabel', () => {
  it('shows the branch compare base as a short ref', () => {
    expect(getEditorDisplayLabel(BRANCH_FILE)).toBe('Branch Changes (main)')
  })
})
