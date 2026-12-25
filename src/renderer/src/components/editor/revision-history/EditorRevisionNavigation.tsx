import { FileUser, StepBack, StepForward } from 'lucide-react'
import { toast } from 'sonner'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import type { OpenFile } from '@/store/slices/editor/types/open-file'
import { translate } from '@/i18n/i18n'
import { useTranslate } from '@/i18n/use-translate'
import { useRuntimeGitCapability } from '../git-actions/use-runtime-git-capability'
import { useFileHistoryOptions } from '@/components/right-sidebar/source-control/scm/views/file-history/file-history-options'
import {
  GIT_BLAME_REVISION_RUNTIME_CAPABILITY,
  GIT_HISTORY_COMMIT_REFS_RUNTIME_CAPABILITY,
  GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY
} from '../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { GIT_BLAME_CAPABILITY } from '../../../../../shared/source-control/runtime/git-graph-capabilities'
import { EditorOpenChangesButton, openEntryChanges } from '../git-actions/EditorHeaderGitActions'
import { findOpenChangesEntry } from '../git-actions/editor-git-entry-route'
import { useOpenChangesTarget } from '../git-actions/use-open-changes-target'
import type { GitBlameTarget } from '../blame/git-blame-target'
import { toggleFileBlame, useFileBlameAnnotated } from '../blame/git-file-blame-toggle'
import { findLatestRevision, openFileRevisionChanges } from './file-revision-navigation'
import { revisionOpenOptions } from './revision-navigation-context'
import { RevisionHeaderButton, useUpdateHostReason } from './revision-header-button'
import {
  allCapabilities,
  useDiffTabRevisionNeighbors,
  type NoRevisionReason,
  type RevisionStep
} from './use-diff-tab-revision-neighbors'

function openFailed(error: unknown): void {
  toast.error(
    (error instanceof Error && error.message) ||
      translate('editor.revisionHistory.openFailed', 'Failed to open the revision changes')
  )
}

/** GitLens diffWithPrevious / diffWithNext on a single-file commit or uncommitted diff. */
export function EditorDiffRevisionControls({
  file,
  viewStateId
}: {
  file: OpenFile
  viewStateId: string
}): React.JSX.Element | null {
  const t = useTranslate()
  const { git, previous, next } = useDiffTabRevisionNeighbors(file)
  const previousLabel = t('editor.revisionHistory.previous', 'Open Changes with Previous Revision')
  const nextLabel = t('editor.revisionHistory.next', 'Open Changes with Next Revision')
  const updateReason = useUpdateHostReason(git)
  const worktreeId = git?.worktreeId
  if (!git || !worktreeId) {
    return null
  }
  const open = (step: RevisionStep): void => {
    const state = useAppStore.getState()
    const options = revisionOpenOptions(state, git, file, viewStateId, true)
    if (step.kind === 'entry') {
      openEntryChanges(state, worktreeId, git.worktreePath, step.entry, options)
    } else if (step.kind === 'commit') {
      openFileRevisionChanges(git, step.revision, options).catch(openFailed)
    }
  }
  const reasonText = (label: string, reason: NoRevisionReason, end: string): string =>
    reason === 'update'
      ? updateReason(label)
      : reason === 'limit'
        ? t(
            'editor.revisionHistory.historyLimit',
            "Can't tell: the file's history is too long to search"
          )
        : reason === 'offBranch'
          ? t(
              'editor.revisionHistory.notOnBranch',
              "This commit isn't in the current branch's history"
            )
          : reason === 'failed'
            ? t('editor.revisionHistory.historyFailed', "Couldn't read the file's history")
            : end
  const button = (step: RevisionStep, label: string, end: string, icon: React.ReactNode) => (
    <RevisionHeaderButton
      label={label}
      disabled={step.kind === 'pending'}
      disabledReason={step.kind === 'none' ? reasonText(label, step.reason, end) : undefined}
      onClick={() => open(step)}
    >
      {icon}
    </RevisionHeaderButton>
  )
  return (
    <>
      {button(
        previous,
        previousLabel,
        t('editor.revisionHistory.noPrevious', 'No previous revision'),
        <StepBack size={14} />
      )}
      {next
        ? button(
            next,
            nextLabel,
            t('editor.revisionHistory.noNext', 'No next revision'),
            <StepForward size={14} />
          )
        : null}
    </>
  )
}

