import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { worktreeCopyPushTarget } from '@/lib/workspace/ownership/worktree-git-copy'
import { selectWorktreeAgentActivitySummary } from '@/components/sidebar/workspace-card/activity/worktree-agent-activity-summary'
import {
  abortRuntimeGitMerge,
  abortRuntimeGitRebase
} from '@/runtime/source-control/git/runtime-git-sync-client'
import { switchRuntimeGitBranch } from '@/runtime/source-control/git/runtime-git-branch-client'
import {
  renameRuntimeGitBranch,
  undoRuntimeGitCommit
} from '@/runtime/source-control/git/runtime-git-ref-actions-client'
import { addRuntimeGitRemote } from '@/runtime/source-control/git/runtime-git-remote-client'
import {
  applyRuntimeGitStash,
  createRuntimeGitStash
} from '@/runtime/source-control/git/runtime-git-stash-client'
import { createRuntimeGitTag } from '@/runtime/source-control/git/runtime-git-tag-client'
import { excludeFolderNestedRepo } from '@/runtime/source-control/folder-repos/folder-repos-client'
import { isBranchNameValid } from '../../../../../../../shared/git/branch-switch-target'
import { unnestWorktrees } from '../../../../sidebar/workspace-actions/parenting/worktree-unnest'
import type { ScmRepo, ScmRepoSummary } from '../repos/scm-repo-types'
import { useScmWriteGate } from '../repos/scm-write-gate'
import type { ScmFolderRoot } from '../repos/use-scm-folder-root'
import {
  askRepositoryFields,
  createBranchBlocker,
  isHeadUnpushed,
  repositoryActionCopy,
  runRepositoryWrite,
  type RepositoryRemoteAction,
  type WriteOutcome
} from './repository-action-prompts'

/**
 * Row and menu actions for one repository. Writes re-read the write gate when they run, because
 * menus and prompts settle after the row rendered; each write refreshes the repository after.
 */
/** git status reports an unborn branch's HEAD this way. */
export const UNBORN_HEAD = '(initial)'

