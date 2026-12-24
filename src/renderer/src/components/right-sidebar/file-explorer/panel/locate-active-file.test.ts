import { describe, expect, it } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { resolveLocatableActiveFile } from './locate-active-file'

function makeFile(overrides: Partial<OpenFile> = {}): OpenFile {
  return {
    id: 'file-1',
    filePath: '/repo/src/a.ts',
    relativePath: 'src/a.ts',
    worktreeId: 'wt-1',
    language: 'typescript',
    isDirty: false,
    mode: 'edit',
    ...overrides
  }
}

function resolve(overrides: Partial<Parameters<typeof resolveLocatableActiveFile>[0]> = {}) {
  const file = makeFile()
  return resolveLocatableActiveFile({
    activeFileId: file.id,
    activeWorktreeId: 'wt-1',
    worktreePath: '/repo',
    openFiles: [file],
    ...overrides
  })
}

describe('resolveLocatableActiveFile', () => {
  it('returns an edit-mode file inside the active worktree', () => {
    expect(resolve()?.filePath).toBe('/repo/src/a.ts')
  })

  it('returns a markdown-preview file inside the active worktree', () => {
    const file = makeFile({ mode: 'markdown-preview', filePath: '/repo/docs/a.md' })
    expect(resolve({ openFiles: [file] })?.id).toBe(file.id)
  })

  it('rejects a file belonging to another worktree', () => {
    const file = makeFile({ worktreeId: 'wt-2' })
    expect(resolve({ openFiles: [file] })).toBeNull()
  })

  it('rejects a diff-mode file', () => {
    const file = makeFile({ mode: 'diff' })
    expect(resolve({ openFiles: [file] })).toBeNull()
  })

  it('rejects an untitled file', () => {
    const file = makeFile({ isUntitled: true })
    expect(resolve({ openFiles: [file] })).toBeNull()
  })

  it('rejects a git revision file', () => {
    const file = makeFile({
      gitRevision: {
        oid: 'abc1234',
        path: 'src/a.ts',
        git: { target: { kind: 'local' }, worktreeId: 'wt-1', worktreePath: '/repo' }
      }
    })
    expect(resolve({ openFiles: [file] })).toBeNull()
  })

  it('rejects a file outside the worktree', () => {
    const file = makeFile({ filePath: '/elsewhere/a.ts' })
    expect(resolve({ openFiles: [file] })).toBeNull()
  })

  it('rejects when there is no active file or worktree root', () => {
    expect(resolve({ activeFileId: null })).toBeNull()
    expect(resolve({ activeWorktreeId: null })).toBeNull()
    expect(resolve({ worktreePath: null })).toBeNull()
    expect(resolve({ openFiles: [] })).toBeNull()
  })
})
