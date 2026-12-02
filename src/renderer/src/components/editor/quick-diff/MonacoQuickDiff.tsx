import { useContext, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { editor } from 'monaco-editor'
import { ArrowDown, ArrowUp, Plus, Undo2, X } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { useShortcutKeyDetails } from '@/lib/keyboard/useShortcutLabel'
import { ShortcutKeyCombo } from '@/components/ui/ShortcutKeyCombo'
import { EditorPanelVisibleContext } from '../panel/editor-panel-visible-context'
import {
  installQuickDiff,
  type QuickDiffController,
  type QuickDiffPeekView
} from './quick-diff-controller'

const BUTTON_CLASS =
  'p-1 rounded hover:bg-accent text-muted-foreground hover:text-foreground transition-colors flex-shrink-0'

function PeekButton(props: {
  label: string
  shortcut?: ReturnType<typeof useShortcutKeyDetails>
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const { shortcut } = props
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className={BUTTON_CLASS}
          onClick={props.onClick}
          aria-label={props.label}
        >
          {props.children}
        </button>
      </TooltipTrigger>
      <TooltipContent side="bottom" sideOffset={4}>
        {props.label}
        {shortcut && shortcut.keys.length > 0 && (
          <ShortcutKeyCombo
            keys={shortcut.keys}
            doubleTap={shortcut.doubleTap}
            className="ml-1.5"
          />
        )}
      </TooltipContent>
    </Tooltip>
  )
}

function QuickDiffPeekHeader({ peek }: { peek: QuickDiffPeekView }): React.JSX.Element {
  const t = useTranslate()
  const nextShortcut = useShortcutKeyDetails('editor.quickDiff.showNextChange')
  const previousShortcut = useShortcutKeyDetails('editor.quickDiff.showPreviousChange')
  const position = { index: peek.index + 1, count: peek.count }
  return (
    <div className="flex h-full items-center gap-2 border-b border-border bg-muted px-2 text-xs">
      <span className="truncate text-foreground">{peek.fileName}</span>
      <span className="truncate text-muted-foreground">
        {peek.count === 1
          ? t('editor.quickDiff.changeOfOne', '{{index}} of {{count}} change', position)
          : t('editor.quickDiff.changeOfCount', '{{index}} of {{count}} changes', position)}
      </span>
      <TooltipProvider>
        <div className="ml-auto flex items-center gap-0.5">
          {peek.stage && (
            <PeekButton label={t('editor.quickDiff.stage', 'Stage Change')} onClick={peek.stage}>
              <Plus size={14} />
            </PeekButton>
          )}
          {!peek.readOnly && (
            <PeekButton label={t('editor.quickDiff.revert', 'Revert Change')} onClick={peek.revert}>
              <Undo2 size={14} />
            </PeekButton>
          )}
          <PeekButton
            label={t('editor.quickDiff.next', 'Show Next Change')}
            shortcut={nextShortcut}
            onClick={peek.next}
          >
            <ArrowDown size={14} />
          </PeekButton>
          <PeekButton
            label={t('editor.quickDiff.previous', 'Show Previous Change')}
            shortcut={previousShortcut}
            onClick={peek.previous}
          >
            <ArrowUp size={14} />
          </PeekButton>
          <PeekButton label={t('editor.quickDiff.close', 'Close')} onClick={peek.close}>
            <X size={14} />
          </PeekButton>
        </div>
      </TooltipProvider>
    </div>
  )
}

/** Quick diff marks and peek for a plain file editor; mirrors and non-Git files show none. */
export function MonacoQuickDiff(props: {
  mountedEditor: editor.IStandaloneCodeEditor | null
  fileId: string
  filePath: string
  enabled: boolean
  readOnly: boolean
  onSave: (content: string) => void
}): React.JSX.Element | null {
  const { mountedEditor, fileId, filePath, enabled, readOnly } = props
  const [peek, setPeek] = useState<QuickDiffPeekView | null>(null)
  const visible = useContext(EditorPanelVisibleContext)
  const fileName = filePath.split(/[\\/]/).pop() ?? filePath
  const onSaveRef = useRef(props.onSave)
  const visibleRef = useRef(visible)
  const controllerRef = useRef<QuickDiffController | null>(null)
  useLayoutEffect(() => {
    onSaveRef.current = props.onSave
  })
  useEffect(() => {
    if (!mountedEditor || !enabled) {
      return
    }
    const controller = installQuickDiff({
      editor: mountedEditor,
      fileId,
      fileName,
      readOnly,
      visible: visibleRef.current,
      save: () => onSaveRef.current(mountedEditor.getValue()),
      onPeekChange: setPeek
    })
    controllerRef.current = controller
    return () => {
      controllerRef.current = null
      controller.dispose()
    }
  }, [mountedEditor, enabled, fileId, fileName, readOnly])
  useEffect(() => {
    visibleRef.current = visible
    controllerRef.current?.setVisible(visible)
  }, [visible])
  return peek ? createPortal(<QuickDiffPeekHeader peek={peek} />, peek.headerNode) : null
}
