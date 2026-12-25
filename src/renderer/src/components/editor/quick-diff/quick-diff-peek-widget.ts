import type { editor } from 'monaco-editor'
import { monaco } from '@/lib/editor/monaco/monaco-setup'
import { translate } from '@/i18n/i18n'
import { guardDiffEditorRevert } from '../diff/hunk-staging/diff-editor-revert-guard'
import {
  quickDiffChangeType,
  quickDiffModifiedEndLine,
  type QuickDiffChange
} from './quick-diff-changes'
import { QUICK_DIFF_MAX_COMPUTATION_MS } from './quick-diff-worker-diff'

const HEADER_HEIGHT_PX = 24
const FRAME_PX = 1
let nextWidgetId = 0

/** VS Code's closeQuickDiff yields Escape to these widgets, which outrank it. */
export const QUICK_DIFF_ESCAPE_WHEN =
  '!suggestWidgetVisible && !parameterHintsVisible && !renameInputVisible'

export type QuickDiffPeekWidget = {
  /** React renders the title and actions here. */
  headerNode: HTMLElement
  /** Reserves the rows under the change; `reveal` scrolls the outer editor to show them. */
  place: (change: QuickDiffChange, reveal: boolean) => void
  /** Scrolls the inline diff to the change. */
  revealChange: (change: QuickDiffChange) => void
  /** Updates whether the inline diff editor inside the peek allows edits/reverts. */
  setReadOnly: (readOnly: boolean) => void
  hasFocus: () => boolean
  dispose: () => void
}

/**
 * VS Code's quick diff peek on public API: a view zone reserves the rows under the change and an
 * overlay widget, kept on the zone's top, holds the header and an inline diff editor.
 */
