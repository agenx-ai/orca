import { useCallback, useSyncExternalStore } from 'react'
import type { editor, Selection } from 'monaco-editor'
import type { Translate } from '@/i18n/use-translate'

export const EDITOR_STATUS_ITEM_CLASS =
  'inline-flex min-w-0 cursor-pointer items-center rounded px-1 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground aria-disabled:cursor-default aria-disabled:hover:bg-transparent aria-disabled:hover:text-muted-foreground'

export type EditorStatus = {
  line: number
  column: number
  selectionCount: number
  charactersSelected: number
  insertSpaces: boolean
  tabSize: number
  indentSize: number
  eol: '\n' | '\r\n'
  languageId: string
}

type SelectionStatus = Pick<
  EditorStatus,
  'line' | 'column' | 'selectionCount' | 'charactersSelected'
>
type ModelStatus = Pick<
  EditorStatus,
  'insertSpaces' | 'tabSize' | 'indentSize' | 'eol' | 'languageId'
>

/** VS Code's CursorColumns.toStatusbarColumn: the 1-based column with tabs expanded to tab stops. */
export function toStatusbarColumn(lineContent: string, column: number, tabSize: number): number {
  let visibleColumn = 0
  for (const character of lineContent.slice(0, Math.max(0, column - 1))) {
    visibleColumn =
      character === '\t' ? visibleColumn + tabSize - (visibleColumn % tabSize) : visibleColumn + 1
  }
  return visibleColumn + 1
}

function readSelectionStatus(
  model: editor.ITextModel,
  selections: readonly Selection[]
): SelectionStatus {
  let charactersSelected = 0
  for (const selection of selections) {
    charactersSelected += model.getCharacterCountInRange(selection)
  }
  const primary = selections[0]
  return {
    line: primary.positionLineNumber,
    // Like VS Code, only a single cursor shows the tab-expanded column.
    column:
      selections.length === 1
        ? toStatusbarColumn(
            model.getLineContent(primary.positionLineNumber),
            primary.positionColumn,
            model.getOptions().tabSize
          )
        : primary.positionColumn,
    selectionCount: selections.length,
    charactersSelected
  }
}

function readModelStatus(model: editor.ITextModel): ModelStatus {
  const options = model.getOptions()
  return {
    insertSpaces: options.insertSpaces,
    tabSize: options.tabSize,
    indentSize: options.indentSize,
    eol: model.getEOL() === '\r\n' ? '\r\n' : '\n',
    languageId: model.getLanguageId()
  }
}

function sameEditorStatus(a: EditorStatus, b: EditorStatus): boolean {
  return (
    a.line === b.line &&
    a.column === b.column &&
    a.selectionCount === b.selectionCount &&
    a.charactersSelected === b.charactersSelected &&
    a.insertSpaces === b.insertSpaces &&
    a.tabSize === b.tabSize &&
    a.indentSize === b.indentSize &&
    a.eol === b.eol &&
    a.languageId === b.languageId
  )
}

type EditorStatusSource = {
  snapshot: EditorStatus | null
  listeners: Set<() => void>
  selectionChanged: boolean
  modelChanged: boolean
  frame: number | null
  dispose: (() => void) | null
}

// One cached status per editor; Monaco events mark what changed and a frame recomputes only that.
const sources = new WeakMap<editor.ICodeEditor, EditorStatusSource>()

function readEditorStatus(
  ed: editor.ICodeEditor,
  previous: EditorStatus | null,
  selectionChanged: boolean,
  modelChanged: boolean
): EditorStatus | null {
  const model = ed.getModel()
  const selections = ed.getSelections()
  if (!model || !selections || selections.length === 0) {
    return null
  }
  const selection =
    !previous || selectionChanged ? readSelectionStatus(model, selections) : previous
  const modelStatus = !previous || modelChanged ? readModelStatus(model) : previous
  return {
    line: selection.line,
    column: selection.column,
    selectionCount: selection.selectionCount,
    charactersSelected: selection.charactersSelected,
    insertSpaces: modelStatus.insertSpaces,
    tabSize: modelStatus.tabSize,
    indentSize: modelStatus.indentSize,
    eol: modelStatus.eol,
    languageId: modelStatus.languageId
  }
}

