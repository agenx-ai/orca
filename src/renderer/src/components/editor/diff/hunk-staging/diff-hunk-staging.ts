import type { editor, IDisposable } from 'monaco-editor'
import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import type { GitIndexBaselineExpectation } from './git-index-content-write'
import { guardDiffEditorRevert } from './diff-editor-revert-guard'
import {
  resolveHunkIndexWrite,
  revertSelectedRanges,
  stageSelectedRanges,
  unstageSelectedRanges,
  withModelBom
} from './selected-ranges-content'
import { registerHunkStageGutter } from './diff-hunk-gutter-menu'
import {
  hasByteOrderMark,
  withByteOrderMarkOf,
  withoutByteOrderMark
} from '../../../../../../shared/text/byte-order-mark'

/** Writes the path's index entry; resolves true once it landed. */
export type HunkIndexWriter = {
  (
    relativePath: string,
    content: string,
    operation: 'stage' | 'unstage',
    options?: { unstagePath?: boolean; baseline?: GitIndexBaselineExpectation }
  ): Promise<boolean>
  /** Whether a write of the path's index entry is in flight, from this or any other view. */
  writing: (relativePath: string) => boolean
  /** Verifies the index still matches `baseline` before reverting working-tree text from it. */
  verifyBaseline?: (relativePath: string, baseline: GitIndexBaselineExpectation) => Promise<boolean>
}

export type DiffHunkBaselineSnapshot = {
  indexContent?: string
  headContent?: string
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
  /** Staged rename's HEAD path, so baseline verification reads the same HEAD side. */
  oldPath?: string
  /** Proven HEAD absence on a staged diff: unstaging down to empty removes the index entry. */
  originalMissing?: boolean
  /** Exact raw texts loaded for this diff, preserving mixed EOLs until an optimistic write updates the model. */
  readBaseline?: () => DiffHunkBaselineSnapshot
  save: () => void
}

function resolveModelBaselineText(
  model: Pick<editor.ITextModel, 'getValue' | 'getValueLength' | 'getEOL'>,
  rawText: string | undefined
): string {
  const modelText = withModelBom(model, model.getValue())
  if (rawText === undefined) {
    return modelText
  }
  const eol = model.getEOL()
  const normalized = rawText.replace(/\r\n|\r|\n/g, eol)
  // The diff viewer strips the BOM from its modified model, so that model cannot report it.
  return normalized === modelText || withoutByteOrderMark(normalized) === modelText
    ? rawText
    : modelText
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
  let reverting = false
  let indexEntryCreated = false
  const staleDiff = (): void => {
    diffCurrent = false
  }
  const tracking = [
    diffEditor.getOriginalEditor().onDidChangeModelContent(staleDiff),
    modifiedEditor.onDidChangeModelContent(staleDiff),
    diffEditor.onDidChangeModel(() => {
      indexEntryCreated = false
      staleDiff()
    }),
    diffEditor.onDidUpdateDiff(() => {
      diffCurrent = true
    })
  ]
  const ready = (): boolean => diffCurrent && !reverting && !staging.write.writing(relativePath)

  const buildBaseline = (
    model: NonNullable<ReturnType<editor.IStandaloneDiffEditor['getModel']>>,
    requireRevertable = false
  ): GitIndexBaselineExpectation => {
    const raw = staging.readBaseline?.()
    if (mode === 'unstaged') {
      return {
        mode: 'unstaged',
        expectedIndexContent: resolveModelBaselineText(model.original, raw?.indexContent),
        expectedOriginalMissing: Boolean(staging.originalMissing) && !indexEntryCreated,
        ...(requireRevertable ? { requireRevertable: true } : {})
      }
    }
    return {
      mode: 'staged',
      expectedIndexContent: resolveModelBaselineText(model.modified, raw?.indexContent),
      expectedHeadContent: resolveModelBaselineText(model.original, raw?.headContent),
      expectedOriginalMissing: Boolean(staging.originalMissing),
      ...(staging.oldPath ? { oldPath: staging.oldPath } : {})
    }
  }

  const write = async (text: string): Promise<void> => {
    const model = diffEditor.getModel()
    const indexSide = mode === 'unstaged' ? model?.original : model?.modified
    if (!model || !indexSide || !ready()) {
      return
    }
    const baseline = buildBaseline(model)
    const { content: written, unstagePath } = resolveHunkIndexWrite({
      mode,
      text,
      original: model.original,
      indexSide,
      isRename: staging.isRename,
      originalMissing: staging.originalMissing
    })
    const content = hasByteOrderMark(written)
      ? written
      : withByteOrderMarkOf(baseline.expectedIndexContent, written)
    if (
      !(await staging.write(relativePath, content, mode === 'unstaged' ? 'stage' : 'unstage', {
        ...(unstagePath ? { unstagePath: true } : {}),
        baseline
      }))
    ) {
      return
    }
    if (mode === 'unstaged') {
      indexEntryCreated = true
    }
    // Show the new entry at once, before the reload the index change asks for.
    if (!indexSide.isDisposed() && diffEditor.getModel() === model) {
      indexSide.setValue(content)
    }
  }

  const revert = async (
    model: NonNullable<ReturnType<editor.IStandaloneDiffEditor['getModel']>>,
    selections: NonNullable<ReturnType<editor.ICodeEditor['getSelections']>>,
    content: string
  ): Promise<void> => {
    const expectedModifiedVersion = model.modified.getVersionId()
    const expectedOriginalVersion = model.original.getVersionId()
    const verify = staging.write.verifyBaseline
    if (verify) {
      reverting = true
      try {
        if (!(await verify(relativePath, buildBaseline(model, true)))) {
          return
        }
      } finally {
        reverting = false
      }
      if (
        !diffCurrent ||
        diffEditor.getModel() !== model ||
        model.modified.isDisposed() ||
        model.original.isDisposed() ||
        model.modified.getVersionId() !== expectedModifiedVersion ||
        model.original.getVersionId() !== expectedOriginalVersion
      ) {
        return
      }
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
    void revert(model, selections, content)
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

  const builtInRevertGuard =
    mode === 'unstaged' && staging.canRevert && staging.write.verifyBaseline
      ? [
          guardDiffEditorRevert(diffEditor, async () => {
            const model = diffEditor.getModel()
            const verify = staging.write.verifyBaseline
            if (!model || !verify || !ready()) {
              return false
            }
            reverting = true
            try {
              return await verify(relativePath, buildBaseline(model, true))
            } finally {
              reverting = false
            }
          })
        ]
      : []

  const disposables: IDisposable[] =
    mode === 'unstaged'
      ? [
          ...builtInRevertGuard,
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
