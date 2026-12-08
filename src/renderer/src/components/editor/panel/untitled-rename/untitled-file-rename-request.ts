export const ORCA_EDITOR_SAVE_UNTITLED_EVENT = 'orca:editor-save-untitled'

export type EditorSaveUntitledDetail = {
  fileId: string
  resolve: (saved: boolean) => void
}

export function requestEditorUntitledSave(fileId: string): Promise<boolean> {
  return new Promise((resolve) => {
    const unhandled = window.dispatchEvent(
      new CustomEvent<EditorSaveUntitledDetail>(ORCA_EDITOR_SAVE_UNTITLED_EVENT, {
        cancelable: true,
        detail: { fileId, resolve }
      })
    )
    if (unhandled) {
      resolve(false)
    }
  })
}
