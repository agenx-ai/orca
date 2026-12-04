import { useEffect, useRef } from 'react'
import type { editor } from 'monaco-editor'
import { subscribeTranslationScope } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { getRuntimeGitBlame } from '@/runtime/source-control/git/runtime-git-blame-client'
import type {
  GitBlameResult,
  GitBlameWorkingTree
} from '../../../../../shared/git/blame/git-blame-types'
import type { GitUserIdentity } from '../../../../../shared/git/git-user-identity'
import { canUseChangesModeForFile } from '../view-mode/editor-panel-file-mode'
import { blameForMappedHeadLine, splitBlameLines } from './blame-line-mapping'
import { publishEditorLineBlame, type LineBlame } from './git-blame-line-store'
import { createBlameLineTracker } from './blame-line-edits'
import { attachActiveBlamePane, isActiveBlamePane, isBlameFrontFile } from './git-blame-active-pane'
import {
  attachFileBlameLoader,
  fileBlameDrawer,
  useFileBlameDecorations
} from './git-file-blame-channel'
import { isFileBlameAnnotated } from './git-file-blame-toggle'
import {
  editedCursorLines,
  getCursorLines,
  createInlineBlameDecorations
} from './git-inline-blame-decorations'
import {
  openFileById,
  loadUnpublishedFolderBlameTarget,
  resolveGitBlameTarget,
  sameBlameTarget,
  type GitBlameTarget
} from './git-blame-target'
import { subscribeGitBlameIndexRereads } from './git-blame-index-rereads'
import { subscribeGitBlameReloads } from './git-blame-reloads'

type ReadyBlame = Extract<GitBlameResult, { kind: 'ready' }>
type LoadedBlame = { blame: ReadyBlame; headLines: string[]; target: GitBlameTarget }

// monaco.editor.CursorChangeReason.Explicit: arrow keys, clicks, go-to; typing is NotSet.
const CURSOR_CHANGE_EXPLICIT = 3

/**
 * Blame for the cursor line: an inline annotation when enabled, and the focused-line store the
 * status bar reads. Git runs once per HEAD; edits remap the buffer onto the HEAD text instead.
 */
