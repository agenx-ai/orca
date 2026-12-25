import type { editor } from 'monaco-editor'
import { monaco } from '@/lib/editor/monaco/monaco-setup'
import { translate } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import type { AppState } from '@/store/types'
import type { KeybindingActionId } from '../../../../../shared/keybindings/types'
import { editorShortcutMatches } from '../commands/editor-shortcuts'
import {
  ORCA_EDITOR_GIT_INDEX_CHANGE_EVENT,
  gitIndexEntry,
  sameGitIndexEntry
} from '../diff/hunk-staging/git-index-change-event'
import {
  openFileById,
  resolveGitBlameTarget,
  sameBlameTarget,
  type GitBlameTarget
} from '../blame/git-blame-target'
import { subscribeGitBlameIndexRereads } from '../blame/git-blame-index-rereads'
import {
  findNextQuickDiffChange,
  findPreviousQuickDiffChange,
  lineIntersectsQuickDiffChange
} from './quick-diff-changes'
import { buildQuickDiffDecorations } from './quick-diff-decorations'
import {
  isQuickDiffSymlink,
  isQuickDiffTargetObserved,
  loadQuickDiffBaseline,
  quickDiffStatusEntries,
  resolveQuickDiffTarget
} from './quick-diff-baseline'
import { quickDiffStatusKey } from './quick-diff-status'
import { createQuickDiffModel } from './quick-diff-model'
import { createQuickDiffPeek, type QuickDiffPeekView } from './quick-diff-peek'
import { QUICK_DIFF_ESCAPE_WHEN } from './quick-diff-peek-widget'
import {
  canStageQuickDiff,
  stageQuickDiffContent,
  verifyQuickDiffRevertBaseline
} from './quick-diff-stage'

export type { QuickDiffPeekView } from './quick-diff-peek'

export type QuickDiffController = {
  /** The pane's real visibility: a split shown beside the focused one counts. */
  setVisible: (visible: boolean) => void
  dispose: () => void
}

/**
 * VS Code's quick diff for a plain editor: gutter and overview ruler marks against the index (or
 * HEAD), Alt+F5 / Alt+F3 navigation, and a peek that shows and reverts one change.
 */
