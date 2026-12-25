// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { editor } from 'monaco-editor'
import { MenuId, MenuRegistry } from 'monaco-editor/esm/vs/platform/actions/common/actions.js'
import { CommandsRegistry } from 'monaco-editor/esm/vs/platform/commands/common/commands.js'
import { installDiffHunkStaging } from './diff-hunk-staging'

function textModel(text: string, uri = 'inmemory://model/1') {
  let value = text
  let disposed = false
  return {
    uri: { toString: () => uri },
    getValue: () => value,
    getValueLength: (_eol?: unknown, _includeBom?: boolean) => value.length,
    getEOL: () => '\n',
    isDisposed: () => disposed,
    setValue: (next: string) => {
      value = next
    },
    getFullModelRange: () => ({
      startLineNumber: 1,
      startColumn: 1,
      endLineNumber: 1,
      endColumn: 1
    }),
    getVersionId: () => 1,
    dispose: () => {
      disposed = true
    }
  }
}

type FakeModel = ReturnType<typeof textModel>
type ActionDescriptor = {
  id: string
  run: () => void
}

function fakeDiffEditor(args: {
  original: FakeModel
  modified: FakeModel
  changes: {
    originalStartLineNumber: number
    originalEndLineNumber: number
    modifiedStartLineNumber: number
    modifiedEndLineNumber: number
  }[]
  selections: { startLineNumber: number; endLineNumber: number }[]
}) {
  const model = { original: args.original, modified: args.modified }
  const actions = new Map<string, ActionDescriptor>()
  let selections = args.selections
  const modifiedEditor: editor.IStandaloneCodeEditor = Object.assign(Object.create(null), {
    onDidChangeModelContent: () => ({ dispose: () => {} }),
    addAction: (descriptor: ActionDescriptor) => {
      actions.set(descriptor.id, descriptor)
      return { dispose: () => {} }
    },
    getSelections: () => selections,
    pushUndoStop: () => {},
    executeEdits: (_source: string, edits: { range: unknown; text: string }[]) => {
      const edit = edits[0]
      if (edit) {
        args.modified.setValue(edit.text)
      }
    },
    setSelections: (next: typeof selections) => {
      selections = next
    },
    getModel: () => args.modified
  })
  const originalEditor: editor.ICodeEditor = Object.assign(Object.create(null), {
    onDidChangeModelContent: () => ({ dispose: () => {} })
  })
  const diffEditor: editor.IStandaloneDiffEditor = Object.assign(Object.create(null), {
    getModifiedEditor: () => modifiedEditor,
    getOriginalEditor: () => originalEditor,
    onDidChangeModel: () => ({ dispose: () => {} }),
    onDidUpdateDiff: () => ({ dispose: () => {} }),
    getModel: () => model,
    getLineChanges: () => args.changes
  })
  return { diffEditor, modifiedEditor, actions }
}

const INDEX = '1\n2\n3\n4\n5\n'
const WORKTREE = '1\nX\n3\n4\nY\n'
const TWO_HUNKS = [
  {
    originalStartLineNumber: 2,
    originalEndLineNumber: 2,
    modifiedStartLineNumber: 2,
    modifiedEndLineNumber: 2
  },
  {
    originalStartLineNumber: 5,
    originalEndLineNumber: 5,
    modifiedStartLineNumber: 5,
    modifiedEndLineNumber: 5
  }
]

const installed: { dispose: () => void }[] = []

afterEach(() => {
  for (const disposable of installed.splice(0)) {
    disposable.dispose()
  }
  vi.clearAllMocks()
})

function writer() {
  const write = vi.fn(async () => true)
  return Object.assign(write, {
    writing: () => false
  })
}

