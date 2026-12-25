import { expect, it } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { buildEditorSessionData } from './workspace-session'

it('does not restore a comparison draft to a replacement file at the same path', () => {
  const current: OpenFile = {
    id: 'replacement-tab',
    filePath: '/repo/file.txt',
    relativePath: 'file.txt',
    worktreeId: 'worktree',
    language: 'plaintext',
    mode: 'edit',
    isDirty: false
  }
  const orphan: OpenFile = {
    ...current,
    id: 'old-tab',
    isDirty: true,
    comparisonSourceLost: 'comparison-view:left'
  }
  const session = buildEditorSessionData(
    [orphan, current],
    { [orphan.id]: 'unsaved text of the old file' },
    {},
    {},
    {}
  )
  const files = session.openFilesByWorktree?.worktree
  expect(files).toHaveLength(1)
  expect(files?.[0]?.filePath).toBe('/repo/file.txt')
  expect(files?.[0]?.dirtyDraftContent).toBeUndefined()
})
