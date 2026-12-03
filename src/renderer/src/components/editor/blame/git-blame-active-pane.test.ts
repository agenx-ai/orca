import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { editor } from 'monaco-editor'
import {
  publishEditorLineBlame,
  publishFocusedLineBlame,
  releaseFocusedLineBlame
} from './git-blame-line-store'
import {
  claimActiveBlamePane,
  isActiveBlamePane,
  releaseActiveBlamePane,
  subscribeActiveBlamePane
} from './git-blame-active-pane'

const storeState: { activeFileId: string | null } = vi.hoisted(() => ({
  activeFileId: 'file-1'
}))

vi.mock('@/store/index', () => ({
  useAppStore: {
    getState: () => storeState
  }
}))

function fakeEditor(
  id: string,
  focused: boolean
): Pick<editor.IStandaloneCodeEditor, 'getId' | 'hasTextFocus'> {
  return {
    getId: () => id,
    hasTextFocus: () => focused
  }
}

describe('git-blame-active-pane', () => {
  beforeEach(() => {
    storeState.activeFileId = 'file-1'
    releaseActiveBlamePane('ed-1')
    releaseActiveBlamePane('ed-2')
    publishFocusedLineBlame(null)
  })

  it('immediately notifies and deactivates the previous split of the same file on focus switch', () => {
    const ed1 = fakeEditor('ed-1', false)
    const ed2 = fakeEditor('ed-2', false)
    claimActiveBlamePane('ed-1', 'file-1')
    expect(isActiveBlamePane(ed1, 'file-1')).toBe(true)
    expect(isActiveBlamePane(ed2, 'file-1')).toBe(false)

    const seen: (string | null)[] = []
    const unsubscribe = subscribeActiveBlamePane((ownerId) => seen.push(ownerId))
    claimActiveBlamePane('ed-2', 'file-1')
    unsubscribe()

    expect(seen).toEqual(['ed-2'])
    expect(isActiveBlamePane(ed1, 'file-1')).toBe(false)
    expect(isActiveBlamePane(ed2, 'file-1')).toBe(true)
  })

  it('deactivates an unfocused pane as soon as activeFileId moves to another file', () => {
    const ed1 = fakeEditor('ed-1', false)
    claimActiveBlamePane('ed-1', 'file-1')
    expect(isActiveBlamePane(ed1, 'file-1')).toBe(true)

    storeState.activeFileId = 'file-2'
    expect(isActiveBlamePane(ed1, 'file-1')).toBe(false)
  })

  it('hands ownership back to a sibling split when the active split unmounts with published blame', () => {
    const ed2 = fakeEditor('ed-2', false)
    claimActiveBlamePane('ed-1', 'file-1')
    publishEditorLineBlame(
      'ed-1',
      'file-1',
      {
        kind: 'commit',
        commit: {
          oid: 'a'.repeat(40),
          author: 'Ada',
          authorEmail: 'ada@example.com',
          authorTime: 0,
          summary: 'subject'
        }
      },
      null,
      false
    )
    expect(isActiveBlamePane(ed2, 'file-1')).toBe(false)

    const seen: { ownerId: string | null; siblingActive: boolean }[] = []
    const unsubscribe = subscribeActiveBlamePane((ownerId) => {
      seen.push({ ownerId, siblingActive: isActiveBlamePane(ed2, 'file-1') })
    })
    releaseFocusedLineBlame('ed-1')
    releaseActiveBlamePane('ed-1')
    unsubscribe()

    expect(seen).toEqual([{ ownerId: null, siblingActive: true }])
    expect(isActiveBlamePane(ed2, 'file-1')).toBe(true)
  })
})