/**
 * GitLens diffWithPrevious on an editor: the file's uncommitted changes when it has any, otherwise
 * the change of the newest commit that touched it (at the shown revision for a revision tab).
 */
function EditorPreviousRevisionButton({
  file,
  viewStateId,
  target
}: {
  file: OpenFile
  viewStateId: string
  target: GitBlameTarget | null
}): React.JSX.Element | null {
  const t = useTranslate()
  const git = target?.git ?? null
  const worktreeId = git?.worktreeId
  const revision = target?.revision
  const { follow } = useFileHistoryOptions()
  const filters = useRuntimeGitCapability(
    git?.target ?? null,
    GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY
  )
  const commitRefs = useRuntimeGitCapability(
    git?.target ?? null,
    GIT_HISTORY_COMMIT_REFS_RUNTIME_CAPABILITY
  )
  const entry = useAppStoreKey('gitStatusByWorktree', (gitStatusByWorktree) =>
    worktreeId && target && !revision
      ? findOpenChangesEntry(gitStatusByWorktree[worktreeId], target.relativePath)
      : null
  )
  // Opening uncommitted changes reads no history; a revision's history starts at its OID.
  const supported = entry ? true : revision ? allCapabilities(filters, commitRefs) : filters
  const label = t('editor.revisionHistory.previous', 'Open Changes with Previous Revision')
  const updateReason = useUpdateHostReason(git)
  if (!git || !worktreeId || !target) {
    return null
  }
  const open = async (): Promise<void> => {
    const state = useAppStore.getState()
    const options = revisionOpenOptions(state, git, file, viewStateId)
    if (entry) {
      openEntryChanges(state, worktreeId, git.worktreePath, entry, options)
      return
    }
    const { value: latest } = await findLatestRevision(git, target.relativePath, revision, follow)
    if (!latest) {
      toast.info(t('editor.revisionHistory.noPrevious', 'No previous revision'))
      return
    }
    await openFileRevisionChanges(git, latest, options)
  }
  return (
    <RevisionHeaderButton
      label={label}
      disabled={supported === null}
      disabledReason={supported === false ? updateReason(label) : undefined}
      onClick={() => open().catch(openFailed)}
    >
      <StepBack size={14} />
    </RevisionHeaderButton>
  )
}

/** GitLens toggleFileBlame: whole-file blame beside the line numbers of this file's editors. */
function EditorFileBlameToggle({
  fileId,
  target
}: {
  fileId: string
  target: GitBlameTarget
}): React.JSX.Element {
  const t = useTranslate()
  const annotated = useFileBlameAnnotated(fileId)
  const supported = useRuntimeGitCapability(
    target.git.target,
    target.revision ? GIT_BLAME_REVISION_RUNTIME_CAPABILITY : GIT_BLAME_CAPABILITY
  )
  const label = t('editor.revisionHistory.toggleFileBlame', 'Toggle File Blame')
  const updateReason = useUpdateHostReason(target.git)
  return (
    <RevisionHeaderButton
      label={label}
      pressed={annotated}
      disabled={supported === null}
      disabledReason={supported === false ? updateReason(label) : undefined}
      onClick={() => toggleFileBlame(fileId)}
    >
      <FileUser size={14} />
    </RevisionHeaderButton>
  )
}

/** The text editor's Git title actions: Open Changes, previous revision, and file blame. */
export function EditorEditGitActions({
  file,
  viewStateId,
  sourceView
}: {
  file: OpenFile
  viewStateId: string
  /** Monaco shows the file's source, so file blame has lines to annotate. */
  sourceView: boolean
}): React.JSX.Element {
  const target = useOpenChangesTarget(file)
  return (
    <>
      {file.gitRevision ? null : (
        <EditorOpenChangesButton file={file} viewStateId={viewStateId} target={target} />
      )}
      <EditorPreviousRevisionButton file={file} viewStateId={viewStateId} target={target} />
      {target && sourceView ? <EditorFileBlameToggle fileId={file.id} target={target} /> : null}
    </>
  )
}
