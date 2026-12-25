import { useCallback, type Dispatch, type MutableRefObject, type SetStateAction } from 'react'
import { getEditorFileReadContext } from '@/lib/editor/file-operations/editor-file-operation-owner'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { useAppStore } from '@/store/index'
import { findWorktreeById } from '@/store/github/refresh/worktree-refresh'
import type { AppState } from '@/store/types'
import {
  getRuntimeGitBranchDiff,
  getRuntimeGitCommitDiff,
  getRuntimeGitDiff,
  getRuntimeGitRefWorkingTreeDiff
} from '@/runtime/source-control/git/runtime-git-diff-client'
import {
  getRuntimeGitScope,
  type RuntimeGitContext
} from '@/runtime/source-control/git/runtime-git-client-context'
import { loadUnpublishedFolderBlameTarget, resolveGitBlameTarget } from '../blame/git-blame-target'
import type {
  DiffContent,
  InFlightContentRead,
  OutstandingDiffRead
} from './editor-panel-content-types'
import { canUseChangesModeForFile } from '../view-mode/editor-panel-file-mode'
import type { EditorPanelContentLoadOptions } from '../external-changes/useEditorPanelExternalContentEvents'
import { stampCleanTabDiskBaseline } from '../external-changes/editor-clean-tab-disk-baseline'
import { translate } from '@/i18n/i18n'
import { isRefWorkingTreeDiffEditable } from '@/lib/source-control/ref-working-tree/ref-working-tree-editability'
import { isWslDistroNotRunningRefusal } from '../../../../../shared/remote-runtime/wsl-hosts/wsl-distro-not-running-refusal'
import { runWithFinally } from '@/lib/run-with-finally'
import { readIpcErrorDetail } from '@/runtime/errors/ipc-error'
import {
  getGitDiffEncodingOptions,
  gitDiffEncodingKey
} from '../../../../../shared/git/diff/git-diff-encoding'
import { findTaskFolderGitMemberForPath } from '../../../../../shared/project/task-folder/task-folder-git-member-path'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'

const inFlightDiffReads = new Map<string, InFlightContentRead<DiffContent>>()

export type EditorPanelDiffContentLoader = (
  file: OpenFile | null,
  options?: EditorPanelContentLoadOptions
) => Promise<void>

type UseEditorPanelDiffContentLoaderParams = {
  diffReadGenerationCounterRef: MutableRefObject<number>
  diffReadGenerationRef: MutableRefObject<Record<string, number>>
  outstandingDiffReadsRef: MutableRefObject<Record<string, OutstandingDiffRead>>
  setDiffContents: Dispatch<SetStateAction<Record<string, DiffContent>>>
}

function inFlightDiffKey(
  file: OpenFile,
  connectionId: string | undefined,
  compareAgainstHead = false
): string {
  const branch =
    file.diffSource === 'branch' && file.branchCompare
      ? `${file.branchCompare.baseOid ?? ''}..${file.branchCompare.headOid ?? ''}::${file.branchOldPath ?? ''}`
      : ''
  const commit =
    file.diffSource === 'commit' && file.commitCompare
      ? `${file.commitCompare.parentOid ?? 'empty-tree'}..${file.commitCompare.commitOid}::${file.branchOldPath ?? ''}`
      : ''
  const refWorktree =
    file.diffSource === 'ref-worktree' ? (file.refWorktreeCompare?.commitOid ?? '') : ''
  return `${connectionId ?? ''}::${file.diffSource ?? ''}::${compareAgainstHead ? 'head' : 'default'}::${file.filePath}::${file.branchOldPath ?? ''}::${branch}::${commit}::${refWorktree}`
}

/**
 * Resolves the owning Git repository for an edit tab's Changes view. In folder workspaces the tab's
 * worktreeId/relativePath belong to the folder root, so querying Git directly against that root is
 * denied; reuse the blame/quick-diff repo resolver to target the nested repository instead.
 */
