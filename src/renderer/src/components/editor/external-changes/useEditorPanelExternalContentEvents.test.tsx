// @vitest-environment happy-dom

import { act, cleanup, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { notifyEditorFileCacheStale } from '../autosave/editor-autosave'
import type { DiffContent, FileContent } from '../loading/editor-panel-content-types'
import { useEditorPanelExternalContentEvents } from './useEditorPanelExternalContentEvents'

vi.mock('@/lib/workspace/ownership/connection-context', () => ({
  getConnectionIdForFile: () => undefined
}))

function createFile(id: string, patch: Partial<OpenFile> = {}): OpenFile {
  return {
    id,
    filePath: '/repo/a.ts',
    relativePath: 'a.ts',
    worktreeId: 'wt-1',
    language: 'typescript',
    isDirty: false,
    mode: 'edit',
    ...patch
  }
}

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
})

describe('useEditorPanelExternalContentEvents cache-stale handling', () => {
  it('evicts diff cache and force-reloads a visible unstaged diff tab', () => {
    const diffTab = createFile('diff-1', { mode: 'diff', diffSource: 'unstaged' })
    let diffContents: Record<string, DiffContent> = {
      'diff-1': {
        kind: 'text',
        originalContent: 'a',
        modifiedContent: 'old',
        originalIsBinary: false,
        modifiedIsBinary: false
      }
    }
    const invalidateContent = vi.fn()
    const loadDiffContent = vi.fn().mockResolvedValue(undefined)
    const loadFileContent = vi.fn().mockResolvedValue(undefined)

    renderHook(() =>
      useEditorPanelExternalContentEvents({
        activeContentFileIdRef: { current: 'diff-1' },
        invalidateContent,
        invalidateDiffContent: vi.fn(),
        isVisibleRef: { current: true },
        loadDiffContent,
        loadFileContent,
        openFilesRef: { current: [diffTab] },
        editorViewModeRef: { current: {} },
        setFileContents: vi.fn(),
        setDiffContents: (updater) => {
          diffContents = typeof updater === 'function' ? updater(diffContents) : updater
        }
      })
    )

    act(() => {
      notifyEditorFileCacheStale('diff-1')
    })

    expect(invalidateContent).toHaveBeenCalledWith(['diff-1'])
    expect(diffContents['diff-1']).toBeUndefined()
    expect(loadDiffContent).toHaveBeenCalledWith(diffTab, { force: true })
    expect(loadFileContent).not.toHaveBeenCalled()
  })

  it('evicts diff cache without eager reload when the diff tab is hidden', () => {
    const diffTab = createFile('diff-1', { mode: 'diff', diffSource: 'unstaged' })
    let diffContents: Record<string, DiffContent> = {
      'diff-1': {
        kind: 'text',
        originalContent: 'a',
        modifiedContent: 'old',
        originalIsBinary: false,
        modifiedIsBinary: false
      }
    }
    const loadDiffContent = vi.fn().mockResolvedValue(undefined)

    renderHook(() =>
      useEditorPanelExternalContentEvents({
        activeContentFileIdRef: { current: 'edit-1' },
        invalidateContent: vi.fn(),
        invalidateDiffContent: vi.fn(),
        isVisibleRef: { current: true },
        loadDiffContent,
        loadFileContent: vi.fn().mockResolvedValue(undefined),
        openFilesRef: { current: [diffTab] },
        editorViewModeRef: { current: {} },
        setFileContents: vi.fn(),
        setDiffContents: (updater) => {
          diffContents = typeof updater === 'function' ? updater(diffContents) : updater
        }
      })
    )

    act(() => {
      notifyEditorFileCacheStale('diff-1')
    })

    expect(diffContents['diff-1']).toBeUndefined()
    expect(loadDiffContent).not.toHaveBeenCalled()
  })

  it('reloads both file and diff content for a visible edit tab in changes mode', () => {
    const editTab = createFile('edit-1', { mode: 'edit' })
    let fileContents: Record<string, FileContent> = {
      'edit-1': { content: 'old', isBinary: false }
    }
    let diffContents: Record<string, DiffContent> = {
      'edit-1': {
        kind: 'text',
        originalContent: 'base',
        modifiedContent: 'old',
        originalIsBinary: false,
        modifiedIsBinary: false
      }
    }
    const loadDiffContent = vi.fn().mockResolvedValue(undefined)
    const loadFileContent = vi.fn().mockResolvedValue(undefined)

    renderHook(() =>
      useEditorPanelExternalContentEvents({
        activeContentFileIdRef: { current: 'edit-1' },
        invalidateContent: vi.fn(),
        invalidateDiffContent: vi.fn(),
        isVisibleRef: { current: true },
        loadDiffContent,
        loadFileContent,
        openFilesRef: { current: [editTab] },
        editorViewModeRef: { current: { 'edit-1': 'changes' } },
        setFileContents: (updater) => {
          fileContents = typeof updater === 'function' ? updater(fileContents) : updater
        },
        setDiffContents: (updater) => {
          diffContents = typeof updater === 'function' ? updater(diffContents) : updater
        }
      })
    )

    act(() => {
      notifyEditorFileCacheStale('edit-1')
    })

    expect(fileContents['edit-1']).toBeUndefined()
    expect(diffContents['edit-1']).toBeUndefined()
    expect(loadFileContent).toHaveBeenCalledWith('/repo/a.ts', 'edit-1', 'wt-1', 'a.ts', {
      force: true
    })
    expect(loadDiffContent).toHaveBeenCalledWith(editTab, { force: true })
  })
})
