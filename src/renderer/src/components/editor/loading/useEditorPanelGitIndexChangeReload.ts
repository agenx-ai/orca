import { useEffect, type MutableRefObject } from 'react'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import {
  ORCA_EDITOR_GIT_INDEX_CHANGE_EVENT,
  diffTabShowsGitIndexChange
} from '../diff/hunk-staging/git-index-change-event'
import type { EditorPanelDiffContentLoader } from './useEditorPanelDiffContentLoader'

/**
 * Rereads single-file diff tabs of a path whose index entry changed. Only the index side moved, so
 * a dirty tab reloads too: its working side keeps the draft and its disk baseline holds.
 */
export function useEditorPanelGitIndexChangeReload({
  activeContentFileIdRef,
  isVisibleRef,
  openFilesRef,
  invalidateDiffContent,
  loadDiffContent
}: {
  activeContentFileIdRef: MutableRefObject<string | null>
  isVisibleRef: MutableRefObject<boolean>
  openFilesRef: MutableRefObject<OpenFile[]>
  invalidateDiffContent: (fileIds: string[]) => void
  loadDiffContent: EditorPanelDiffContentLoader
}): void {
  useEffect(() => {
    const handler = (event: WindowEventMap[typeof ORCA_EDITOR_GIT_INDEX_CHANGE_EVENT]): void => {
      for (const file of openFilesRef.current) {
        if (!diffTabShowsGitIndexChange(file, event.detail)) {
          continue
        }
        if (isVisibleRef.current && file.id === activeContentFileIdRef.current) {
          void loadDiffContent(file, { force: true })
        } else {
          invalidateDiffContent([file.id])
        }
      }
    }
    window.addEventListener(ORCA_EDITOR_GIT_INDEX_CHANGE_EVENT, handler)
    return () => window.removeEventListener(ORCA_EDITOR_GIT_INDEX_CHANGE_EVENT, handler)
  }, [activeContentFileIdRef, invalidateDiffContent, isVisibleRef, loadDiffContent, openFilesRef])
}
