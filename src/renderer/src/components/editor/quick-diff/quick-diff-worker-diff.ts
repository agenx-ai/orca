import type { editor, Uri } from 'monaco-editor'
import { StandaloneServices } from 'monaco-editor/esm/vs/editor/standalone/browser/standaloneServices.js'
import { IEditorWorkerService } from 'monaco-editor/esm/vs/editor/common/services/editorWorker.js'
import { toQuickDiffChanges, type QuickDiffChange } from './quick-diff-changes'

type LineRange = { startLineNumber: number; endLineNumberExclusive: number }

type EditorWorkerDiffService = {
  computeDiff: (
    original: Uri,
    modified: Uri,
    options: { ignoreTrimWhitespace: boolean; maxComputationTimeMs: number; computeMoves: boolean },
    algorithm: 'legacy' | 'advanced'
  ) => Promise<{
    quitEarly: boolean
    changes: readonly { original: LineRange; modified: LineRange }[]
  } | null>
}

/** VS Code's decorator options for quick diff (quickDiffModel.ts); the peek's diff editor matches them. */
export const QUICK_DIFF_MAX_COMPUTATION_MS = 1000

function isEditorWorkerDiffService(value: unknown): value is EditorWorkerDiffService {
  return (
    typeof value === 'object' &&
    value !== null &&
    'computeDiff' in value &&
    typeof value.computeDiff === 'function'
  )
}

/**
 * Monaco's advanced line diff, run in the editor worker as VS Code's quick diff does. Null when it
 * failed or gave up at the time limit, so callers keep what they last showed.
 */
export async function computeQuickDiffChanges(
  original: editor.ITextModel,
  modified: editor.ITextModel
): Promise<QuickDiffChange[] | null> {
  const service = StandaloneServices.get(IEditorWorkerService)
  if (!isEditorWorkerDiffService(service)) {
    return null
  }
  const result = await service
    .computeDiff(
      original.uri,
      modified.uri,
      {
        computeMoves: false,
        ignoreTrimWhitespace: false,
        maxComputationTimeMs: QUICK_DIFF_MAX_COMPUTATION_MS
      },
      'advanced'
    )
    .catch(() => null)
  return result && !result.quitEarly ? toQuickDiffChanges(result.changes) : null
}
