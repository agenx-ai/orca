import { ipcRenderer } from 'electron'

/** Partial staging: write given text as a path's index entry. */
export const gitStageContentApi = {
  stageContent: (args: {
    worktreePath: string
    filePath: string
    content: string
    connectionId?: string
  }): Promise<void> => ipcRenderer.invoke('git:stageContent', args)
}
