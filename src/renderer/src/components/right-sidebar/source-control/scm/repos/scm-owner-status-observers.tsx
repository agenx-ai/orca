import { useEffect } from 'react'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { useSourceControlWatchConsumer } from '@/components/editor/external-changes/watching/source-control-watch-consumers'
import { isFolderRepo } from '../../../../../../../shared/repository/repo-kind'
import { attachedWorktreeOwnerKey } from '../../../folder-workspaces/folder-workspace-attached-worktrees'
import type { SourceControlScope } from '../../panel/worktree-scope'
import { useWorktreeGitStatusObservation } from '../../sync/use-worktree-git-status-observation'
import { sourceControlFileWatchRuntimeEnvironmentId } from '../../sync/worktree-git-owner-target'
import type { ScmRepo } from './scm-repo-types'
import { selectScmPanelVisible } from './scm-panel-visibility'

const ownerRefreshers = new Map<string, () => Promise<void>>()

/** The mounted observer's refresh for a selected owner row; it owns that repo's reads. */
export function scmOwnerRefresher(key: string): (() => Promise<void>) | null {
  return ownerRefreshers.get(key) ?? null
}

function ScmOwnerStatusObserver({
  owner,
  enabled,
  autorefresh
}: {
  owner: SourceControlScope
  enabled: boolean
  autorefresh: boolean
}): null {
  const refresh = useWorktreeGitStatusObservation(owner, { enabled, autorefresh })
  const key = attachedWorktreeOwnerKey(owner)
  useEffect(() => {
    ownerRefreshers.set(key, refresh)
    return () => {
      if (ownerRefreshers.get(key) === refresh) {
        ownerRefreshers.delete(key)
      }
    }
  }, [key, refresh])
  const id = owner.worktreeId
  const huge = useAppStoreKey(
    'gitStatusHugeByWorktree',
    (gitStatusHugeByWorktree) => gitStatusHugeByWorktree[id] !== undefined
  )
  const connected = useAppStoreKey(
    'sshConnectionStates',
    (sshConnectionStates) =>
      !owner.repo.connectionId ||
      sshConnectionStates.get(owner.repo.connectionId)?.status === 'connected'
  )
  const watchRuntimeEnvironmentId = useAppStore((state) =>
    sourceControlFileWatchRuntimeEnvironmentId(state, owner)
  )
  // Only local or served-runtime roots have the watch transport; huge repos keep their pause.
  useSourceControlWatchConsumer(
    key,
    enabled &&
      autorefresh &&
      connected &&
      !huge &&
      !isFolderRepo(owner.repo) &&
      watchRuntimeEnvironmentId !== undefined
      ? {
          worktreeId: id,
          worktreePath: owner.worktree.path,
          connectionId: owner.repo.connectionId ?? undefined,
          runtimeEnvironmentId: watchRuntimeEnvironmentId
        }
      : null
  )
  return null
}

/**
 * Selected project-group members get the full worktree observer (file watch, push signals, turn
 * completion), like the active worktree; the status scheduler hands their reads to it.
 */
export function ScmOwnerStatusObservers({
  repos,
  selectedKeys
}: {
  repos: readonly ScmRepo[]
  selectedKeys: readonly string[]
}): React.JSX.Element {
  const panelVisible = useAppStore(selectScmPanelVisible)
  return (
    <>
      {repos.map((repo) =>
        repo.origin === 'owner' && repo.scope && selectedKeys.includes(repo.key) ? (
          <ScmOwnerStatusObserver
            key={repo.key}
            owner={repo.scope}
            enabled={panelVisible}
            autorefresh={repo.nested?.refreshSettings?.autorefresh ?? true}
          />
        ) : null
      )}
    </>
  )
}
