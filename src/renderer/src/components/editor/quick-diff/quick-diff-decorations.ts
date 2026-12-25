import type { editor } from 'monaco-editor'
import { monaco } from '@/lib/editor/monaco/monaco-setup'
import { translate } from '@/i18n/i18n'
import {
  quickDiffChangeType,
  type QuickDiffChange,
  type QuickDiffChangeType
} from './quick-diff-changes'

// VS Code's editorGutter.* defaults; keep in step with --quick-diff-* in main.css. Rulers draw on a
// canvas, so they take literal colors, at VS Code's 60% alpha.
const GUTTER_COLORS: Record<QuickDiffChangeType, { color: string; darkColor: string }> = {
  add: { color: '#48985D', darkColor: '#487E02' },
  modify: { color: '#2090D3', darkColor: '#1B81A8' },
  delete: { color: '#E51400', darkColor: '#F14C4C' }
}

function changeOptions(type: QuickDiffChangeType): editor.IModelDecorationOptions {
  const { color, darkColor } = GUTTER_COLORS[type]
  const tooltip =
    type === 'add'
      ? translate('editor.quickDiff.addedLines', 'Added lines')
      : type === 'modify'
        ? translate('editor.quickDiff.changedLines', 'Changed lines')
        : translate('editor.quickDiff.removedLines', 'Removed lines')
  return {
    isWholeLine: type !== 'delete',
    linesDecorationsClassName: `orca-quick-diff-glyph orca-quick-diff-${type}`,
    linesDecorationsTooltip: tooltip,
    overviewRuler: {
      color: `${color}99`,
      darkColor: `${darkColor}99`,
      position: monaco.editor.OverviewRulerLane.Left
    },
    minimap: { color, darkColor, position: monaco.editor.MinimapPosition.Gutter }
  }
}

export function buildQuickDiffDecorations(
  changes: readonly QuickDiffChange[]
): editor.IModelDeltaDecoration[] {
  const options = new Map<QuickDiffChangeType, editor.IModelDecorationOptions>()
  return changes.map((change) => {
    const type = quickDiffChangeType(change)
    let typeOptions = options.get(type)
    if (!typeOptions) {
      typeOptions = changeOptions(type)
      options.set(type, typeOptions)
    }
    const startLineNumber = change.modifiedStartLineNumber
    const endLineNumber = change.modifiedEndLineNumber || startLineNumber
    // A deletion marks the bottom edge of the line before it.
    const column = type === 'delete' ? Number.MAX_VALUE : 1
    return {
      range: {
        startLineNumber,
        startColumn: column,
        endLineNumber: type === 'delete' ? startLineNumber : endLineNumber,
        endColumn: column
      },
      options: typeOptions
    }
  })
}
