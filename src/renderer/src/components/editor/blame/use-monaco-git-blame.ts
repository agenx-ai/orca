import { useEffect, useRef } from 'react'
import type { editor } from 'monaco-editor'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import { subscribeTranslationScope } from '@/i18n/i18n'
import { useAppStore } from '@/store/index'
import { getRuntimeGitBlame } from '@/runtime/source-control/git/runtime-git-blame-client'
import type {
  GitBlameResult,
  GitBlameWorkingTree
} from '../../../../../shared/git/blame/git-blame-types'
import { canUseChangesModeForFile } from '../view-mode/editor-panel-file-mode'
import {
  blameForMappedHeadLine,
  updateBlameBufferMapping,
  splitBlameLines,
  type BlameBufferMapping
} from './blame-line-mapping'
import {
  releaseFocusedLineBlame,
  getFocusedLineBlame,
  publishEditorLineBlame,
  type LineBlame
} from './git-blame-line-store'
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
  didGitBlameIndexStatusChange,
  type GitBlameTarget
} from './git-blame-target'
import { subscribeGitBlameIndexRereads } from './git-blame-index-rereads'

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
}): void {
  const { mountedEditor, fileId, viewStateId, passiveMirror, inlineEnabled } = params
  const eligible = useAppStore((state) => {
    const file = openFileById(state.openFiles, fileId)
    return !!file && canUseChangesModeForFile(file)
  })
  const statusBarEnabled = useAppStore(
    (state) => state.statusBarVisible && state.statusBarItems.includes('git-blame')
  )
  const enabled = eligible && !passiveMirror && (inlineEnabled || statusBarEnabled)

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
    let mapping: BlameBufferMapping | null = null
    let target = loadedRef.current?.target ?? null
    let worktree: GitBlameWorkingTree = {}
    let indexLines: string[] | undefined
    let stagedAddition = false
    let metadataRefreshAttempted = false
    let cursorLines = new Set<number>()
    const hiddenInlineLines = new Set<number>()
    let typing = false
    let loading = true
    let disposed = false
    // Blame owed while inactive; the pane loads it once it becomes active.
    let loadOwed = false

    const mapLines = (model: editor.ITextModel, includeIndex = false): void => {
      mapping = updateBlameBufferMapping(
        mapping,
        model,
        loadedRef.current?.headLines,
        includeIndex ? indexLines : undefined
      )
    }

    const lineBlameAt = (lineNumber: number): LineBlame | null =>
      blameForMappedHeadLine(loadedRef.current?.blame, mapping?.lines?.[lineNumber - 1])

    // The status bar shows blame only for the front editor tab; a terminal or browser in front keeps
    // the remembered file id.
    const isFrontFile = (state: { activeTabType: string; activeFileId: string | null }): boolean =>
      state.activeTabType === 'editor' && state.activeFileId === fileId

    // The focused pane is active; the active file also takes over from another file or a closed
    // tab, but never from a live split pane of itself.
    const isActivePane = (): boolean => {
      const current = getFocusedLineBlame()
      return (
        ed.hasTextFocus() ||
        current?.ownerId === ownerId ||
        (useAppStore.getState().activeFileId === fileId &&
          (!current || current.fileId !== fileId || current.released))
      )
    }

    const publish = (line: LineBlame | null): void =>
      publishEditorLineBlame(
        ownerId,
        fileId,
        line,
        loadedRef.current?.target.git ?? null,
        typing || loading
      )

    const update = (): void => {
      // Inactive panes do no work: a split of the same file would otherwise remap per keystroke.
      if (!isActivePane()) {
        decorations.clear()
        return
      }
      const model = ed.getModel()
      const position = ed.getPosition()
      if (!model || !position) {
        decorations.clear()
        publish(null)
        return
      }
      if (loadedRef.current || indexLines) {
        mapLines(model)
      }
      if (inlineEnabled) {
        cursorLines = getCursorLines(ed)
        decorations.set({
          model,
          cursorLines,
          hiddenLines: hiddenInlineLines,
          hover: target && { fileId, viewStateId, target },
          currentUser: loadedRef.current?.blame.currentUser,
          worktreeMtime: worktree.worktreeMtime,
          conflicted: worktree.workingTreeState === 'conflict',
          lineBlameAt: (line) =>
            lineBlameAt(line) ?? (stagedAddition ? { kind: 'uncommitted' } : null),
          indexLineAt: (line) => {
            mapLines(model, true)
            return mapping?.index?.[line - 1]
          }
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
      const active = ed.hasTextFocus() || (isFrontFile(state) && isActivePane())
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
        mapping = null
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
      // Only the focused or front editor runs git: hidden worktrees and other splits stay mounted.
      // `headKey` is set above so a deferred editor still sees HEAD move.
      if (!ed.hasTextFocus() && !(isFrontFile(useAppStore.getState()) && isActivePane())) {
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
      const result = await getRuntimeGitBlame(
        nextTarget.git,
        nextTarget.relativePath,
        sameFile && !refreshMetadata ? known.blame.headOid : undefined,
        inlineEnabled,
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
          mapping = null
          hiddenInlineLines.clear()
        } else if (worktree.workingTreeState !== result.workingTreeState) {
          hiddenInlineLines.clear()
        }
        stagedAddition = result.kind === 'untracked' && result.indexText !== undefined
        worktree = result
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
        mapping = null
      }
      update()
    }

    const disposables = [
      ed.onDidChangeModelContent((event) => {
        // Only the user's own typing hides blame; agent writes and format-on-save don't. Undo and
        // redo restore known text and move the cursor with no explicit reason, so show it at once.
        typing = !event.isUndoing && !event.isRedoing && (ed.hasTextFocus() || typing)
        if (inlineEnabled) {
          for (const line of editedCursorLines(cursorLines, getCursorLines(ed), event.changes)) {
            const model = ed.getModel()
            if (event.isUndoing && model) {
              mapLines(model)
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
      // Commits made in a terminal or in a child repo surface when the user returns to the editor.
      ed.onDidFocusEditorText(() => {
        update()
        void load(loadOwed ? 'status' : 'focus')
      }),
      // An outside restage can keep the file's status row; status reads then reread the index.
      { dispose: subscribeGitBlameIndexRereads(inlineEnabled, () => ({ target, loadOwed }), load) }
    ]
    const unsubscribeHead = useAppStore.subscribe((state, previous) => {
      if (isFrontFile(state) && !isFrontFile(previous)) {
        if (loadOwed) {
          void load('status')
          return
        }
        // Back to an already-loaded split: show its blame without waiting for a cursor move.
        update()
      }
      const headKey = target?.git.worktreeId
      const before = headKey ? previous.gitStatusHeadByWorktree[headKey] : undefined
      const after = headKey ? state.gitStatusHeadByWorktree[headKey] : undefined
      if (before === after) {
        if (inlineEnabled && target && didGitBlameIndexStatusChange(state, previous, target)) {
          void load('status')
        }
        return
      }
      // The first status after launch, or a failed status read, isn't HEAD moving: no flicker.
      void load(before !== undefined && after !== undefined ? 'headMoved' : 'status')
    })
    const unsubscribeRepos = useScmViewStore.subscribe((state, previous) => {
      if (state.scopeKey === previous.scopeKey && state.repos === previous.repos) {
        return
      }
      const app = useAppStore.getState()
      const file = openFileById(app.openFiles, fileId)
      if (file && !sameBlameTarget(target, resolveGitBlameTarget(app, file))) {
        void load('status')
      }
    })
    const unsubscribeLanguage = inlineEnabled ? subscribeTranslationScope(update) : undefined
    update()
    void load('status')
    return () => {
      disposed = true
      for (const disposable of disposables) {
        disposable.dispose()
      }
      unsubscribeHead()
      unsubscribeRepos()
      unsubscribeLanguage?.()
      decorations.dispose()
      // Dimmed, not cleared: the next active editor takes it over without the status bar shifting.
      releaseFocusedLineBlame(ownerId)
    }
  }, [mountedEditor, enabled, fileId, viewStateId, inlineEnabled])
}