export function createQuickDiffPeekWidget(
  outer: editor.IStandaloneCodeEditor,
  original: editor.ITextModel,
  readOnly: boolean,
  onEscape: () => void,
  options?: {
    verifyRevert?: () => Promise<boolean>
    onAfterRevert?: () => void
  }
): QuickDiffPeekWidget {
  const container = document.createElement('div')
  container.className = 'orca-quick-diff-peek'
  const headerNode = document.createElement('div')
  headerNode.style.height = `${HEADER_HEIGHT_PX}px`
  const body = document.createElement('div')
  container.append(headerNode, body)

  const overlayId = `orca.quickDiffPeek.${nextWidgetId++}`
  const overlay: editor.IOverlayWidget = {
    getId: () => overlayId,
    getDomNode: () => container,
    getPosition: () => null
  }
  outer.addOverlayWidget(overlay)

  const outerModel = outer.getModel()
  const raw = outer.getRawOptions()
  const diffEditor = monaco.editor.createDiffEditor(body, {
    diffAlgorithm: 'advanced',
    maxComputationTime: QUICK_DIFF_MAX_COMPUTATION_MS,
    fixedOverflowWidgets: true,
    ignoreTrimWhitespace: false,
    minimap: { enabled: false },
    readOnly,
    renderGutterMenu: false,
    renderMarginRevertIcon: false,
    renderIndicators: false,
    renderOverviewRuler: false,
    renderSideBySide: false,
    useInlineViewWhenSpaceIsLimited: false,
    hideUnchangedRegions: { enabled: false },
    scrollBeyondLastLine: false,
    stickyScroll: { enabled: false },
    automaticLayout: false,
    fontFamily: raw.fontFamily,
    fontSize: raw.fontSize,
    fontWeight: raw.fontWeight,
    fontLigatures: raw.fontLigatures,
    lineHeight: raw.lineHeight,
    scrollbar: { verticalScrollbarSize: 14, horizontal: 'auto', useShadows: true }
  })
  let diffReady = false
  let zoneId: string | null = null
  let height = 0
  let pendingReveal: QuickDiffChange | null = null
  let disposed = false

  const reveal = (change: QuickDiffChange): void => {
    const { modifiedStartLineNumber: start, modifiedEndLineNumber: end } = change
    const type = quickDiffChangeType(change)
    if (type === 'delete') {
      diffEditor.revealLinesInCenter(start, start + 1, monaco.editor.ScrollType.Immediate)
    } else if (type === 'modify') {
      diffEditor.revealLinesInCenter(start - 1, end + 1, monaco.editor.ScrollType.Immediate)
    } else {
      diffEditor.revealLinesInCenter(start, end, monaco.editor.ScrollType.Immediate)
    }
  }

  const layout = (): void => {
    const info = outer.getLayoutInfo()
    const width = info.width - info.minimap.minimapWidth - info.verticalScrollbarWidth
    container.style.width = `${width}px`
    container.style.height = `${height}px`
    diffEditor.layout({
      width,
      height: Math.max(0, height - HEADER_HEIGHT_PX - FRAME_PX * 2)
    })
  }
  const diffUpdated = diffEditor.onDidUpdateDiff(() => {
    diffReady = true
    const change = pendingReveal
    pendingReveal = null
    // The inline view adds its deleted-line zones after this event.
    if (change) {
      setTimeout(() => {
        if (!disposed) {
          reveal(change)
        }
      }, 0)
    }
  })
  const revertGuard = options?.verifyRevert
    ? guardDiffEditorRevert(diffEditor, options.verifyRevert, options.onAfterRevert)
    : null
  const layoutChanged = outer.onDidLayoutChange(layout)
  const escapeAction = diffEditor.getModifiedEditor().addAction({
    id: 'orca.quickDiff.close',
    label: translate('editor.quickDiff.close', 'Close'),
    keybindings: [monaco.KeyCode.Escape, monaco.KeyMod.Shift | monaco.KeyCode.Escape],
    keybindingContext: QUICK_DIFF_ESCAPE_WHEN,
    run: onEscape
  })
  if (outerModel) {
    diffEditor.setModel({ original, modified: outerModel })
  }

  return {
    headerNode,
    place: (change, revealZone) => {
      const type = quickDiffChangeType(change)
      container.dataset.changeType = type
      const lineHeight = outer.getOption(monaco.editor.EditorOption.lineHeight)
      const changeHeight =
        type === 'add'
          ? change.modifiedEndLineNumber - change.modifiedStartLineNumber + 1
          : type === 'delete'
            ? change.originalEndLineNumber - change.originalStartLineNumber + 1
            : change.modifiedEndLineNumber -
              change.modifiedStartLineNumber +
              change.originalEndLineNumber -
              change.originalStartLineNumber +
              2
      const editorLines = Math.floor(outer.getLayoutInfo().height / lineHeight)
      // VS Code: the change plus three lines above and below, at most a third of the editor.
      const lines = Math.min(changeHeight + 2 + 6, Math.floor(editorLines / 3))
      height = lines * lineHeight
      const afterLineNumber = quickDiffModifiedEndLine(change)
      outer.changeViewZones((accessor) => {
        if (zoneId) {
          accessor.removeZone(zoneId)
        }
        zoneId = accessor.addZone({
          afterLineNumber,
          heightInPx: height,
          domNode: document.createElement('div'),
          onDomNodeTop: (top) => {
            container.style.top = `${top}px`
          }
        })
      })
      layout()
      if (!revealZone) {
        return
      }
      // Monaco's ZoneWidget: under the last line, bring the line near the top so the zone fits.
      const lineCount = outer.getModel()?.getLineCount() ?? afterLineNumber
      if (afterLineNumber >= lineCount) {
        outer.revealLineNearTop(afterLineNumber)
      } else {
        outer.revealLineInCenterIfOutsideViewport(afterLineNumber + 1)
      }
    },
    revealChange: (change) => {
      if (diffReady) {
        reveal(change)
      } else {
        pendingReveal = change
      }
    },
    setReadOnly: (nextReadOnly) => {
      diffEditor.updateOptions({ readOnly: nextReadOnly })
    },
    hasFocus: () => diffEditor.hasTextFocus(),
    dispose: () => {
      disposed = true
      revertGuard?.dispose()
      escapeAction.dispose()
      diffUpdated.dispose()
      layoutChanged.dispose()
      if (zoneId) {
        const id = zoneId
        outer.changeViewZones((accessor) => accessor.removeZone(id))
        zoneId = null
      }
      diffEditor.dispose()
      outer.removeOverlayWidget(overlay)
    }
  }
}
