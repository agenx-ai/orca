import { useEffect } from 'react'
import type { editor } from 'monaco-editor'
import { monaco } from '@/lib/editor/monaco/monaco-setup'
import { isEventTargetInsideFloatingWorkspacePanel } from '@/components/floating-terminal/workspace/floating-workspace-terminal-actions'
import { registerActiveTextEditor } from './active-text-editor-registry'

const listLanguages = () => monaco.languages.getLanguages()

export function useActiveTextEditorRegistration(
  mountedEditor: editor.IStandaloneCodeEditor | null,
  fileId: string,
  enabled: boolean,
  readOnly: boolean
): void {
  useEffect(() => {
    if (!mountedEditor || !enabled) {
      return
    }
    return registerActiveTextEditor({
      editor: mountedEditor,
      fileId,
      readOnly,
      floating: isEventTargetInsideFloatingWorkspacePanel(mountedEditor.getContainerDomNode()),
      listLanguages
    })
  }, [mountedEditor, fileId, enabled, readOnly])
}
