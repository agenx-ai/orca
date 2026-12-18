import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { joinPath } from '@/lib/path'
import { useTranslate } from '@/i18n/use-translate'
import { useConfirmationDialog } from '@/components/dismiss/confirmation/confirmation-dialog-context'
import { workingFileOwner } from '@/components/editor/panel/editor-working-file-owner'
import { listingHost } from '@/lib/source-control/ref-working-tree/open-ref-working-tree-diff'
import { formatClipboardFilePath } from '@/lib/clipboard/clipboard-file-path'
import { getLocalPathOpenOwnerForRoute } from '@/lib/files/os-open/local-path-open-guard'
import { detectLanguage } from '../../../../../../../../shared/editor-language/editor-language-detect'
import {
  GIT_BLAME_REVISION_RUNTIME_CAPABILITY,
  GIT_REF_WORKING_TREE_COMPARE_RUNTIME_CAPABILITY
} from '../../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { useRuntimeTargetCapability } from '../../../folder/use-runtime-target-capability'
import { useSourceControlScope } from '../../../panel/worktree-scope'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { scmRepoGitContext } from '../scm-view-repo-git'
import { scmViewErrorMessage } from '../scm-view-write-outcomes'
import { restoreCommitFile } from './commit-file-restore'

/**
 * The commit (or stash commit) a file row belongs to; `label` names it in tab titles. `parentOid`
 * (its first parent) holds a file the commit deleted.
 */
export type CommitFileRevision = { oid: string; label: string; parentOid?: string }

type CommitFile = { path: string }

/**
 * Where the file exists: the commit itself, or for a file it deleted the version before (GitLens
 * opens the previous revision); null for a deletion without a parent to read.
 */
export function presentFileRevision(
  revision: CommitFileRevision,
  file: { status: string }
): CommitFileRevision | null {
  if (file.status !== 'deleted') {
    return revision
  }
  return revision.parentOid ? { oid: revision.parentOid, label: `${revision.label}^` } : null
}

export type CommitFileActions = {
  /** Why the file cannot open at a revision on this host; null when it can. */
  revisionBlocked: string | null
  /** Why the revision cannot be compared with the working file; null when it can. */
  compareBlocked: string | null
  openRevision: (revision: CommitFileRevision, file: CommitFile) => void
  openWorkingFile: (file: CommitFile) => void
  compareWithWorking: (revision: CommitFileRevision, file: CommitFile) => void
  restore: (revision: CommitFileRevision, file: CommitFile) => Promise<void>
  copyPath: (file: CommitFile) => void
  copyRelativePath: (file: CommitFile) => void
}

/** GitLens' commit file actions, on the repo's own host: revision tab, working file, compare, restore. */
export function useCommitFileActions(repo: ScmRepo): CommitFileActions {
  const t = useTranslate()
  const confirm = useConfirmationDialog()
  const scope = useSourceControlScope()
  const revisionReads = useRuntimeTargetCapability(
    repo.target,
    GIT_BLAME_REVISION_RUNTIME_CAPABILITY
  )
  const compareWorking = useRuntimeTargetCapability(
    repo.target,
    GIT_REF_WORKING_TREE_COMPARE_RUNTIME_CAPABILITY
  )
  const environmentId = repo.target?.kind === 'environment' ? repo.target.environmentId : null
  const hostName = useAppStoreKey('runtimeEnvironments', (runtimeEnvironments) =>
    environmentId ? runtimeEnvironments?.find((entry) => entry.id === environmentId)?.name : null
  )
  const upgrade = t(
    'sourceControl.views.writeUpgrade',
    'Update Orca on {{host}} to use this action.',
    {
      host: hostName ?? environmentId ?? ''
    }
  )
  // The ref ↔ working tree RPCs run on the runtime Git provider, which does not serve direct SSH.
  const directSsh =
    repo.target?.kind === 'local' && repo.connectionId
      ? t(
          'sourceControl.views.inlineActions.directSsh',
          'This action requires a paired Orca host for this repository.'
        )
      : null
  const host = repo.target ? listingHost(scmRepoGitContext(repo)) : null
  const placement = {
    placementWorkspaceId: scope?.placementWorkspaceId,
    executionHostId: host?.executionHostId,
    runtimeEnvironmentId: host?.runtimeEnvironmentId
  }
  const absolutePath = (file: CommitFile): string => joinPath(repo.worktreePath, file.path)
  const compareBlocked = directSsh ?? (compareWorking === false ? upgrade : null)

  const restore = async (revision: CommitFileRevision, file: CommitFile): Promise<void> => {
    const confirmed = await confirm({
      title: t('sourceControl.views.commitFiles.restoreTitle', 'Restore this version?'),
      description: t(
        'sourceControl.views.commitFiles.restoreDescription',
        '{{path}} in the working tree is replaced with its version at {{revision}}. Uncommitted changes to it are lost.',
        { path: file.path, revision: revision.label }
      ),
      confirmLabel: t('sourceControl.views.commitFiles.restoreConfirm', 'Restore'),
      confirmVariant: 'destructive'
    })
    if (!confirmed) {
      return
    }
    try {
      await restoreCommitFile(
        scmRepoGitContext(repo),
        revision.oid,
        file.path,
        compareBlocked === null
      )
    } catch (error) {
      toast.error(
        scmViewErrorMessage(
          error,
          t('sourceControl.views.commitFiles.restoreFailed', 'Could not restore the file.')
        )
      )
    }
  }

  return {
    revisionBlocked: revisionReads === false ? upgrade : null,
    compareBlocked,
    openRevision: (revision, file) => {
      const owner = workingFileOwner({ worktreeId: repo.worktreeId, relativePath: file.path })
      useAppStore
        .getState()
        .openFileRevision(
          owner.worktreeId,
          absolutePath(file),
          owner.relativePath,
          { oid: revision.oid, path: file.path, git: scmRepoGitContext(repo) },
          detectLanguage(file.path),
          placement
        )
    },
    openWorkingFile: (file) => {
      useAppStore.getState().openFile(
        {
          filePath: absolutePath(file),
          ...workingFileOwner({ worktreeId: repo.worktreeId, relativePath: file.path }),
          language: detectLanguage(file.path),
          mode: 'edit',
          runtimeEnvironmentId: placement.runtimeEnvironmentId
        },
        { ...placement, preview: false }
      )
    },
    compareWithWorking: (revision, file) => {
      useAppStore
        .getState()
        .openRefWorkingTreeFileDiff(
          repo.worktreeId,
          repo.worktreePath,
          { path: file.path },
          { ref: revision.oid, label: revision.label, commitOid: revision.oid },
          detectLanguage(file.path),
          { ...placement, preview: true }
        )
    },
    restore,
    copyPath: (file) =>
      void window.api.ui.writeClipboardText(
        formatClipboardFilePath(
          absolutePath(file),
          getLocalPathOpenOwnerForRoute({
            runtimeEnvironmentId: environmentId,
            connectionId: repo.connectionId
          })
        )
      ),
    copyRelativePath: (file) => void window.api.ui.writeClipboardText(file.path)
  }
}