describe('diff hunk staging menus', () => {
  it('offers the real hunk and selection toolbar Stage commands for registered diff editors', () => {
    const original = textModel(INDEX)
    const modified = textModel(WORKTREE)
    const { diffEditor } = fakeDiffEditor({
      original,
      modified,
      changes: TWO_HUNKS,
      selections: []
    })
    const stage = writer()
    installed.push(
      installDiffHunkStaging(diffEditor, {
        mode: 'unstaged',
        relativePath: 'src/a.ts',
        write: stage,
        canRevert: true,
        save: vi.fn()
      })
    )

    const hunkCommands = MenuRegistry.getMenuItems(MenuId.DiffEditorHunkToolbar).map((item) =>
      'command' in item ? item.command.id : ''
    )
    const selectionCommands = MenuRegistry.getMenuItems(MenuId.DiffEditorSelectionToolbar).map(
      (item) => ('command' in item ? item.command.id : '')
    )
    expect(hunkCommands).toContain('orca.diff.stageHunk')
    expect(selectionCommands).toContain('orca.diff.stageSelection')
    expect(CommandsRegistry.getCommand('orca.diff.stageHunk')).toBeDefined()
    expect(CommandsRegistry.getCommand('orca.diff.stageSelection')).toBeDefined()
  })

  it('stages the block the toolbar names and leaves the other block in the working tree', async () => {
    const original = textModel(INDEX)
    const modified = textModel(WORKTREE)
    const { diffEditor } = fakeDiffEditor({
      original,
      modified,
      changes: TWO_HUNKS,
      selections: []
    })
    const stage = writer()
    installed.push(
      installDiffHunkStaging(diffEditor, {
        mode: 'unstaged',
        relativePath: 'src/a.ts',
        write: stage,
        canRevert: true,
        save: vi.fn()
      })
    )

    const command = CommandsRegistry.getCommand('orca.diff.stageHunk')
    expect(command).toBeDefined()
    command?.handler(Object.create(null), {
      modifiedUri: modified.uri.toString(),
      originalWithModifiedChanges: '1\nX\n3\n4\n5\n'
    })

    await vi.waitFor(() => {
      expect(stage).toHaveBeenCalledTimes(1)
      expect(original.getValue()).toBe('1\nX\n3\n4\n5\n')
    })
    expect(stage).toHaveBeenCalledWith(
      'src/a.ts',
      '1\nX\n3\n4\n5\n',
      'stage',
      expect.objectContaining({
        baseline: expect.objectContaining({ expectedIndexContent: INDEX })
      })
    )
    expect(original.getValue()).toContain('4\n5')
    expect(original.getValue()).not.toContain('Y')
  })

  it('stages only the selected context-menu range and writes no working-tree text', async () => {
    const original = textModel(INDEX)
    const modified = textModel(WORKTREE)
    const { diffEditor, actions } = fakeDiffEditor({
      original,
      modified,
      changes: TWO_HUNKS,
      selections: [{ startLineNumber: 2, endLineNumber: 2 }]
    })
    const stage = writer()
    installed.push(
      installDiffHunkStaging(diffEditor, {
        mode: 'unstaged',
        relativePath: 'src/a.ts',
        write: stage,
        canRevert: true,
        save: vi.fn()
      })
    )

    actions.get('orca.diff.stageSelectedRanges')?.run()

    await vi.waitFor(() => {
      expect(stage).toHaveBeenCalledTimes(1)
      expect(original.getValue()).toBe('1\nX\n3\n4\n5\n')
    })
    expect(stage).toHaveBeenCalledWith('src/a.ts', '1\nX\n3\n4\n5\n', 'stage', expect.anything())
    expect(modified.getValue()).toBe(WORKTREE)
  })

  it('reverts only the selected working range and saves the rest of the working text', async () => {
    const original = textModel(INDEX)
    const modified = textModel(WORKTREE)
    const { diffEditor, actions } = fakeDiffEditor({
      original,
      modified,
      changes: TWO_HUNKS,
      selections: [{ startLineNumber: 5, endLineNumber: 5 }]
    })
    const stage = writer()
    const save = vi.fn()
    installed.push(
      installDiffHunkStaging(diffEditor, {
        mode: 'unstaged',
        relativePath: 'src/a.ts',
        write: stage,
        canRevert: true,
        save
      })
    )

    actions.get('orca.diff.revertSelectedRanges')?.run()

    await vi.waitFor(() => {
      expect(modified.getValue()).toBe('1\nX\n3\n4\n5\n')
    })
    expect(stage).not.toHaveBeenCalled()
    expect(modified.getValue()).toContain('X')
    expect(save).toHaveBeenCalledTimes(1)
  })

  it('unstages only the selected index range and keeps the other staged block', async () => {
    const head = textModel(INDEX)
    const index = textModel(WORKTREE)
    const { diffEditor, actions } = fakeDiffEditor({
      original: head,
      modified: index,
      changes: TWO_HUNKS,
      selections: [{ startLineNumber: 2, endLineNumber: 2 }]
    })
    const stage = writer()
    installed.push(
      installDiffHunkStaging(diffEditor, {
        mode: 'staged',
        relativePath: 'src/a.ts',
        write: stage,
        canRevert: false,
        save: vi.fn()
      })
    )

    actions.get('orca.diff.unstageSelectedRanges')?.run()

    await vi.waitFor(() => {
      expect(stage).toHaveBeenCalledTimes(1)
      expect(index.getValue()).toBe('1\n2\n3\n4\nY\n')
    })
    expect(stage).toHaveBeenCalledWith(
      'src/a.ts',
      '1\n2\n3\n4\nY\n',
      'unstage',
      expect.objectContaining({
        baseline: expect.objectContaining({
          mode: 'staged',
          expectedIndexContent: WORKTREE,
          expectedHeadContent: INDEX
        })
      })
    )
    expect(index.getValue()).toContain('Y')
  })
})
