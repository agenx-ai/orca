import type { editor } from 'monaco-editor'
import { monaco } from '@/lib/editor/monaco/monaco-setup'
import {
  findNextQuickDiffChange,
  findPreviousQuickDiffChange,
  locateQuickDiffChange,
  quickDiffModifiedEndLine,
  quickDiffModifiedLines,
  quickDiffRevertEdit,
  sameQuickDiffChange,
  type QuickDiffChange
} from './quick-diff-changes'
import type { QuickDiffModel, QuickDiffModelChange } from './quick-diff-model'
import { createQuickDiffPeekWidget, type QuickDiffPeekWidget } from './quick-diff-peek-widget'
import { applyLineChanges, withModelBom } from '../diff/hunk-staging/selected-ranges-content'

export type QuickDiffPeekView = {
  headerNode: HTMLElement
  fileName: string
  index: number
  count: number
  readOnly: boolean
  /** Absent while the file's host can't stage part of a file. */
  stage?: () => void
  /** Absent when read-only or when checkout filter conversion failed on the baseline. */
  revert?: () => void
  previous: () => void
  next: () => void
  close: () => void
}

type PeekSession = {
  widget: QuickDiffPeekWidget
  index: number
  change: QuickDiffChange
  /** Follows the shown hunk's lines through edits, so a recompute finds the same hunk again. */
  anchor: editor.IEditorDecorationsCollection
  reverting: boolean
  staging: boolean
}

export type QuickDiffPeek = {
  openedIndex: () => number | null
  /** Alt+F3 / Alt+Shift+F3; false when there was nothing to show. */
  showAdjacent: (step: 1 | -1) => boolean
  showAt: (lineNumber: number) => void
  sync: (change: QuickDiffModelChange) => void
  close: () => void
  dispose: () => void
}

const ANCHOR_OPTIONS: editor.IModelDecorationOptions = {
  isWholeLine: true,
  stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges
}

const rotate = (index: number, length: number): number => (index + length) % length

