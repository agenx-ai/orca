import { useMemo } from 'react'
import { create } from 'zustand'
import { useAppStore } from '@/store/index'
import {
  loadScmWorkspaceLayout,
  saveScmWorkspaceLayout,
  type ScmFileHistoryLayout
} from '@/lib/source-control/scm-view/scm-layout-persistence'
import {
  selectScmPersistKey,
  selectScmScopeKey
} from '@/lib/source-control/scm-view/scm-view-store'
import type { FileHistoryFile } from './file-history-repo'

// Shared by the header toggles and the view; keyed by workspace (selectScmScopeKey).
const useChosenOptions = create<{ chosen: Record<string, ScmFileHistoryLayout> }>(() => ({
  chosen: {}
}))

export type FileHistoryOptions = {
  /** The file shown instead of the editor's; null follows the editor. */
  pinned: FileHistoryFile | null
  follow: boolean
  setPinned: (file: FileHistoryFile | null) => void
  setFollow: (follow: boolean) => void
}

/** File History's pin and Follow Renames for the active workspace, saved once its host is known. */
export function useFileHistoryOptions(): FileHistoryOptions {
  const scopeKey = useAppStore(selectScmScopeKey)
  const persistKey = useAppStore(selectScmPersistKey)
  const chosen = useChosenOptions((state) => (scopeKey ? state.chosen[scopeKey] : undefined))
  const persisted = useMemo(
    () => (persistKey ? loadScmWorkspaceLayout(persistKey).fileHistory : undefined),
    [persistKey]
  )
  const options = chosen ?? persisted ?? {}
  const update = (patch: ScmFileHistoryLayout): void => {
    const next = { ...options, ...patch }
    if (scopeKey) {
      useChosenOptions.setState((state) => ({ chosen: { ...state.chosen, [scopeKey]: next } }))
    }
    if (persistKey) {
      saveScmWorkspaceLayout(persistKey, { fileHistory: next })
    }
  }
  return {
    pinned: options.pinned ?? null,
    follow: options.follow ?? true,
    setPinned: (file) => update({ pinned: file }),
    setFollow: (follow) => update({ follow })
  }
}
