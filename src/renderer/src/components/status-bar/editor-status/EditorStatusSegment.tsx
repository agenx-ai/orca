import type { editor } from 'monaco-editor'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useActiveTextEditor } from '@/components/editor/monaco/active-text-editor-registry'
import { markExistingFileModel } from '@/components/editor/model-lifetime/buffer-text/existing-file-line-ending'
import { STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS } from '../composition/status-bar-context-menu-policy'
import {
  EDITOR_STATUS_ITEM_CLASS,
  formatIndentationStatus,
  formatSelectionStatus,
  useEditorStatus
} from './editor-status-snapshot'
import { EditorLanguagePicker } from './EditorLanguagePicker'

/** Runs a Monaco action once the menu that chose it has closed, so the action's picker keeps focus. */
function runEditorActionAfterMenu(ed: editor.ICodeEditor, actionId: string): void {
  requestAnimationFrame(() => {
    ed.focus()
    void ed.getAction(actionId)?.run()
  })
}

function setEndOfLine(ed: editor.ICodeEditor, eol: '\n' | '\r\n'): void {
  const model = ed.getModel()
  if (model && model.getEOL() !== eol) {
    // Undoable like VS Code; the text change marks the file dirty and Save writes the new endings.
    model.pushStackElement()
    model.pushEOL(eol === '\r\n' ? 1 : 0)
    model.pushStackElement()
    // An explicit choice: the new-file ending policy must not switch a one-line buffer back.
    markExistingFileModel(model)
  }
  requestAnimationFrame(() => ed.focus())
}

function StatusTooltip({
  label,
  children
}: {
  label: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <Tooltip>
      <TooltipTrigger asChild>{children}</TooltipTrigger>
      <TooltipContent side="top" sideOffset={6}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

/** A read-only editor's entry: no menu, but the tooltip still says why (a disabled button shows none). */
function ReadOnlyStatusItem({
  label,
  children
}: {
  label: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <StatusTooltip label={label}>
      <button type="button" aria-disabled className={EDITOR_STATUS_ITEM_CLASS}>
        {children}
      </button>
    </StatusTooltip>
  )
}

/** VS Code's editor status entries for the front text editor: selection, indentation, line endings, language. */
export function EditorStatusSegment(): React.JSX.Element | null {
  const t = useTranslate()
  const active = useActiveTextEditor()
  const status = useEditorStatus(active?.editor ?? null)
  if (!active || !status) {
    return null
  }
  const ed = active.editor
  const indentationActions: [string, string][] = [
    [
      'editor.action.indentUsingSpaces',
      t('editor.status.indentUsingSpaces', 'Indent Using Spaces')
    ],
    ['editor.action.indentUsingTabs', t('editor.status.indentUsingTabs', 'Indent Using Tabs')],
    [
      'editor.action.changeTabDisplaySize',
      t('editor.status.changeTabDisplaySize', 'Change Tab Display Size')
    ],
    [
      'editor.action.detectIndentation',
      t('editor.status.detectIndentation', 'Detect Indentation from Content')
    ]
  ]
  const convertActions: [string, string][] = [
    [
      'editor.action.indentationToSpaces',
      t('editor.status.indentationToSpaces', 'Convert Indentation to Spaces')
    ],
    [
      'editor.action.indentationToTabs',
      t('editor.status.indentationToTabs', 'Convert Indentation to Tabs')
    ]
  ]
  const readOnlyHint = t('editor.status.readOnly', 'The active code editor is read-only.')
  const eolLabel = status.eol === '\r\n' ? 'CRLF' : 'LF'

  return (
    <div className="flex items-center gap-1" {...STATUS_BAR_CONTEXT_MENU_EXEMPT_PROPS}>
      <StatusTooltip label={t('editor.status.goToLine', 'Go to Line/Column')}>
        <button
          type="button"
          className={EDITOR_STATUS_ITEM_CLASS}
          onClick={() => {
            ed.focus()
            void ed.getAction('editor.action.gotoLine')?.run()
          }}
        >
          {formatSelectionStatus(status, t)}
        </button>
      </StatusTooltip>
      {active.readOnly ? (
        <ReadOnlyStatusItem label={readOnlyHint}>
          {formatIndentationStatus(status, t)}
        </ReadOnlyStatusItem>
      ) : (
        <DropdownMenu>
          <StatusTooltip label={t('editor.status.selectIndentation', 'Select Indentation')}>
            <DropdownMenuTrigger asChild>
              <button type="button" className={EDITOR_STATUS_ITEM_CLASS}>
                {formatIndentationStatus(status, t)}
              </button>
            </DropdownMenuTrigger>
          </StatusTooltip>
          <DropdownMenuContent side="top" align="end" onCloseAutoFocus={(e) => e.preventDefault()}>
            <DropdownMenuLabel>{t('editor.status.changeView', 'Change View')}</DropdownMenuLabel>
            {indentationActions.map(([actionId, label]) => (
              <DropdownMenuItem
                key={actionId}
                onSelect={() => runEditorActionAfterMenu(ed, actionId)}
              >
                {label}
              </DropdownMenuItem>
            ))}
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t('editor.status.convertFile', 'Convert File')}</DropdownMenuLabel>
            {convertActions.map(([actionId, label]) => (
              <DropdownMenuItem
                key={actionId}
                onSelect={() => runEditorActionAfterMenu(ed, actionId)}
              >
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      {active.readOnly ? (
        <ReadOnlyStatusItem label={readOnlyHint}>{eolLabel}</ReadOnlyStatusItem>
      ) : (
        <DropdownMenu>
          <StatusTooltip label={t('editor.status.selectEndOfLine', 'Select End of Line Sequence')}>
            <DropdownMenuTrigger asChild>
              <button type="button" className={EDITOR_STATUS_ITEM_CLASS}>
                {eolLabel}
              </button>
            </DropdownMenuTrigger>
          </StatusTooltip>
          <DropdownMenuContent side="top" align="end" onCloseAutoFocus={(e) => e.preventDefault()}>
            <DropdownMenuRadioGroup
              value={status.eol === '\r\n' ? 'crlf' : 'lf'}
              onValueChange={(value) => setEndOfLine(ed, value === 'crlf' ? '\r\n' : '\n')}
            >
              <DropdownMenuRadioItem value="lf">LF</DropdownMenuRadioItem>
              <DropdownMenuRadioItem value="crlf">CRLF</DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </DropdownMenuContent>
        </DropdownMenu>
      )}
      <EditorLanguagePicker active={active} languageId={status.languageId} />
    </div>
  )
}
