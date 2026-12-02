import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import { useAppStore } from '@/store/index'

/** Files whose editors show whole-file blame (GitLens `blame.toggleMode: file`); not persisted. */
const annotatedFiles = createStore<ReadonlySet<string>>(() => new Set())
let unsubscribeClosedFiles: (() => void) | null = null

function setAnnotatedFiles(next: Set<string>): void {
  annotatedFiles.setState(next, true)
  if (next.size === 0) {
    unsubscribeClosedFiles?.()
    unsubscribeClosedFiles = null
  } else {
    // Closing a file's last tab forgets it, so reopening it starts without annotations.
    unsubscribeClosedFiles ??= useAppStore.subscribe((state, previous) => {
      if (state.openFiles === previous.openFiles) {
        return
      }
      const open = new Set(state.openFiles.map((file) => file.id))
      const kept = new Set([...annotatedFiles.getState()].filter((id) => open.has(id)))
      if (kept.size !== annotatedFiles.getState().size) {
        setAnnotatedFiles(kept)
      }
    })
  }
}

export function toggleFileBlame(fileId: string): void {
  const next = new Set(annotatedFiles.getState())
  if (!next.delete(fileId)) {
    next.add(fileId)
  }
  setAnnotatedFiles(next)
}

export function isFileBlameAnnotated(fileId: string): boolean {
  return annotatedFiles.getState().has(fileId)
}

export function useFileBlameAnnotated(fileId: string): boolean {
  return useStore(annotatedFiles, (files) => files.has(fileId))
}
