import type { Dispatch, SetStateAction } from 'react'
import type { AddRepoExistingWorkspaceSource } from '../../../../../../shared/telemetry/schemas/telemetry-property-schemas'
import type { RepoSlice } from '@/store/repos/repo-state'
import type { WorktreeFetchOptions } from '@/store/slices/worktrees/listing/worktree-fetch-options'
import { useAddRepoNestedImportFlow } from './useAddRepoNestedImportFlow'
import { useAddRepoNestedReviewState } from './useAddRepoNestedReviewState'
import type { AddRepoDialogStep } from '../dialog/add-repo-dialog-types'
import type { ExecutionHostId } from '../../../../../../shared/execution-host/execution-host'

export function useAddRepoNestedReviewController({
  activeRuntimeEnvironmentId,
  cancelNestedRepoScan,
  closeModal,
  fetchWorktrees,
  importNestedRepos,
  onGitRepoReady,
  setIsAdding,
  setStep,
  reviewRuntimeEnvironmentId
}: {
  activeRuntimeEnvironmentId: string | null | undefined
  reviewRuntimeEnvironmentId: string | null | undefined
  cancelNestedRepoScan: (
    scanId: string,
    options: { runtimeEnvironmentId: string | null }
  ) => Promise<unknown>
  closeModal: () => void
  fetchWorktrees: (repoId: string, options?: WorktreeFetchOptions) => Promise<unknown>
  importNestedRepos: RepoSlice['importNestedRepos']
  onGitRepoReady: (
    repoId: string,
    source: AddRepoExistingWorkspaceSource,
    executionHostId?: ExecutionHostId
  ) => Promise<void>
  setIsAdding: (isAdding: boolean) => void
  setStep: Dispatch<SetStateAction<AddRepoDialogStep>>
}): ReturnType<typeof useAddRepoNestedReviewState> &
  Pick<
    ReturnType<typeof useAddRepoNestedImportFlow>,
    | 'handleImportNestedRepos'
    | 'handleOpenNestedRootFolder'
    | 'resetNestedImportFlow'
    | 'trackNestedBackAction'
  > {
  const review = useAddRepoNestedReviewState({
    activeRuntimeEnvironmentId: reviewRuntimeEnvironmentId,
    cancelNestedRepoScan,
    setStep
  })
  const imports = useAddRepoNestedImportFlow({
    activeRuntimeEnvironmentId,
    closeModal,
    fetchWorktrees,
    importNestedRepos,
    onGitRepoReady,
    setIsAdding,
    nestedAttemptId: review.nestedAttemptId,
    nestedScan: review.nestedScan,
    nestedSelectedPaths: review.nestedSelectedPaths,
    nestedRuntimeKind: review.nestedRuntimeKind,
    nestedConnectionId: review.nestedConnectionId,
    nestedGroupName: review.nestedGroupName,
    nestedProjectGroup: review.nestedProjectGroup,
    nestedImportScanId: review.nestedImportScanId,
    nestedRuntimeEnvironmentId: review.nestedRuntimeEnvironmentId,
    getNestedRepoRuntimeKind: review.getNestedRepoRuntimeKind,
    takeNestedProjectReporter: review.takeNestedProjectReporter
  })
  return { ...review, ...imports }
}