export function createQuickDiffPeek(params: {
  editor: editor.IStandaloneCodeEditor
  model: QuickDiffModel
  fileName: string
  readOnly: boolean
  /** Whether reverting from the baseline is permitted (false when read-only or filter conversion failed). */
  canRevert: () => boolean
  save: () => void
  /** Writes the new index text after verifying the baseline; null while staging is unavailable. */
  stager: () => ((content: string, expectedIndexContent: string) => Promise<boolean>) | null
  /** Verifies the index still matches the baseline before reverting from it. */
  verifyRevertBaseline?: () => ((expectedIndexContent: string) => Promise<boolean>) | null
  onPeekChange: (view: QuickDiffPeekView | null) => void
}): QuickDiffPeek {
  const {
    editor: ed,
    model,
    fileName,
    readOnly,
    canRevert,
    save,
    stager,
    verifyRevertBaseline,
    onPeekChange
  } = params
  const visibleKey = ed.createContextKey<boolean>('orcaQuickDiffPeekVisible', false)
  let peek: PeekSession | null = null

  const close = (focus = true): void => {
    if (!peek) {
      return
    }
    peek.widget.dispose()
    peek.anchor.clear()
    peek = null
    visibleKey.set(false)
    onPeekChange(null)
    if (focus) {
      ed.focus()
    }
  }

  const publish = (session: PeekSession): void =>
    onPeekChange({
      headerNode: session.widget.headerNode,
      fileName,
      index: session.index,
      count: model.changes().length,
      readOnly,
      ...(stager() ? { stage: () => void stage() } : {}),
      ...(canRevert() ? { revert: () => void revert() } : {}),
      previous: () => showAdjacent(-1),
      next: () => showAdjacent(1),
      close: () => close()
    })

  /**
   * `cursor`: VS Code's navigation, which moves the cursor under the change and focuses the editor.
   * `reveal`: re-anchor the zone at the change and scroll to it. Otherwise only the binding, the
   * header and, for a different hunk, the inline diff follow.
   */
  const show = (index: number, mode: { cursor: boolean; reveal: boolean }): void => {
    const change = model.changes()[index]
    if (!change) {
      return
    }
    const previous = peek
    const zoneLine = previous?.anchor.getRange(0)?.endLineNumber
    const peekReadOnly = readOnly || !canRevert()
    const session: PeekSession = previous ?? {
      widget: createQuickDiffPeekWidget(ed, model.baseline, peekReadOnly, () => close(), {
        verifyRevert: () => withVerifiedRevert(),
        onAfterRevert: save
      }),
      index,
      change,
      anchor: ed.createDecorationsCollection(),
      reverting: false,
      staging: false
    }
    if (previous) {
      session.widget.setReadOnly(peekReadOnly)
    }
    peek = session
    visibleKey.set(true)
    const sameHunk = !!previous && sameQuickDiffChange(previous.change, change)
    session.index = index
    session.change = change
    const [start, end] = quickDiffModifiedLines(change)
    session.anchor.set([{ range: new monaco.Range(start, 1, end, 1), options: ANCHOR_OPTIONS }])
    if (mode.reveal || !previous || zoneLine !== quickDiffModifiedEndLine(change)) {
      session.widget.place(change, mode.reveal || !previous)
    }
    if (!sameHunk || mode.reveal) {
      session.widget.revealChange(change)
    }
    if (mode.cursor) {
      ed.setPosition({ lineNumber: quickDiffModifiedEndLine(change), column: 1 })
      ed.focus()
    }
    publish(session)
  }

  /** The changes index of the hunk the peek shows, found again after edits; -1 once it's gone. */
  const locate = (session: PeekSession): number => {
    const range = session.anchor.getRange(0)
    return range
      ? locateQuickDiffChange(model.changes(), range.startLineNumber, range.endLineNumber)
      : -1
  }

  const navigate = { cursor: true, reveal: true }

  const showAdjacent = (step: 1 | -1): boolean => {
    const changes = model.changes()
    if (changes.length === 0) {
      return false
    }
    if (!peek) {
      const line = ed.getPosition()?.lineNumber ?? 1
      show(
        step === 1
          ? findNextQuickDiffChange(changes, line, true)
          : findPreviousQuickDiffChange(changes, line, true),
        navigate
      )
    } else if (changes.length > 1) {
      show(rotate(peek.index + step, changes.length), navigate)
    }
    return true
  }

  // After a recompute the peek follows its hunk to its new index; once the hunk is gone it moves on
  // to the next change, as VS Code does. Typing in the peek rebinds it without moving the zone.
  const sync = ({ listChanged, baselineChanged }: QuickDiffModelChange): void => {
    const session = peek
    if (!session || session.reverting || (!listChanged && !baselineChanged)) {
      return
    }
    const changes = model.changes()
    if (changes.length === 0) {
      close()
      return
    }
    const index = locate(session)
    if (index !== -1) {
      show(index, { cursor: false, reveal: false })
      if (baselineChanged) {
        session.widget.revealChange(changes[index])
      }
      return
    }
    const line =
      session.anchor.getRange(0)?.startLineNumber ?? session.change.modifiedStartLineNumber
    show(findNextQuickDiffChange(changes, line, true), {
      cursor: false,
      reveal: !session.widget.hasFocus()
    })
  }

  // Shared live-baseline gate for both the peek header Revert button and Monaco's inline revert menu.
  async function withVerifiedRevert(
    onVerified?: (change: QuickDiffChange, outerModel: editor.ITextModel) => void
  ): Promise<boolean> {
    const session = peek
    const outerModel = ed.getModel()
    const verify = verifyRevertBaseline ? verifyRevertBaseline() : null
    if (
      !canRevert() ||
      !session ||
      session.reverting ||
      session.staging ||
      !outerModel ||
      (verifyRevertBaseline && !verify)
    ) {
      return false
    }
    session.reverting = true
    let expectedBaseline: string | null = null
    let verified = false
    try {
      const current = await model.flush()
      const index = current && peek === session ? locate(session) : -1
      const change = index === -1 ? null : model.changes()[index]
      expectedBaseline = model.baselineText()
      if (
        !current ||
        expectedBaseline === null ||
        peek !== session ||
        ed.getModel() !== outerModel ||
        (onVerified && !change)
      ) {
        return false
      }
      const expectedVersionId = outerModel.getVersionId()
      if (verify && !(await verify(expectedBaseline))) {
        return false
      }
      if (
        !canRevert() ||
        peek !== session ||
        ed.getModel() !== outerModel ||
        outerModel.getVersionId() !== expectedVersionId ||
        model.baselineText() !== expectedBaseline
      ) {
        return false
      }
      verified = true
      if (onVerified && change) {
        onVerified(change, outerModel)
      }
      return true
    } finally {
      session.reverting = false
      // A stale or vanished hunk is never reverted; the peek refreshes or closes instead.
      if ((!verified || onVerified) && peek === session) {
        sync({ listChanged: true, baselineChanged: model.baselineText() !== expectedBaseline })
      }
    }
  }

  // VS Code's git.revertChange: verify baseline, restore the hunk, put the cursor there, save and close.
  const revert = (): Promise<boolean> =>
    withVerifiedRevert((change, outerModel) => {
      ed.pushUndoStop()
      ed.executeEdits('orca.quickDiff.revert', [
        quickDiffRevertEdit(change, model.baseline.getLinesContent(), outerModel)
      ])
      ed.pushUndoStop()
      ed.setPosition({ lineNumber: Math.max(1, change.modifiedStartLineNumber), column: 1 })
      save()
      // VS Code's peek closes once a change action succeeds.
      close()
    })

  // VS Code's git.stageChange: the index takes this hunk of the buffer, then the peek closes.
  async function stage(): Promise<void> {
    const session = peek
    const outerModel = ed.getModel()
    const write = stager()
    if (!write || !session || session.staging || session.reverting || !outerModel) {
      return
    }
    session.staging = true
    try {
      const current = await model.flush()
      const index = current && peek === session ? locate(session) : -1
      const change = index === -1 ? null : model.changes()[index]
      const expectedBaseline = model.baselineText()
      if (!change || expectedBaseline === null || ed.getModel() !== outerModel) {
        return
      }
      const content = withModelBom(
        model.baseline,
        applyLineChanges(model.baseline.getValue(), outerModel.getValue(), [change])
      )
      if ((await write(content, expectedBaseline)) && peek === session) {
        model.setBaseline(content)
        close()
      }
    } finally {
      session.staging = false
    }
  }

  return {
    openedIndex: () => peek?.index ?? null,
    showAdjacent,
    showAt: (lineNumber) =>
      show(findNextQuickDiffChange(model.changes(), lineNumber, true), navigate),
    sync,
    close,
    dispose: () => close(false)
  }
}
