import type { KeybindingActionId } from '../../../../shared/keybindings/types'
import { useAppStore } from '@/store/index'
import type { ActiveTextEditor } from '@/components/editor/monaco/active-text-editor-registry'
import { runMonacoGoToSymbol } from '@/components/editor/commands/editor-shortcuts'
import {
  ORCA_EDITOR_REQUEST_CMD_SAVE_EVENT,
  type EditorRequestCmdSaveDetail
} from '@/components/editor/autosave/editor-autosave'

function runEditorAction(editor: ActiveTextEditor['editor'], actionId: string): boolean {
  const action = editor.getAction(actionId)
  if (!action) {
    return false
  }
  void action.run()
  return true
}

// Editor actions the palette runs on its captured editor without a key; the rest of the editor
// scope listens on the editor element itself, where a pressed chord would also reach Monaco.
// Each returns whether it ran.
export const EDITOR_COMMAND_ACTIONS: Partial<
  Record<KeybindingActionId, (target: ActiveTextEditor) => boolean>
> = {
  'editor.find': ({ editor }) => runEditorAction(editor, 'actions.find'),
  'editor.replace': ({ editor }) => runEditorAction(editor, 'editor.action.startFindReplaceAction'),
  // Monaco's quick input only opens over a focused editor.
  'editor.goToSymbol': ({ editor }) => {
    editor.focus()
    return runMonacoGoToSymbol(editor)
  },
  'editor.save': ({ fileId }) => {
    window.dispatchEvent(
      new CustomEvent<EditorRequestCmdSaveDetail>(ORCA_EDITOR_REQUEST_CMD_SAVE_EVENT, {
        detail: { fileId }
      })
    )
    return true
  },
  'editor.toggleWordWrap': ({ fileId }) => {
    const { openFiles, settings, updateSettings } = useAppStore.getState()
    const comparison = openFiles.find((file) => file.id === fileId)?.fileComparison
    void updateSettings(
      comparison
        ? { diffWordWrap: settings?.diffWordWrap !== true }
        : { editorWordWrap: settings?.editorWordWrap === false }
    )
    return true
  }
}
