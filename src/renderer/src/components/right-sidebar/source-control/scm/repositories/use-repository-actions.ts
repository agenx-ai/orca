import { useEffect, useRef, useState } from 'react'
import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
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
import type { GitStashEntry } from '../../../../../../../shared/git/stash/git-stash'
import { unnestWorktrees } from '../../../../sidebar/workspace-actions/parenting/worktree-unnest'
import { branchSwitchBlocker } from '../../branches/branch-switch-blocker'
import { requireScmRepoHeadMovable } from '../repos/scm-repo-head-move-blocker'
import { requireScmRepoSwitchable } from '../repos/scm-repo-switch-blocker'
import type { ScmRepo, ScmRepoSummary } from '../repos/scm-repo-types'
import { useScmWriteGate } from '../repos/scm-write-gate'
import type { ScmFolderRoot } from '../repos/use-scm-folder-root'
import { markScmViewWrite } from '../views/use-scm-view-write'
import {
  askRepositoryFields,
  readUndoPushedPrompt,
  repositoryActionCopy,
  runRepositoryWrite,
  type RepositoryRemoteAction,
  type WriteOutcome
} from './repository-action-prompts'

/** Runs the existing fetch, pull or push for this checkout and its configured destination. */
export function runRepositoryRemoteAction(
  repo: ScmRepo,
  kind: RepositoryRemoteAction
): Promise<void> {
  const store = useAppStore.getState()
  const { worktreeId, worktreePath, executionHostId, connectionId, target } = repo
  const pushTarget = worktreeCopyPushTarget(store, worktreeId, executionHostId)
  const id = connectionId ?? undefined
  const options = { runtimeTarget: target }
  if (kind === 'fetch') {
    return store.fetchBranch(worktreeId, worktreePath, id, pushTarget, options)
  }
  if (kind === 'pull') {
    return store.pullBranch(worktreeId, worktreePath, id, pushTarget, options)
  }
  return store.pushBranch(worktreeId, worktreePath, false, id, pushTarget, options)
}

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
  const remoteBusy = useAppStoreKey('remoteOperations', (remoteOperations) =>
    remoteOperations.some((operation) => operation.worktreeId === repo.worktreeId)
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
        markScmViewWrite(repo.worktreeId)
        void refreshRepo(repo.key)
      }
    })
  }

  const pushTargetNow = () =>
    worktreeCopyPushTarget(useAppStore.getState(), repo.worktreeId, repo.executionHostId)

  // Store actions report failures and publish the shared sync status.
  const remote = (kind: RepositoryRemoteAction): Promise<void> =>
    write(() => runRepositoryRemoteAction(repo, kind).then(() => ({ message: null })), true)

  const undoCommit = async (summary: ScmRepoSummary): Promise<void> => {
    const head = summary.head
    if (!head || head === UNBORN_HEAD) {
      return
    }
    // Undoing a commit the upstream may already have rewrites shared history on the next push.
    const pushed = await readUndoPushedPrompt(t, repo, pushTargetNow())
    const undoConfirm = { confirmLabel: copy.undoCommit, confirmVariant: 'destructive' as const }
    if (pushed && !(await confirm({ ...pushed, ...undoConfirm }))) {
      return
    }
    await write(async (context) => {
      // The views' Undo rules, on a status read made now: the menu and prompt rendered earlier.
      await requireScmRepoHeadMovable(t, repo)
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
    const blocker = branchSwitchBlocker(t, {
      agentWorking: selectWorktreeAgentActivitySummary(useAppStore.getState(), repo.worktreeId)
        .hasLiveWorking,
      statusKnown: summary.statusKnown,
      readError: summary.readError,
      operation: summary.operation,
      changedCount: 0
    })
    if (blocker) {
      toast.error(blocker)
      return
    }
    const name = await branchName(copy.createBranch, copy.create)
    if (name) {
      await write(async (context) => {
        // The prompt stayed open meanwhile: check again on a fresh status read before HEAD moves.
        await requireScmRepoSwitchable(t, repo, true)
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

  const stash = async (includeUntracked: boolean, staged = false): Promise<void> => {
    const values = await askRepositoryFields(confirm, {
      title: staged ? copy.stashStaged : includeUntracked ? copy.stashIncludeUntracked : copy.stash,
      confirmLabel: copy.stashConfirm,
      inputs: [{ id: 'message', label: copy.stashMessage }]
    })
    if (values) {
      const message = values.message.trim()
      await write(async (context) => {
        await createRuntimeGitStash(context, {
          ...(message ? { message } : {}),
          ...(staged ? { staged: true } : { includeUntracked })
        })
        return { message: copy.stashCreated }
      })
    }
  }

  // By commit id: another writer may have pushed a stash since the menu read the newest one.
  const applyLatestStash = (latest: GitStashEntry, pop: boolean): Promise<void> =>
    write(async (context) => {
      const { stashKept } = await applyRuntimeGitStash(context, latest.index, pop, latest.commit)
      const message = pop ? copy.stashPopped : copy.stashApplied
      return { message, ...(stashKept ? { warning: copy.stashKept } : {}) }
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
    removeFromParent,
    /** Runs one write through this row's gate and busy state, then refreshes the repository. */
    write
  }
}

export type RepositoryActions = ReturnType<typeof useRepositoryActions>