export function useMonacoGitBlame(params: {
  mountedEditor: editor.IStandaloneCodeEditor | null
  fileId: string
  /** The tab view the editor sits in, so a hover action can target its pane. */
  viewStateId?: string
  passiveMirror: boolean | undefined
  inlineEnabled: boolean
  /** Whole-file blame (GitLens toggleFileBlame), kept while editing; toggling it doesn't reload. */
  fileBlame: boolean
}): void {
  const { mountedEditor, fileId, viewStateId, passiveMirror, inlineEnabled, fileBlame } = params
  const eligible = useAppStore((state) => {
    const file = openFileById(state.openFiles, fileId)
    return !!file && canUseChangesModeForFile(file)
  })
  const statusBarEnabled = useAppStore(
    (state) => state.statusBarVisible && state.statusBarItems.includes('git-blame')
  )
  const enabled = eligible && !passiveMirror && (inlineEnabled || statusBarEnabled || fileBlame)

  // Survives inline-toggle reruns; a different file or HEAD replaces it on the next load.
  const loadedRef = useRef<LoadedBlame | null>(null)

  useEffect(() => {
    const ed = mountedEditor
    if (!ed || !enabled) {
      loadedRef.current = null
      return
    }
    const ownerId = ed.getId()
    const decorations = createInlineBlameDecorations(ed)
    let target = loadedRef.current?.target ?? null
    let worktree: GitBlameWorkingTree = {}
    let indexLines: string[] | undefined
    const lines = createBlameLineTracker(() => ({
      headLines: loadedRef.current?.headLines,
      indexLines
    }))
    let stagedAddition = false
    // The repository's user from the last reply, for a staged new file that has no blame.
    let currentUser: GitUserIdentity | null | undefined
    // Whether the last load asked for the working tree, which file blame needs.
    let workingTreeRequested = false
    let metadataRefreshAttempted = false
    let cursorLines = new Set<number>()
    const hiddenInlineLines = new Set<number>()
    let typing = false
    let loading = true
    let disposed = false
    // Blame owed while inactive; the pane loads it once it becomes active.
    let loadOwed = false

    const lineBlameAt = (lineNumber: number): LineBlame | null =>
      blameForMappedHeadLine(loadedRef.current?.blame, lines.headLineAt(lineNumber))
    // A new file staged in the index is all `Not Committed Yet` in git blame.
    const workingLineBlameAt = (line: number): LineBlame | null =>
      lineBlameAt(line) ?? (stagedAddition ? { kind: 'uncommitted' } : null)

    const isFrontFile = (state: Parameters<typeof isBlameFrontFile>[0]): boolean =>
      isBlameFrontFile(state, fileId)
    const isActivePane = (): boolean => isActiveBlamePane(ed, fileId)
    // An annotated pane draws every line, so it loads and maps like the active one.
    const annotated = (): boolean => fileBlameDrawer(ed) !== null || isFileBlameAnnotated(fileId)
    // Inline and file blame read the index side, so index changes reload them.
    const indexTracked = (): boolean => inlineEnabled || isFileBlameAnnotated(fileId)
    // Only the focused or front editor runs git, and annotated panes: hidden worktrees and other
    // splits stay mounted.
    const runsGit = (): boolean =>
      ed.hasTextFocus() || (isFrontFile(useAppStore.getState()) && isActivePane()) || annotated()

    const publish = (line: LineBlame | null): void =>
      publishEditorLineBlame(
        ownerId,
        fileId,
        line,
        loadedRef.current?.target.git ?? null,
        typing || loading,
        loadedRef.current?.blame.currentUser ?? currentUser
      )

    const update = (): void => {
      const model = ed.getModel()
      const active = isActivePane()
      const draw = fileBlameDrawer(ed)
      // Inactive panes do no work, unless annotated: a split of one file would remap per keystroke.
      if (model && (active || draw) && (loadedRef.current || indexLines)) {
        lines.map(model)
      }
      const blame = loadedRef.current?.blame ?? null
      const hover = target && { fileId, viewStateId, target }
      const indexLineAt = (line: number) => (model ? lines.indexLineAt(model, line) : undefined)
      draw?.(
        model && (blame || stagedAddition)
          ? {
              model,
              blame,
              currentUser: blame?.currentUser ?? currentUser,
              worktree,
              hover,
              lineBlameAt: workingLineBlameAt,
              indexLineAt
            }
          : null
      )
      const position = ed.getPosition()
      if (!active || !model || !position) {
        decorations.clear()
        if (active) {
          publish(null)
        }
        return
      }
      if (inlineEnabled) {
        cursorLines = getCursorLines(ed)
        decorations.set({
          model,
          cursorLines,
          hiddenLines: hiddenInlineLines,
          hover,
          currentUser: blame?.currentUser,
          worktreeMtime: worktree.worktreeMtime,
          conflicted: worktree.workingTreeState === 'conflict',
          lineBlameAt: workingLineBlameAt,
          indexLineAt
        })
      }
      publish(typing ? null : lineBlameAt(position.lineNumber))
    }

    // Main answers from its commit-keyed cache unless HEAD moved, so reloading is one rev-parse.
    let loadGeneration = 0
    // `focus`: HEAD probably unchanged (focus return, unchanged status read), so a failed reply
    // keeps blame. `status`: the HEAD entry appeared or vanished, so HEAD may have moved.
    // `headMoved`: it did; hide the old baseline now.
    const load = async (reason: 'focus' | 'status' | 'headMoved'): Promise<void> => {
      // Invalidate any pending reply first, including when no target resolves below.
      const generation = loadGeneration + 1
      loadGeneration = generation
      const state = useAppStore.getState()
      const file = openFileById(state.openFiles, fileId)
      const active = runsGit()
      const scanning = file && active ? loadUnpublishedFolderBlameTarget(state, file) : null
      const nextTarget =
        (scanning && (await scanning)) ?? (file ? resolveGitBlameTarget(state, file) : null)
      if (disposed || generation !== loadGeneration) {
        return
      }
      const targetChanged = !sameBlameTarget(target, nextTarget)
      target = nextTarget
      if (!nextTarget || reason === 'headMoved' || targetChanged) {
        loading = nextTarget !== null
        loadedRef.current = null
        lines.reset('head')
        worktree = {}
        indexLines = undefined
        metadataRefreshAttempted = false
        stagedAddition = false
        hiddenInlineLines.clear()
        update()
      }
      if (!nextTarget) {
        loadOwed = !active
        return
      }
      // `headKey` is set above so a deferred editor still sees HEAD move.
      if (!runsGit()) {
        loadOwed = true
        return
      }
      loadOwed = false
      const known = loadedRef.current
      const sameFile = known !== null && sameBlameTarget(known.target, nextTarget)
      const refreshMetadata =
        !metadataRefreshAttempted &&
        sameFile &&
        (known.blame.currentUser === undefined || known.blame.origins === undefined)
      metadataRefreshAttempted = metadataRefreshAttempted || refreshMetadata
      workingTreeRequested = inlineEnabled || annotated()
      const result = await getRuntimeGitBlame(
        nextTarget.git,
        nextTarget.relativePath,
        sameFile && !refreshMetadata ? known.blame.headOid : undefined,
        workingTreeRequested,
        nextTarget.revision
      )
      if (disposed || generation !== loadGeneration) {
        return
      }
      loading = false
      const previous = loadedRef.current
      const keep =
        sameFile &&
        previous &&
        (result.kind === 'unchanged' || (result.kind === 'unavailable' && reason === 'focus'))
      if (result.kind !== 'unavailable') {
        if (worktree.indexText !== result.indexText) {
          indexLines =
            result.indexText === undefined ? undefined : splitBlameLines(result.indexText)
          lines.reset('index')
          hiddenInlineLines.clear()
        } else if (worktree.workingTreeState !== result.workingTreeState) {
          hiddenInlineLines.clear()
        }
        stagedAddition = result.kind === 'untracked' && result.indexText !== undefined
        worktree = result
        currentUser = result.currentUser ?? currentUser
      }
      if (keep && result.currentUser !== undefined) {
        previous.blame = { ...previous.blame, currentUser: result.currentUser }
      }
      if (!keep) {
        loadedRef.current =
          result.kind === 'ready'
            ? { blame: result, headLines: splitBlameLines(result.headText), target: nextTarget }
            : null
        hiddenInlineLines.clear()
        lines.reset('head')
      }
      update()
    }

    const disposables = [
      ed.onDidChangeModelContent((event) => {
        // Edits move the mapping line by line; only a whole-text replacement diffs again.
        const changed = ed.getModel()
        if (changed) {
          lines.applyChange(event, changed)
        }
        // Only the user's own typing hides blame; agent writes and format-on-save don't. Undo and
        // redo restore known text and move the cursor with no explicit reason, so show it at once.
        typing = !event.isUndoing && !event.isRedoing && (ed.hasTextFocus() || typing)
        if (inlineEnabled) {
          for (const line of editedCursorLines(cursorLines, getCursorLines(ed), event.changes)) {
            const model = ed.getModel()
            if (event.isUndoing && model) {
              lines.map(model)
              if (lineBlameAt(line)?.kind === 'commit') {
                hiddenInlineLines.delete(line)
                continue
              }
            }
            hiddenInlineLines.add(line)
          }
        }
        update()
      }),
      ed.onDidChangeCursorSelection((event) => {
        if (event.reason === CURSOR_CHANGE_EXPLICIT || event.source === 'mouse') {
          typing = false
        }
        update()
      }),
      // Registered first so the focus listener below sees this editor as the active pane.
      attachActiveBlamePane(ed, ownerId, fileId, update),
      // Commits made in a terminal or in a child repo surface when the user returns to the editor.
      ed.onDidFocusEditorText(() => {
        update()
        void load(loadOwed ? 'status' : 'focus')
      }),
      // An outside restage can keep the file's status row; status reads then reread the index.
      { dispose: subscribeGitBlameIndexRereads(indexTracked, () => ({ target, loadOwed }), load) },
      // File blame turned on: load if owed or without the working tree, else draw what is loaded.
      {
        dispose: attachFileBlameLoader(ed, () => {
          if (loadOwed || !workingTreeRequested) {
            void load(loadOwed ? 'status' : 'focus')
            return
          }
          update()
        })
      }
    ]
    const unsubscribeReloads = subscribeGitBlameReloads({
      fileId,
      indexTracked,
      current: () => ({ target, loadOwed }),
      load,
      update
    })
    const unsubscribeLanguage = inlineEnabled ? subscribeTranslationScope(update) : undefined
    update()
    void load('status')
    return () => {
      disposed = true
      for (const disposable of disposables) {
        disposable.dispose()
      }
      unsubscribeReloads()
      unsubscribeLanguage?.()
      decorations.dispose()
    }
  }, [mountedEditor, enabled, fileId, viewStateId, inlineEnabled])
  useFileBlameDecorations(mountedEditor, enabled && fileBlame)
}
