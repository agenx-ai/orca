import {
  getRuntimeGitBranchDiff,
  getRuntimeGitCommitDiff,
  getRuntimeGitDiff,
  getRuntimeGitRefWorkingTreeDiff
} from '@/runtime/source-control/git/runtime-git-diff-client'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import type { GitDiffResult } from '../../../../../../shared/git/diff/git-diff-compare-types'
import type { CombinedDiffFileTreeEntry } from '../resolve-changes/combined-diff-section-identity'
import { acquireCombinedDiffSectionOperation } from './combined-diff-section-connection'
import { withDiffSectionLoadTimeout } from './combined-diff-section-load-timeout'

export function fetchCombinedDiffSection({
  branchCompare,
  commitCompare,
  entry,
  file,
  isAllMode,
  isBranchMode,
  isCommitMode,
  refWorktreeCompare,
  operation = acquireCombinedDiffSectionOperation(file, entry.path)
}: {
  branchCompare: NonNullable<OpenFile['branchCompare']> | null
  commitCompare: NonNullable<OpenFile['commitCompare']> | null
  entry: CombinedDiffFileTreeEntry
  file: OpenFile
  isAllMode: boolean
  isBranchMode: boolean
  isCommitMode: boolean
  refWorktreeCompare: NonNullable<OpenFile['refWorktreeCompare']> | null
  operation?: ReturnType<typeof acquireCombinedDiffSectionOperation>
}): Promise<{
  result: GitDiffResult
  operation: ReturnType<typeof acquireCombinedDiffSectionOperation>
}> {
  const retainResult = async (result: Promise<GitDiffResult>) => {
    const value = await result
    operation.assertCurrent()
    return { result: value, operation }
  }
  if (refWorktreeCompare) {
    return retainResult(
      withDiffSectionLoadTimeout(
        getRuntimeGitRefWorkingTreeDiff(operation.context, {
          commitOid: refWorktreeCompare.commitOid,
          filePath: entry.path,
          ...(entry.oldPath ? { oldPath: entry.oldPath } : {})
        })
      )
    )
  }
  if ((isBranchMode || (isAllMode && !('area' in entry))) && branchCompare) {
    return retainResult(
      withDiffSectionLoadTimeout(
        getRuntimeGitBranchDiff(operation.context, {
          compare: {
            baseRef: branchCompare.baseRef,
            baseOid: branchCompare.baseOid!,
            headOid: branchCompare.headOid!,
            mergeBase: branchCompare.mergeBase!
          },
          filePath: entry.path,
          oldPath: entry.oldPath
        })
      )
    )
  }
  if (isCommitMode && commitCompare) {
    return retainResult(
      withDiffSectionLoadTimeout(
        getRuntimeGitCommitDiff(operation.context, {
          commitOid: commitCompare.commitOid,
          parentOid: commitCompare.parentOid,
          filePath: entry.path,
          oldPath: entry.oldPath
        })
      )
    )
  }
  return retainResult(
    withDiffSectionLoadTimeout(
      getRuntimeGitDiff(operation.context, {
        filePath: entry.path,
        staged: 'area' in entry && entry.area === 'staged',
        ...('area' in entry && entry.area === 'staged' && entry.status === 'renamed'
          ? { oldPath: entry.oldPath }
          : {})
      })
    )
  )
}