export async function resolveEditChangesDiffTarget(
  state: AppState,
  file: OpenFile
): Promise<{
  gitContext: RuntimeGitContext
  relativePath: string
}> {
  const scanning = loadUnpublishedFolderBlameTarget(state, file)
  const resolved = (scanning && (await scanning)) ?? resolveGitBlameTarget(state, file)
  if (resolved) {
    return {
      gitContext: resolved.git,
      relativePath: resolved.relativePath
    }
  }
  const worktreePath = file.filePath.slice(0, file.filePath.length - file.relativePath.length - 1)
  const { connectionId, target } = getEditorFileReadContext(state, file, worktreePath)
  return {
    gitContext: {
      target,
      worktreeId: file.worktreeId,
      worktreePath,
      connectionId
    },
    relativePath: file.relativePath
  }
}

export function useEditorPanelDiffContentLoader({
  diffReadGenerationCounterRef,
  diffReadGenerationRef,
  outstandingDiffReadsRef,
  setDiffContents
}: UseEditorPanelDiffContentLoaderParams): EditorPanelDiffContentLoader {
  return useCallback(
    async (file: OpenFile | null, options?: EditorPanelContentLoadOptions): Promise<void> => {
      if (!file || (file.mode === 'edit' && !canUseChangesModeForFile(file))) {
        return
      }
      const { settings } = useAppStore.getState()
      const encoding = getGitDiffEncodingOptions(
        settings?.diffFileEncoding,
        settings?.diffGuessFileEncoding
      )
      const encodingKey = gitDiffEncodingKey(encoding)
      const generation = diffReadGenerationCounterRef.current + 1
      diffReadGenerationCounterRef.current = generation
      diffReadGenerationRef.current[file.id] = generation
      outstandingDiffReadsRef.current[file.id] = { generation, encodingKey }
      const isCurrentRead = (): boolean => {
        const current = useAppStore.getState().settings
        return (
          diffReadGenerationRef.current[file.id] === generation &&
          gitDiffEncodingKey(
            getGitDiffEncodingOptions(current?.diffFileEncoding, current?.diffGuessFileEncoding)
          ) === encodingKey
        )
      }
      await runWithFinally(
        async () => {
          try {
            const storeState = useAppStore.getState()
            const branchCompare =
              file.branchCompare?.baseOid &&
              file.branchCompare.headOid &&
              file.branchCompare.mergeBase
                ? file.branchCompare
                : null
            const commitCompare = file.commitCompare?.commitOid ? file.commitCompare : null
            const editTarget =
              file.mode === 'edit' ? await resolveEditChangesDiffTarget(storeState, file) : null
            if (!isCurrentRead()) {
              return
            }
            const worktreePath = file.filePath.slice(0, -file.relativePath.length - 1)
            const gitContext: RuntimeGitContext = editTarget?.gitContext ?? {
              ...getEditorFileReadContext(storeState, file, worktreePath),
              worktreeId: file.worktreeId,
              worktreePath
            }
            const diffRelativePath = editTarget?.relativePath ?? file.relativePath
            const taskFolderMember =
              gitContext.target.kind === 'local'
                ? findTaskFolderGitMemberForPath(
                    findWorktreeById(storeState, file.worktreeId, LOCAL_EXECUTION_HOST_ID)
                      ?.taskFolderMembers,
                    file.filePath
                  )
                : null
            const gitScope = getRuntimeGitScope(gitContext.target, gitContext.connectionId)
            const effectiveDiffSource: typeof file.diffSource =
              file.mode === 'edit' ? 'unstaged' : file.diffSource
            const compareAgainstHead = file.mode === 'edit'
            const wake = options?.wakeWslDistro ? { wakeWslDistro: true } : undefined
            const readOptions = { ...wake, encoding }
            // A background reload must not join (and inherit the refusal of) a wake, or vice versa.
            const key = `${inFlightDiffKey(
              { ...file, diffSource: effectiveDiffSource },
              gitScope ?? undefined,
              compareAgainstHead
            )}${wake ? '::wake' : ''}::${encodingKey}`
            const registeredRead = inFlightDiffReads.get(key)
            if (
              options?.force &&
              (options.externalEventGeneration === undefined ||
                registeredRead?.externalEventGeneration !== options.externalEventGeneration)
            ) {
              // Forced reloads must bypass deduped reads that predate external changes.
              inFlightDiffReads.delete(key)
            }
            let pending = inFlightDiffReads.get(key)
            if (!pending) {
              const promise: Promise<DiffContent> =
                effectiveDiffSource === 'ref-worktree'
                  ? file.refWorktreeCompare
                    ? getRuntimeGitRefWorkingTreeDiff(
                        gitContext,
                        {
                          commitOid: file.refWorktreeCompare.commitOid,
                          filePath: diffRelativePath,
                          oldPath: file.branchOldPath
                        },
                        wake
                      )
                    : Promise.reject(new Error('Missing ref comparison for diff tab.'))
                  : effectiveDiffSource === 'commit'
                    ? commitCompare
                      ? getRuntimeGitCommitDiff(
                          gitContext,
                          {
                            commitOid: commitCompare.commitOid,
                            parentOid: commitCompare.parentOid,
                            filePath: diffRelativePath,
                            oldPath: file.branchOldPath
                          },
                          readOptions
                        )
                      : Promise.reject(new Error('Missing commit comparison for diff tab.'))
                    : effectiveDiffSource === 'branch' && branchCompare
                      ? getRuntimeGitBranchDiff(
                          gitContext,
                          {
                            compare: {
                              baseRef: branchCompare.baseRef,
                              baseOid: branchCompare.baseOid!,
                              headOid: branchCompare.headOid!,
                              mergeBase: branchCompare.mergeBase!
                            },
                            filePath: diffRelativePath,
                            oldPath: file.branchOldPath
                          },
                          readOptions
                        )
                      : getRuntimeGitDiff(
                          taskFolderMember
                            ? {
                                ...gitContext,
                                worktreeId: null,
                                worktreePath: taskFolderMember.checkoutPath
                              }
                            : gitContext,
                          {
                            filePath: taskFolderMember?.relativePath ?? diffRelativePath,
                            staged: effectiveDiffSource === 'staged',
                            compareAgainstHead,
                            ...(effectiveDiffSource === 'staged' && file.branchOldPath
                              ? { oldPath: file.branchOldPath }
                              : {})
                          },
                          taskFolderMember
                            ? { ...readOptions, taskFolderWorktreeId: file.worktreeId }
                            : readOptions
                        )
              pending = { externalEventGeneration: options?.externalEventGeneration, promise }
              inFlightDiffReads.set(key, pending)
              queueMicrotask(() => {
                if (inFlightDiffReads.get(key) === pending) {
                  inFlightDiffReads.delete(key)
                }
              })
            }
            const result = await pending.promise
            if (!isCurrentRead()) {
              return
            }
            setDiffContents((prev) => ({
              ...prev,
              [file.id]: { ...result, encodingKey }
            }))
            // Why: an unstaged diff saves its modified side to the working-tree file, so that side is its baseline.
            if (
              (file.diffSource === 'unstaged' ||
                (file.diffSource === 'ref-worktree' && isRefWorkingTreeDiffEditable(result))) &&
              result.kind === 'text' &&
              result.largeDiffRenderLimit === undefined
            ) {
              stampCleanTabDiskBaseline(
                file.id,
                { content: result.modifiedContent, isBinary: false },
                result.modifiedUtf8DiskSignature
              )
            }
          } catch (err) {
            if (!isCurrentRead()) {
              return
            }
            setDiffContents((prev) => {
              // A poll's reload refused for a stopped WSL distro keeps the diff already shown.
              if (prev[file.id] && isWslDistroNotRunningRefusal(err)) {
                return prev
              }
              const message = translate(
                'auto.components.editor.EditorPanel.diffLoadError',
                'Error loading diff: {{error}}',
                { error: readIpcErrorDetail(err) ?? String(err) }
              )
              return {
                ...prev,
                [file.id]: {
                  kind: 'text',
                  originalContent: '',
                  modifiedContent: message,
                  loadError: message,
                  originalIsBinary: false,
                  modifiedIsBinary: false
                }
              }
            })
          }
        },
        () => {
          if (outstandingDiffReadsRef.current[file.id]?.generation === generation) {
            delete outstandingDiffReadsRef.current[file.id]
          }
        }
      )
    },
    [diffReadGenerationCounterRef, diffReadGenerationRef, outstandingDiffReadsRef, setDiffContents]
  )
}