function editorStatusSource(ed: editor.ICodeEditor): EditorStatusSource {
  let source = sources.get(ed)
  if (!source) {
    source = {
      snapshot: readEditorStatus(ed, null, true, true),
      listeners: new Set(),
      selectionChanged: false,
      modelChanged: false,
      frame: null,
      dispose: null
    }
    sources.set(ed, source)
  }
  return source
}

function flushEditorStatus(ed: editor.ICodeEditor, source: EditorStatusSource): void {
  source.frame = null
  const next = readEditorStatus(ed, source.snapshot, source.selectionChanged, source.modelChanged)
  source.selectionChanged = false
  source.modelChanged = false
  if (next && source.snapshot && sameEditorStatus(next, source.snapshot)) {
    return
  }
  source.snapshot = next
  for (const listener of source.listeners) {
    listener()
  }
}

function subscribeEditorStatus(ed: editor.ICodeEditor, listener: () => void): () => void {
  const source = editorStatusSource(ed)
  source.listeners.add(listener)
  if (!source.dispose) {
    const mark = (selection: boolean, model: boolean) => (): void => {
      source.selectionChanged ||= selection
      source.modelChanged ||= model
      source.frame ??= requestAnimationFrame(() => flushEditorStatus(ed, source))
    }
    const subscriptions = [
      ed.onDidChangeCursorSelection(mark(true, false)),
      // A LF/CRLF switch changes how many characters a multi-line selection spans.
      ed.onDidChangeModelContent((event) => mark(event.isEolChange, true)()),
      // The column depends on the tab size.
      ed.onDidChangeModelOptions(mark(true, true)),
      ed.onDidChangeModelLanguage(mark(false, true)),
      ed.onDidChangeModel(mark(true, true))
    ]
    source.dispose = () => {
      for (const subscription of subscriptions) {
        subscription.dispose()
      }
    }
    // Catch up on changes between the first read and this subscription.
    mark(true, true)()
  }
  return () => {
    source.listeners.delete(listener)
    if (source.listeners.size === 0) {
      source.dispose?.()
      if (source.frame !== null) {
        cancelAnimationFrame(source.frame)
      }
      // Nothing keeps an unwatched cache current; the next reader starts fresh.
      sources.delete(ed)
    }
  }
}

export function useEditorStatus(ed: editor.ICodeEditor | null): EditorStatus | null {
  const subscribe = useCallback(
    (onChange: () => void) => (ed ? subscribeEditorStatus(ed, onChange) : () => {}),
    [ed]
  )
  return useSyncExternalStore(subscribe, () => (ed ? editorStatusSource(ed).snapshot : null))
}

/** VS Code's editorStatus selection text. */
export function formatSelectionStatus(status: EditorStatus, t: Translate): string {
  if (status.selectionCount === 1) {
    return status.charactersSelected > 0
      ? t(
          'editor.status.singleSelectionRange',
          'Ln {{line}}, Col {{column}} ({{count}} selected)',
          {
            line: status.line,
            column: status.column,
            count: status.charactersSelected
          }
        )
      : t('editor.status.singleSelection', 'Ln {{line}}, Col {{column}}', {
          line: status.line,
          column: status.column
        })
  }
  return status.charactersSelected > 0
    ? t(
        'editor.status.multiSelectionRange',
        '{{selections}} selections ({{count}} characters selected)',
        { selections: status.selectionCount, count: status.charactersSelected }
      )
    : t('editor.status.multiSelection', '{{selections}} selections', {
        selections: status.selectionCount
      })
}

export function formatIndentationStatus(status: EditorStatus, t: Translate): string {
  if (!status.insertSpaces) {
    return t('editor.status.tabSize', 'Tab Size: {{size}}', { size: status.tabSize })
  }
  return status.tabSize === status.indentSize
    ? t('editor.status.spacesSize', 'Spaces: {{size}}', { size: status.indentSize })
    : t('editor.status.spacesAndTabsSize', 'Spaces: {{size}} (Tab Size: {{tabSize}})', {
        size: status.indentSize,
        tabSize: status.tabSize
      })
}
