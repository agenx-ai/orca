import { createContext, useContext, useMemo, type ReactNode } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { ScmRepo } from './scm-repo-types'
import { useScmRepoReachable } from './use-scm-repo-reachable'

/**
 * Whether the repo's host accepts writes. Only write controls consume it (commit, stage, discard,
 * branch and remote actions); browsing, collapse, filters and read-only menus stay live. Portal
 * menus, confirm dialogs and keyboard submit run outside the row that rendered them, so each must
 * read this same gate before writing.
 */
export type ScmWriteGate = { writable: boolean; reason: string | null }

const WRITABLE: ScmWriteGate = { writable: true, reason: null }
const ScmWriteGateContext = createContext<ScmWriteGate>(WRITABLE)

/** Read-only while this repo's own host is unreachable; cached state and diffs stay readable. */
export function ScmWriteGateProvider({
  repo,
  children
}: {
  repo: ScmRepo | null
  children?: ReactNode
}): React.JSX.Element {
  const t = useTranslate()
  const reachable = useScmRepoReachable(repo)
  const reason = !reachable
    ? t(
        'auto.components.right.sidebar.FolderRepoScm.hostDisconnected',
        'The host is disconnected. Reconnect to manage repositories.'
      )
    : repo?.rootVerified === false
      ? t(
          'sourceControl.repositories.rootUnverified',
          "Confirming this folder's location. Repository actions are unavailable until it is confirmed."
        )
      : null
  const gate = useMemo(() => (reason === null ? WRITABLE : { writable: false, reason }), [reason])
  return <ScmWriteGateContext.Provider value={gate}>{children}</ScmWriteGateContext.Provider>
}

export function useScmWriteGate(): ScmWriteGate {
  return useContext(ScmWriteGateContext)
}
