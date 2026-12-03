import type { editor, IDisposable } from 'monaco-editor'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import {
  resolveHunkIndexWrite,
  revertSelectedRanges,
  stageSelectedRanges,
  unstageSelectedRanges
} from './selected-ranges-content'
import { registerHunkStageGutter } from './diff-hunk-gutter-menu'

/** Writes the path's index entry; resolves true once it landed. */
export type HunkIndexWriter = {
  (
    relativePath: string,
    content: string,
    operation: 'stage' | 'unstage',
    options?: { unstagePath?: boolean }
  ): Promise<boolean>
  /** Whether a write of the path's index entry is in flight, from this or any other view. */
  writing: (relativePath: string) => boolean
}

export type DiffHunkStaging = {
  /** `unstaged`: index ↔ working tree. `staged`: HEAD ↔ index. */
  mode: 'unstaged' | 'staged'
  relativePath: string
  write: HunkIndexWriter
  /** Revert edits the working side, so it needs that side writable. */
  canRevert: boolean
  /** Staged rename: unstaging down to empty keeps the renamed index entry rather than resetting it. */
  isRename?: boolean
  /** Proven HEAD absence on a staged diff: unstaging down to empty removes the index entry. */
  originalMissing?: boolean
  save: () => void
}

/**
 * VS Code's partial staging in a diff editor: Stage in the hunk toolbar of an unstaged diff, and
 * Stage / Revert Selected Ranges (unstaged) or Unstage Selected Ranges (staged) in its context menu.
 */
export function installDiffHunkStaging(
  diffEditor: editor.IStandaloneDiffEditor,
  staging: DiffHunkStaging
): IDisposable {
  const { mode, relativePath } = staging
  const modifiedEditor = diffEditor.getModifiedEditor()
  // A write in flight, or an edit the diff has not caught up with, would act on an old snapshot.
  let diffCurrent = true
  const staleDiff = (): void => {
    diffCurrent = false
  }
  const tracking = [
    diffEditor.getOriginalEditor().onDidChangeModelContent(staleDiff),
    modifiedEditor.onDidChangeModelContent(staleDiff),
    diffEditor.onDidChangeModel(staleDiff),
    diffEditor.onDidUpdateDiff(() => {
      diffCurrent = true
    })
  ]
  const ready = (): boolean => diffCurrent && !staging.write.writing(relativePath)

  const write = async (text: string): Promise<void> => {
    const model = diffEditor.getModel()
    const indexSide = mode === 'unstaged' ? model?.original : model?.modified
    if (!model || !indexSide || !ready()) {
      return
    }
    const { content, unstagePath } = resolveHunkIndexWrite({
      mode,
      text,
      original: model.original,
      indexSide,
      isRename: staging.isRename,
      originalMissing: staging.originalMissing
    })
    if (
      !(await staging.write(
        relativePath,
        content,
        mode === 'unstaged' ? 'stage' : 'unstage',
        unstagePath ? { unstagePath: true } : undefined
      ))
    ) {
      return
    }
    // Show the new entry at once, before the reload the index change asks for.
    if (!indexSide.isDisposed() && diffEditor.getModel() === model) {
      indexSide.setValue(content)
    }
  }

  const run = (kind: 'stage' | 'unstage' | 'revert'): void => {
    const model = diffEditor.getModel()
    const changes = diffEditor.getLineChanges()
    const selections = modifiedEditor.getSelections()
    if (!model || !changes || !selections || !ready()) {
      return
    }
    const original = model.original.getValue()
    const modified = model.modified.getValue()
    const content =
      kind === 'unstage'
        ? unstageSelectedRanges({ head: original, index: modified, changes, selections })
        : (kind === 'stage' ? stageSelectedRanges : revertSelectedRanges)({
            index: original,
            worktree: modified,
            changes,
            selections
          })
    if (content === null) {
      toast.info(
        translate(
          'editor.hunkStaging.noChangesSelected',
          'The selection range does not contain any changes.'
        )
      )
      return
    }
    if (kind !== 'revert') {
      void write(content)
      return
    }
    // VS Code's revertSelectedRanges: rewrite the buffer, keep the selections, and save.
    modifiedEditor.pushUndoStop()
    modifiedEditor.executeEdits('orca.diff.revertSelectedRanges', [
      { range: model.modified.getFullModelRange(), text: content }
    ])
    modifiedEditor.pushUndoStop()
    modifiedEditor.setSelections(selections)
    staging.save()
  }

  const action = (
    id: string,
    label: string,
    order: number,
    kind: 'stage' | 'unstage' | 'revert'
  ): IDisposable =>
    modifiedEditor.addAction({
      id,
      label,
      contextMenuGroupId: '2_git',
      contextMenuOrder: order,
      run: () => run(kind)
    })

  const disposables: IDisposable[] =
    mode === 'unstaged'
      ? [
          registerHunkStageGutter(diffEditor, (content) => void write(content)),
          action(
            'orca.diff.stageSelectedRanges',
            translate('editor.hunkStaging.stageSelectedRanges', 'Stage Selected Ranges'),
            1,
            'stage'
          ),
          ...(staging.canRevert
            ? [
                action(
                  'orca.diff.revertSelectedRanges',
                  translate('editor.hunkStaging.revertSelectedRanges', 'Revert Selected Ranges'),
                  3,
                  'revert'
                )
              ]
            : [])
        ]
      : [
          action(
            'orca.diff.unstageSelectedRanges',
            translate('editor.hunkStaging.unstageSelectedRanges', 'Unstage Selected Ranges'),
            2,
            'unstage'
          )
        ]
  return {
    dispose: () => {
      for (const disposable of [...tracking, ...disposables]) {
        disposable.dispose()
      }
    }
  }
}