export function useRepositoryActions({
  repo,
  folder,
  refreshRepo,
  onExcluded
}: {
  repo: ScmRepo
  folder: ScmFolderRoot | null
  refreshRepo: (key: string) => Promise<void>
  onExcluded: () => void
}) {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const gate = useScmWriteGate()
  const gateRef = useRef(gate)
  useEffect(() => {
    gateRef.current = gate
  })
  const pendingRef = useRef(false)
  const [pending, setPending] = useState(false)
  const remoteBusy = useAppStore((state) =>
    state.remoteOperations.some((operation) => operation.worktreeId === repo.worktreeId)
  )
  const copy = repositoryActionCopy(t)

  const write = (
    work: (context: RuntimeGitContext) => Promise<WriteOutcome>,
    reportsOwnErrors = false
  ): Promise<void> => {
    const target = repo.target
    if (!target || !gateRef.current.writable || pendingRef.current) {
      return Promise.resolve()
    }
    const context: RuntimeGitContext = {
      target,
      worktreeId: repo.worktreeId,
      worktreePath: repo.worktreePath,
      ...(repo.connectionId ? { connectionId: repo.connectionId } : {})
    }
    pendingRef.current = true
    setPending(true)
    return runRepositoryWrite({
      work: () => work(context),
      reportsOwnErrors,
      failed: (error) =>
        error instanceof Error && error.message ? error.message : copy.actionFailed,
      settle: () => {
        pendingRef.current = false
        setPending(false)
        void refreshRepo(repo.key)
      }
    })
  }

  const pushTargetNow = () =>
    worktreeCopyPushTarget(useAppStore.getState(), repo.worktreeId, repo.executionHostId)

  // VS Code reports fetch, pull and push only through the status and sync counts, not a toast.
  const remote = (kind: RepositoryRemoteAction): Promise<void> =>
    write(async () => {
      const store = useAppStore.getState()
      const pushTarget = pushTargetNow()
      const id = repo.connectionId ?? undefined
      const options = { runtimeTarget: repo.target }
      const { worktreeId, worktreePath } = repo
      if (kind === 'fetch') {
        await store.fetchBranch(worktreeId, worktreePath, id, pushTarget, options)
      } else if (kind === 'pull') {
        await store.pullBranch(worktreeId, worktreePath, id, pushTarget, options)
      } else {
        await store.pushBranch(worktreeId, worktreePath, false, id, pushTarget, options)
      }
      return { message: null }
    }, true)

  const undoCommit = async (summary: ScmRepoSummary): Promise<void> => {
    const head = summary.head
    if (!head || head === UNBORN_HEAD) {
      return
    }
    // Undoing a commit the upstream may already have rewrites shared history on the next push.
    if (!(await isHeadUnpushed(repo, pushTargetNow()))) {
      const confirmed = await confirm({
        title: copy.undoPushedTitle,
        description: copy.undoPushedDescription,
        confirmLabel: copy.undoCommit,
        confirmVariant: 'destructive'
      })
      if (!confirmed) {
        return
      }
    }
    await write(async (context) => {
      await undoRuntimeGitCommit(context, head)
      return { message: null }
    })
  }

  const abortOperation = async (operation: 'merge' | 'rebase'): Promise<void> => {
    const confirmed = await confirm(copy.abortPrompt(operation))
    if (!confirmed) {
      return
    }
    await write(async (context) => {
      await (operation === 'rebase' ? abortRuntimeGitRebase : abortRuntimeGitMerge)(context)
      return { message: null }
    })
  }

  const branchName = async (title: string, confirmLabel: string, current = '') => {
    const values = await askRepositoryFields(confirm, {
      title,
      confirmLabel,
      inputs: [{ id: 'name', label: copy.branchName, defaultValue: current }]
    })
    const name = values?.name.trim() ?? ''
    if (values && !isBranchNameValid(name)) {
      toast.error(copy.invalidBranchName)
      return null
    }
    return values && name !== current ? name : null
  }

  const createBranch = async (summary: ScmRepoSummary): Promise<void> => {
    const blocker = createBranchBlocker(t, {
      agentWorking: selectWorktreeAgentActivitySummary(useAppStore.getState(), repo.worktreeId)
        .hasLiveWorking,
      statusKnown: summary.statusKnown,
      readError: summary.readError,
      operation: summary.operation
    })
    if (blocker) {
      toast.error(blocker)
      return
    }
    const name = await branchName(copy.createBranch, copy.create)
    if (name) {
      await write(async (context) => {
        await switchRuntimeGitBranch(context, { kind: 'new', name })
        return { message: null }
      })
    }
  }

  const renameBranch = async (current: string): Promise<void> => {
    const name = await branchName(copy.renameBranch, copy.rename, current)
    if (name) {
      await write(async (context) => {
        await renameRuntimeGitBranch(context, current, name)
        return { message: null }
      })
    }
  }

  const addRemote = async (): Promise<void> => {
    const values = await askRepositoryFields(confirm, {
      title: copy.addRemote,
      confirmLabel: copy.add,
      inputs: [
        { id: 'name', label: copy.remoteName, defaultValue: 'origin' },
        { id: 'url', label: copy.remoteUrl }
      ]
    })
    const name = values?.name.trim()
    const url = values?.url.trim()
    if (name && url) {
      await write(async (context) => {
        await addRuntimeGitRemote(context, name, url)
        return { message: copy.remoteAdded(name) }
      })
    }
  }

  const stash = async (includeUntracked: boolean): Promise<void> => {
    const values = await askRepositoryFields(confirm, {
      title: includeUntracked ? copy.stashIncludeUntracked : copy.stash,
      confirmLabel: copy.stashConfirm,
      inputs: [{ id: 'message', label: copy.stashMessage }]
    })
    if (values) {
      const message = values.message.trim()
      await write(async (context) => {
        await createRuntimeGitStash(context, {
          ...(message ? { message } : {}),
          includeUntracked
        })
        return { message: copy.stashCreated }
      })
    }
  }

  const applyLatestStash = (pop: boolean): Promise<void> =>
    write(async (context) => {
      await applyRuntimeGitStash(context, 0, pop)
      return { message: pop ? copy.stashPopped : copy.stashApplied }
    })

  const createTag = async (): Promise<void> => {
    const values = await askRepositoryFields(confirm, {
      title: copy.createTag,
      confirmLabel: copy.create,
      inputs: [
        { id: 'name', label: copy.tagName },
        { id: 'message', label: copy.tagMessage }
      ]
    })
    const name = values?.name.trim()
    if (values && name) {
      const message = values.message.trim()
      await write(async (context) => {
        await createRuntimeGitTag(context, name, message || undefined)
        return { message: copy.tagCreated(name) }
      })
    }
  }

  const exclude = (): Promise<void> => {
    const relativePath = repo.nested?.relativePath
    const folderTarget = folder?.target
    if (!relativePath || !folder || !folderTarget) {
      return Promise.resolve()
    }
    return write(async () => {
      await excludeFolderNestedRepo(folderTarget, folder.folderWorktree.id, relativePath)
      onExcluded()
      return { message: copy.excluded(repo.name) }
    })
  }

  // Nested repos live in the folder's explorer; other repos are their own workspace.
  const revealWorktreeId =
    repo.origin === 'nested' ? (folder?.folderWorktree.id ?? null) : repo.worktreeId
  const reveal =
    repo.origin === 'owner' || !revealWorktreeId
      ? null
      : () => useAppStore.getState().revealInExplorer(revealWorktreeId, repo.worktreePath)

  const copyPath = (): void => {
    void window.api.ui.writeClipboardText(repo.worktreePath).then(
      () => toast.success(copy.pathCopied),
      (error: unknown) =>
        toast.error(error instanceof Error && error.message ? error.message : copy.actionFailed)
    )
  }

  const ownerWorktree = repo.origin === 'owner' ? (repo.scope?.worktree ?? null) : null
  const removeFromParent = ownerWorktree
    ? () => {
        if (gateRef.current.writable) {
          void unnestWorktrees([ownerWorktree], useAppStore.getState().updateWorktreeLineage)
        }
      }
    : null

  return {
    busy: pending || remoteBusy,
    /** The write gate as of now, for writes that run outside this hook (the shared sync action). */
    writable: () => gateRef.current.writable,
    remote,
    undoCommit,
    abortOperation,
    createBranch,
    renameBranch,
    addRemote,
    stash,
    applyLatestStash,
    createTag,
    exclude,
    reveal,
    copyPath,
    removeFromParent
  }
}

export type RepositoryActions = ReturnType<typeof useRepositoryActions>
