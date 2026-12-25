import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react'
import { toast } from 'sonner'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { openRefWorkingTreeDiff } from '@/lib/source-control/ref-working-tree/open-ref-working-tree-diff'
import type { GitRemoteEntry } from '../../../../../../../shared/git/remotes/git-remote-entry'
import type { GitHistoryItemRef } from '../../../../../../../shared/git/history/git-history-types'
import { listRuntimeGitBranches } from '@/runtime/source-control/git/runtime-git-branch-client'
import { getRuntimeGitBranchCompare } from '@/runtime/source-control/git/runtime-git-diff-client'
import { listRuntimeGitRemotes } from '@/runtime/source-control/git/runtime-git-remote-client'
import { getRuntimeGitRemoteCommitUrl } from '@/runtime/source-control/git/runtime-git-working-tree-client'
import {
  FOLDER_BRANCH_COMPARE_RUNTIME_CAPABILITY,
  GIT_BRANCH_FAST_FORWARD_RUNTIME_CAPABILITY,
  GIT_PUSH_TO_COMMIT_RUNTIME_CAPABILITY,
  GIT_REF_WORKING_TREE_COMPARE_RUNTIME_CAPABILITY
} from '../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { useRuntimeTargetCapability } from '../../folder/use-runtime-target-capability'
import { useSourceControlScope } from '../../panel/worktree-scope'
import type { ScmRepo } from '../repos/scm-repo-types'
import { scmViewErrorMessage } from './scm-view-write-outcomes'
import { useScmViewRepoRead, type ScmViewRepoReadState } from './use-scm-view-repo-read'
import { useTrackScmAlt } from './use-scm-alt-pressed'

type InlineRemotes = ScmViewRepoReadState<GitRemoteEntry[]>

type CurrentBranch = {
  name: string
  upstream?: GitHistoryItemRef['upstream']
  /** The branch read answered for the latest refs, without error. */
  settled?: boolean
}

export function useScmInlineRemotes(repo: ScmRepo, refreshRevision: number): InlineRemotes {
  const t = useTranslate()
  return useScmViewRepoRead(
    repo,
    refreshRevision,
    listRuntimeGitRemotes,
    t('sourceControl.views.remotes.actionFailed', 'Remote action failed.')
  )
}

