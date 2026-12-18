import { useEffect } from 'react'
import type { editor } from 'monaco-editor'
import { monaco } from '@/lib/editor/monaco/monaco-setup'
import { registerNavigationModelContext } from '@/lib/editor/navigation/monaco-code-navigation'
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

export function useMonacoNavigationContext(
  mountedEditor: editor.IStandaloneCodeEditor | null,
  modelUri: string,
  worktreeId: string | undefined,
  filePath: string,
  relativePath: string
): void {
  useEffect(() => {
    if (!mountedEditor || !worktreeId) {
      return
    }
    const registerCurrent = (): (() => void) => {
      const model = mountedEditor.getModel()
      return model
        ? registerNavigationModelContext(model.uri.toString(), {
            worktreeId,
            filePath,
            relativePath
          })
        : () => {}
    }
    let unregister = registerCurrent()
    const modelSub = mountedEditor.onDidChangeModel(() => {
      unregister()
      unregister = registerCurrent()
    })
    return () => {
      modelSub.dispose()
      unregister()
    }
  }, [mountedEditor, modelUri, worktreeId, filePath, relativePath])
}
