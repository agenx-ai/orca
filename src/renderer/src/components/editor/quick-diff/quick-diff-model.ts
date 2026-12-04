import type { editor } from 'monaco-editor'
import { monaco } from '@/lib/editor/monaco/monaco-setup'
import { sameQuickDiffChanges, type QuickDiffChange } from './quick-diff-changes'
import { computeQuickDiffChanges } from './quick-diff-worker-diff'

/** Typing recomputes at most this often; VS Code's quick diff delayer waits as long. */
const RECOMPUTE_DELAY_MS = 200

export type QuickDiffModelChange = { listChanged: boolean; baselineChanged: boolean }

/** The baseline and the one set of hunks marks, peek and revert all read. */
export type QuickDiffModel = {
  /** The index text the buffer is compared against; the peek's diff editor shows it. */
  baseline: editor.ITextModel
  /** Exact raw baseline text (with original BOM/EOLs), or null when there is no quick diff. */
  baselineText: () => string | null
  changes: () => readonly QuickDiffChange[]
  /** Null: no quick diff for this file. */
  setBaseline: (text: string | null) => void
  /** After an edit; throttled. */
  schedule: () => void
  /** Runs any owed recompute; true when the hunks match the current buffer and baseline. */
  flush: () => Promise<boolean>
  dispose: () => void
}

export function createQuickDiffModel(
  ed: editor.IStandaloneCodeEditor,
  onDidChange: (change: QuickDiffModelChange) => void
): QuickDiffModel {
  const baseline = monaco.editor.createModel('', ed.getModel()?.getLanguageId())
  let baselineText: string | null = null
  let hasBaseline = false
  let baselineVersion = 0
  let baselineChangeOwed = false
  let changes: QuickDiffChange[] = []
  let computedFor: { versionId: number; baselineVersion: number } | null = null
  let timer: ReturnType<typeof setTimeout> | null = null
  let running: Promise<void> | null = null
  let rerun = false
  let disposed = false

  const isCurrent = (): boolean => {
    const model = ed.getModel()
    return (
      !hasBaseline ||
      (!!model &&
        computedFor?.versionId === model.getVersionId() &&
        computedFor.baselineVersion === baselineVersion)
    )
  }

  const apply = (next: QuickDiffChange[], versionId: number | null): void => {
    const listChanged = !sameQuickDiffChanges(changes, next)
    const baselineChanged = baselineChangeOwed
    baselineChangeOwed = false
    changes = next
    computedFor = versionId === null ? null : { versionId, baselineVersion }
    if (listChanged || baselineChanged) {
      onDidChange({ listChanged, baselineChanged })
    }
  }

  const computeOnce = async (): Promise<void> => {
    const model = ed.getModel()
    if (!model || !hasBaseline) {
      apply([], null)
      return
    }
    const versionId = model.getVersionId()
    const version = baselineVersion
    const next = await computeQuickDiffChanges(baseline, model)
    // A diff that gave up keeps the last hunks and marks instead of clearing them.
    if (disposed || !next || version !== baselineVersion || model !== ed.getModel()) {
      return
    }
    apply(next, versionId)
  }

  const compute = (): Promise<void> => {
    if (timer !== null) {
      clearTimeout(timer)
      timer = null
    }
    if (running) {
      rerun = true
      return running
    }
    const run = async (): Promise<void> => {
      try {
        do {
          rerun = false
          await computeOnce()
        } while (rerun && !disposed)
      } finally {
        running = null
      }
    }
    running = run()
    return running
  }

  return {
    baseline,
    baselineText: () => baselineText,
    changes: () => changes,
    setBaseline: (text) => {
      if (text === baselineText) {
        return
      }
      baselineText = text
      hasBaseline = text !== null
      baseline.setValue(text ?? '')
      baselineVersion++
      baselineChangeOwed = true
      void compute()
    },
    schedule: () => {
      if (hasBaseline && timer === null) {
        timer = setTimeout(() => void compute(), RECOMPUTE_DELAY_MS)
      }
    },
    flush: async () => {
      if (timer !== null || running || !isCurrent()) {
        await compute()
      }
      return !disposed && timer === null && !running && isCurrent()
    },
    dispose: () => {
      disposed = true
      if (timer !== null) {
        clearTimeout(timer)
      }
      baseline.dispose()
    }
  }
}