function useScmInlineActionData(
  repo: ScmRepo,
  refreshRevision: number,
  remotes: InlineRemotes,
  currentBranch?: CurrentBranch
) {
  const t = useTranslate()
  const scope = useSourceControlScope()
  const head = useAppStoreKey(
    'gitStatusHeadByWorktree',
    (gitStatusHeadByWorktree) => gitStatusHeadByWorktree[repo.worktreeId] ?? null
  )
  const environmentId = repo.target?.kind === 'environment' ? repo.target.environmentId : null
  const hostName = useAppStoreKey('runtimeEnvironments', (runtimeEnvironments) =>
    environmentId ? runtimeEnvironments?.find((entry) => entry.id === environmentId)?.name : null
  )
  const branchCompare = useRuntimeTargetCapability(
    repo.target,
    FOLDER_BRANCH_COMPARE_RUNTIME_CAPABILITY
  )
  const fastForward = useRuntimeTargetCapability(
    repo.target,
    GIT_BRANCH_FAST_FORWARD_RUNTIME_CAPABILITY
  )
  const pushTo = useRuntimeTargetCapability(repo.target, GIT_PUSH_TO_COMMIT_RUNTIME_CAPABILITY)
  const compareWorking = useRuntimeTargetCapability(
    repo.target,
    GIT_REF_WORKING_TREE_COMPARE_RUNTIME_CAPABILITY
  )
  const upgrade = t(
    'sourceControl.views.writeUpgrade',
    'Update Orca on {{host}} to use this action.',
    {
      host: hostName ?? environmentId ?? ''
    }
  )
  // The three new RPCs use the runtime Git provider, which does not serve a directly connected SSH checkout.
  const directSsh =
    repo.target?.kind === 'local' && repo.connectionId
      ? t(
          'sourceControl.views.inlineActions.directSsh',
          'This action requires a paired Orca host for this repository.'
        )
      : null
  const branchCompareBlocked =
    branchCompare === false
      ? t(
          'sourceControl.views.branches.compareUpgrade',
          'Update Orca on {{host}} to compare branches.',
          {
            host: hostName ?? environmentId ?? ''
          }
        )
      : null
  const loadFailed = t('sourceControl.views.remotes.actionFailed', 'Remote action failed.')
  const { data: hosted } = useScmViewRepoRead(
    repo,
    refreshRevision,
    async (context) =>
      head && head !== '(initial)' && remotes.data?.length
        ? Boolean(await getRuntimeGitRemoteCommitUrl(context, { sha: head }))
        : false,
    loadFailed,
    `${head ?? ''}\0${remotes.data ? JSON.stringify(remotes.data) : ''}`
  )
  const { placementWorkspaceId, executionHostId, runtimeOwnerEnvironmentId } = scope ?? {}
  const placement = useMemo(
    () => ({
      placementWorkspaceId,
      executionHostId,
      runtimeEnvironmentId: runtimeOwnerEnvironmentId
    }),
    [placementWorkspaceId, executionHostId, runtimeOwnerEnvironmentId]
  )
  const { worktreeId, worktreePath, connectionId } = repo
  const targetKind = repo.target?.kind
  const context = useMemo(() => {
    if (!targetKind) {
      return null
    }
    const target =
      environmentId === null
        ? { kind: 'local' as const }
        : { kind: 'environment' as const, environmentId }
    return { target, worktreeId, worktreePath, connectionId: connectionId ?? undefined }
  }, [targetKind, environmentId, worktreeId, worktreePath, connectionId])
  const compareFailed = t(
    'sourceControl.views.inlineActions.compareFailed',
    'Could not compare revisions.'
  )
  const compareHead = useCallback(
    async (ref: string, autoDirection = false): Promise<void> => {
      if (!context) {
        toast.error(compareFailed)
        return
      }
      try {
        let result = await getRuntimeGitBranchCompare(context, 'HEAD', 'interactive', ref)
        const { status, baseOid, headOid, mergeBase } = result.summary
        if (
          autoDirection &&
          status === 'ready' &&
          headOid === mergeBase &&
          baseOid &&
          headOid !== baseOid
        ) {
          result = await getRuntimeGitBranchCompare(context, ref, 'interactive', baseOid)
          result = { ...result, summary: { ...result.summary, compareRef: 'HEAD' } }
        }
        if (result.summary.status !== 'ready') {
          toast.error(result.summary.errorMessage ?? compareFailed)
          return
        }
        useAppStore
          .getState()
          .openBranchAllDiffs(
            worktreeId,
            worktreePath,
            result.summary,
            undefined,
            placement,
            result.entries
          )
      } catch (error) {
        toast.error(scmViewErrorMessage(error, compareFailed))
      }
    },
    [compareFailed, context, placement, worktreeId, worktreePath]
  )
  const compareWorktree = useCallback(
    async (ref: string, label: string): Promise<void> => {
      if (!context) {
        toast.error(compareFailed)
        return
      }
      try {
        await openRefWorkingTreeDiff({ context, ref, label, placement })
      } catch (error) {
        toast.error(scmViewErrorMessage(error, compareFailed))
      }
    },
    [compareFailed, context, placement]
  )
  const current = currentBranch?.name ?? null
  const upstream = currentBranch?.upstream
  const upstreamSettled = currentBranch?.settled === true
  const fastForwardBlocked = directSsh ?? (fastForward === false ? upgrade : null)
  const pushToBlocked = directSsh ?? (pushTo === false ? upgrade : null)
  const compareWorkingBlocked = directSsh ?? (compareWorking === false ? upgrade : null)
  const remoteList = remotes.data
  const remotesPending = remotes.loading
  return useMemo(
    () => ({
      remotes: remoteList,
      remotesPending,
      current,
      upstream,
      upstreamSettled,
      head,
      hosted: hosted === true,
      branchCompareBlocked,
      fastForwardBlocked,
      pushToBlocked,
      compareWorkingBlocked,
      compareHead,
      compareWorktree
    }),
    [
      remoteList,
      remotesPending,
      current,
      upstream,
      upstreamSettled,
      head,
      hosted,
      branchCompareBlocked,
      fastForwardBlocked,
      pushToBlocked,
      compareWorkingBlocked,
      compareHead,
      compareWorktree
    ]
  )
}

const ScmInlineActionContext = createContext<ReturnType<typeof useScmInlineActionData> | null>(null)

type ProviderProps = { repo: ScmRepo; refreshRevision: number; children: ReactNode }

export function ScmInlineActionReads({
  repo,
  refreshRevision,
  children,
  readCurrentBranch = false
}: ProviderProps & { readCurrentBranch?: boolean }): React.JSX.Element {
  const t = useTranslate()
  const remotes = useScmInlineRemotes(repo, refreshRevision)
  const { data, loading, error } = useScmViewRepoRead(
    repo,
    refreshRevision,
    (context, wakeWslDistro) =>
      readCurrentBranch ? listRuntimeGitBranches(context, wakeWslDistro) : Promise.resolve(null),
    t('sourceControl.views.branches.actionFailed', 'Branch action failed.'),
    String(readCurrentBranch)
  )
  const current = data?.current
  const upstreams = data?.upstreams
  const upstream =
    current && upstreams && Object.hasOwn(upstreams, current) ? upstreams[current] : undefined
  return (
    <ScmInlineActionProvider
      repo={repo}
      refreshRevision={refreshRevision}
      remotes={remotes}
      currentBranch={
        current ? { name: current, upstream, settled: !loading && error === null } : undefined
      }
    >
      {children}
    </ScmInlineActionProvider>
  )
}

export function ScmInlineActionProvider({
  repo,
  refreshRevision,
  remotes,
  currentBranch,
  children
}: ProviderProps & { remotes: InlineRemotes; currentBranch?: CurrentBranch }): React.JSX.Element {
  useTrackScmAlt()
  const data = useScmInlineActionData(repo, refreshRevision, remotes, currentBranch)
  return <ScmInlineActionContext.Provider value={data}>{children}</ScmInlineActionContext.Provider>
}

export function useScmInlineActionContext() {
  const data = useContext(ScmInlineActionContext)
  if (!data) {
    throw new Error('Missing SCM inline action scope')
  }
  return data
}
