import { useEffect, useEffectEvent } from 'react'
import { useStore } from 'zustand'
import { createStore } from 'zustand/vanilla'
import { useAppStore } from '@/store'
import { useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { resolveEditChangesDiffTarget } from '../loading/useEditorPanelDiffContentLoader'
import { canUseChangesModeForFile } from './editor-panel-file-mode'

const nestedGitOwnerStore = createStore<Readonly<Record<string, boolean>>>(() => ({}))

export function isOwnedByNestedGitRepo(file: OpenFile): boolean {
  return nestedGitOwnerStore.getState()[file.id] === true
}

/** Whether Changes reads the file from a repo inside its folder; undefined until resolved. */
export function useNestedGitOwner(file: OpenFile | null, enabled: boolean): boolean | undefined {
  const repos = useScmViewStore((s) => s.repos)
  const fileId = file?.id
  const probePath = file && enabled && canUseChangesModeForFile(file) ? file.filePath : null
  const resolveOwner = useEffectEvent(async (isStale: () => boolean): Promise<void> => {
    if (!file) {
      return
    }
    // An unresolved owner keeps the last known result, as the folder marker does.
    const target = await resolveEditChangesDiffTarget(useAppStore.getState(), file).catch(
      () => null
    )
    if (target && !isStale()) {
      // The loader falls back to the tab's own workspace when no nested repo has the file.
      nestedGitOwnerStore.setState({
        [file.id]: target.gitContext.worktreeId !== file.worktreeId
      })
    }
  })
  useEffect(() => {
    if (probePath === null) {
      return
    }
    let stale = false
    void resolveOwner(() => stale)
    return () => {
      stale = true
    }
  }, [fileId, probePath, repos])
  return useStore(nestedGitOwnerStore, (owners) => (fileId ? owners[fileId] : undefined))
}