export function installQuickDiff(params: {
  editor: editor.IStandaloneCodeEditor
  fileId: string
  fileName: string
  readOnly: boolean
  visible: boolean
  save: () => void
  onPeekChange: (view: QuickDiffPeekView | null) => void
}): QuickDiffController {
  const { editor: ed, fileId, fileName, readOnly, save, onPeekChange } = params
  let visible = params.visible
  const decorations = ed.createDecorationsCollection()
  const model = createQuickDiffModel(ed, (change) => {
    if (change.listChanged) {
      decorations.set(buildQuickDiffDecorations(model.changes()))
    }
    peek.sync(change)
  })
  let target: GitBlameTarget | null = null
  let stageable = false
  let baselineCanRevert = true
  const peek = createQuickDiffPeek({
    editor: ed,
    model,
    fileName,
    readOnly,
    canRevert: () => !readOnly && baselineCanRevert,
    save,
    stager: () => {
      const current = target
      return stageable && current
        ? (content, expectedIndexContent) =>
            stageQuickDiffContent(current, content, expectedIndexContent)
        : null
    },
    verifyRevertBaseline: () => {
      const current = target
      return current
        ? (expectedIndexContent) => verifyQuickDiffRevertBaseline(current, expectedIndexContent)
        : null
    },
    onPeekChange
  })
  let symlink: Promise<boolean> | null = null
  let generation = 0
  let loadOwed = false
  let disposed = false

  const statusObserved = (): boolean => isQuickDiffTargetObserved(useAppStore.getState(), target)

  // Only shown or focused editors read Git; hidden worktrees load when shown.
  const load = async (): Promise<void> => {
    const current = ++generation
    const state = useAppStore.getState()
    if (!ed.hasTextFocus() && !visible) {
      loadOwed = true
      return
    }
    loadOwed = false
    symlink ??= isQuickDiffSymlink(state, fileId)
    const nextTarget = (await symlink) ? null : await resolveQuickDiffTarget(state, fileId, true)
    if (disposed || current !== generation) {
      return
    }
    if (!sameBlameTarget(target, nextTarget)) {
      stageable = false
    }
    target = nextTarget
    // The host's capability is probed beside the baseline read, so marks don't wait on it.
    const nextStageable = nextTarget ? canStageQuickDiff(nextTarget) : Promise.resolve(false)
    const baseline = nextTarget
      ? await loadQuickDiffBaseline(nextTarget, () => {
          const latest = useAppStore.getState()
          return isQuickDiffTargetObserved(latest, nextTarget)
            ? quickDiffStatusEntries(latest, nextTarget)
            : undefined
        })
      : null
    if (disposed || current !== generation) {
      return
    }
    const nextCanRevert = baseline?.canRevert ?? true
    const revertabilityChanged = nextCanRevert !== baselineCanRevert
    baselineCanRevert = nextCanRevert
    model.setBaseline(baseline?.text ?? null)
    if (revertabilityChanged) {
      peek.sync({ listChanged: false, baselineChanged: true })
    }
    const canStage = await nextStageable
    if (!disposed && current === generation) {
      stageable = canStage
    }
  }

  // Alt+F5: move the cursor to the next change start without opening the peek.
  const goTo = (step: 1 | -1): boolean => {
    const changes = model.changes()
    if (changes.length === 0) {
      return false
    }
    const line = ed.getPosition()?.lineNumber ?? 1
    const index =
      step === 1
        ? findNextQuickDiffChange(changes, line, false)
        : findPreviousQuickDiffChange(changes, line, false)
    const position = { lineNumber: Math.max(1, changes[index].modifiedStartLineNumber), column: 1 }
    ed.setPosition(position)
    ed.revealPositionInCenter(position)
    return true
  }

  const keyActions: [KeybindingActionId, () => boolean][] = [
    ['editor.quickDiff.goToNextChange', () => goTo(1)],
    ['editor.quickDiff.goToPreviousChange', () => goTo(-1)],
    ['editor.quickDiff.showNextChange', () => peek.showAdjacent(1)],
    ['editor.quickDiff.showPreviousChange', () => peek.showAdjacent(-1)]
  ]
  const onKeyDown = (event: KeyboardEvent): void => {
    const action = keyActions.find(([id]) => editorShortcutMatches(id, event))?.[1]
    if (action?.()) {
      event.preventDefault()
      event.stopPropagation()
    }
  }
  const keyTarget = ed.getContainerDomNode()
  keyTarget.addEventListener('keydown', onKeyDown, true)

  // VS Code's gutter action: a click on a mark toggles the peek for that change.
  let mouseDownLine: number | null = null
  const GUTTER = monaco.editor.MouseTargetType.GUTTER_LINE_DECORATIONS
  const disposables = [
    // Through Monaco's keybindings, so composition, suggestions, parameter hints and rename keep
    // Escape first, as they outrank VS Code's closeQuickDiff.
    ed.addAction({
      id: 'orca.quickDiff.close',
      label: translate('editor.quickDiff.close', 'Close'),
      keybindings: [monaco.KeyCode.Escape, monaco.KeyMod.Shift | monaco.KeyCode.Escape],
      precondition: 'orcaQuickDiffPeekVisible',
      keybindingContext: QUICK_DIFF_ESCAPE_WHEN,
      run: () => peek.close()
    }),
    ed.onMouseDown((e) => {
      mouseDownLine = null
      const { target: mouseTarget } = e
      if (!e.event.leftButton || mouseTarget.type !== GUTTER || !mouseTarget.range) {
        return
      }
      const element = mouseTarget.element
      if (
        !element?.className.includes('orca-quick-diff-glyph') ||
        !(element instanceof HTMLElement)
      ) {
        return
      }
      // The mark is 6px wide on hover; leave the folding control beside it alone.
      const offset = mouseTarget.detail.offsetX - element.offsetLeft
      if (offset >= -3 && offset <= 3) {
        mouseDownLine = mouseTarget.range.startLineNumber
      }
    }),
    ed.onMouseUp((e) => {
      const line = mouseDownLine
      mouseDownLine = null
      if (line === null || e.target.type !== GUTTER || e.target.range?.startLineNumber !== line) {
        return
      }
      const index = model
        .changes()
        .findIndex((change) => lineIntersectsQuickDiffChange(line, change))
      if (index === -1) {
        return
      }
      if (peek.openedIndex() === index) {
        peek.close()
      } else {
        peek.showAt(line)
      }
    }),
    ed.onDidChangeModelContent(() => model.schedule()),
    ed.onDidChangeModel(() => {
      peek.close()
      void load()
    }),
    ed.onDidFocusEditorText(() => {
      if (loadOwed || !statusObserved()) {
        void load()
      }
    }),
    // An outside restage can keep the file's staged row; status reads then reread the index.
    {
      dispose: subscribeGitBlameIndexRereads(
        () => true,
        () => ({ target, loadOwed }),
        load
      )
    }
  ]

  const unsubscribeApp = useAppStore.subscribe((state: AppState, previous: AppState) => {
    const id = target?.git.worktreeId
    const relativePath = target?.relativePath
    if (
      id &&
      relativePath !== undefined &&
      (state.gitStatusHeadByWorktree[id] !== previous.gitStatusHeadByWorktree[id] ||
        (state.gitStatusByWorktree[id] !== previous.gitStatusByWorktree[id] &&
          quickDiffStatusKey(state.gitStatusByWorktree[id], relativePath) !==
            quickDiffStatusKey(previous.gitStatusByWorktree[id], relativePath)))
    ) {
      void load()
    }
  })
  const unsubscribeRepos = useScmViewStore.subscribe((state, previous) => {
    if (state.scopeKey === previous.scopeKey && state.repos === previous.repos) {
      return
    }
    const app = useAppStore.getState()
    const file = openFileById(app.openFiles, fileId)
    if (file && !sameBlameTarget(target, resolveGitBlameTarget(app, file))) {
      void load()
    }
  })
  const onGitIndexChange = (
    event: WindowEventMap[typeof ORCA_EDITOR_GIT_INDEX_CHANGE_EVENT]
  ): void => {
    if (target && sameGitIndexEntry(gitIndexEntry(target.git, target.relativePath), event.detail)) {
      void load()
    }
  }
  window.addEventListener(ORCA_EDITOR_GIT_INDEX_CHANGE_EVENT, onGitIndexChange)
  void load()

  return {
    setVisible: (next) => {
      const shown = next && !visible
      visible = next
      if (shown && (loadOwed || !statusObserved())) {
        void load()
      }
    },
    dispose: () => {
      disposed = true
      window.removeEventListener(ORCA_EDITOR_GIT_INDEX_CHANGE_EVENT, onGitIndexChange)
      keyTarget.removeEventListener('keydown', onKeyDown, true)
      for (const disposable of disposables) {
        disposable.dispose()
      }
      unsubscribeApp()
      unsubscribeRepos()
      peek.dispose()
      model.dispose()
      decorations.clear()
    }
  }
}
