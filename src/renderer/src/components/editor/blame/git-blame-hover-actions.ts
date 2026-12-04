import { toast } from 'sonner'
import { translate } from '@/i18n/i18n'
import { getRelativePathInsideRoot, joinPath } from '@/lib/path'
import { useAppStore } from '@/store/index'
import { listingHost } from '@/lib/source-control/ref-working-tree/open-ref-working-tree-diff'
import { copyCommitText } from '@/lib/source-control/git-commit-text-copy'
import {
  gitRemoteCommitOpenFailureMessage,
  openGitRemoteCommitPage
} from '@/lib/source-control/git-remote-commit-open'
import {
  gitGraphUpdateMessage,
  probeGitGraphSupport
} from '@/lib/source-control/graph/git-graph-tab'
import { getRuntimeGitCommitCompare } from '@/runtime/source-control/git/runtime-git-diff-client'
import { getRuntimeGitRemoteCommitUrl } from '@/runtime/source-control/git/runtime-git-working-tree-client'
import { openGitGraphCommit } from '@/components/editor/git-graph/git-graph-tab-controllers'
import { detectLanguage } from '../../../../../shared/editor-language/editor-language-detect'
import { openFileById } from './git-blame-target'
import {
  getGitBlameHoverEntry,
  loadGitBlameCommit,
  type GitBlameHoverEntry
} from './git-blame-hover-data'
import {
  GIT_BLAME_HOVER_COMMANDS,
  parseGitBlameCommandArgs,
  type GitBlameHoverCommand
} from './git-blame-hover-markdown'

/** The hovered editor's file and pane, read at click so the diff opens beside it. */
function originOf({ data }: GitBlameHoverEntry) {
  const state = useAppStore.getState()
  const file = openFileById(state.openFiles, data.fileId)
  const placementWorkspaceId = file?.worktreeId ?? data.target.git.worktreeId ?? undefined
  const targetGroupId =
    placementWorkspaceId && data.viewStateId
      ? state.unifiedTabsByWorktree?.[placementWorkspaceId]?.find(
          (tab) => tab.id === data.viewStateId
        )?.groupId
      : undefined
  return {
    file,
    placement: { ...listingHost(data.target.git), placementWorkspaceId, targetGroupId }
  }
}

/** Only the diff in `view` takes this line, once, over its remembered scroll. */
function revealInDiff(
  view: { fileId: string; viewStateId: string | undefined },
  filePath: string,
  line: number
): void {
  useAppStore.getState().setPendingEditorReveal({
    filePath,
    fileId: view.fileId,
    viewStateId: view.viewStateId,
    line,
    column: 1,
    matchLength: 0,
    inDiff: true
  })
}

async function openChanges(entry: GitBlameHoverEntry): Promise<void> {
  const { line, target, viewStateId } = entry.data
  const { git, relativePath } = target
  const worktreeId = git.worktreeId
  if (!worktreeId) {
    return
  }
  const { file, placement } = originOf(entry)
  if (line.kind === 'uncommitted') {
    // The editor's Changes view diffs HEAD against this very buffer, so the line needs no mapping.
    if (file) {
      useAppStore.getState().setEditorViewMode(file.id, 'changes')
      revealInDiff({ fileId: file.id, viewStateId }, file.filePath, entry.lineNumber)
    }
    return
  }
  const { commit, origin } = line
  if (origin) {
    // The same revisions the line diff compares: blame's previous revision, or none for an addition.
    const { previous, originalPath } = origin
    const oldPath = previous && previous.path !== originalPath ? previous.path : undefined
    const item = await loadGitBlameCommit(git, commit.oid)
    const opened = useAppStore.getState().openCommitDiff(
      worktreeId,
      git.worktreePath,
      {
        path: originalPath,
        status: previous ? (oldPath ? 'renamed' : 'modified') : 'added',
        ...(oldPath ? { oldPath } : {})
      },
      {
        commitOid: commit.oid,
        parentOid: previous?.oid ?? null,
        compareRef: commit.oid.slice(0, 7),
        baseRef: previous ? previous.oid.slice(0, 7) : 'empty tree',
        subject: commit.summary,
        message: item?.message
      },
      detectLanguage(originalPath),
      placement
    )
    if (opened) {
      revealInDiff(opened, joinPath(git.worktreePath, originalPath), origin.originalLine)
    }
    return
  }
  // Older hosts send no line origin: show the commit's first-parent diff at its first change.
  const [compare, item] = await Promise.all([
    getRuntimeGitCommitCompare(git, commit.oid),
    loadGitBlameCommit(git, commit.oid)
  ])
  const change = compare.entries.find((candidate) => candidate.path === relativePath)
  if (compare.summary.status !== 'ready' || !change) {
    throw new Error(compare.summary.errorMessage)
  }
  const { commitOid, parentOid, compareRef, baseRef } = compare.summary
  useAppStore.getState().openCommitDiff(
    worktreeId,
    git.worktreePath,
    change,
    {
      commitOid,
      parentOid,
      compareRef,
      baseRef,
      subject: commit.summary,
      message: item?.message
    },
    detectLanguage(change.path),
    placement
  )
}

/** GitLens "Open Blame Prior to this Change": the file as it was before the commit, at the line. */
export function openBlamePrior(entry: GitBlameHoverEntry): void {
  const { line, target } = entry.data
  const origin = line.kind === 'commit' ? line.origin : undefined
  const { file, placement } = originOf(entry)
  if (!origin?.previous || !file || !target.git.worktreeId) {
    return
  }
  const { previous } = origin
  const { git } = target
  const filePath = joinPath(git.worktreePath, previous.path)
  const root = file.filePath.slice(0, file.filePath.length - file.relativePath.length - 1)
  const opened = useAppStore
    .getState()
    .openFileRevision(
      file.worktreeId,
      filePath,
      getRelativePathInsideRoot(filePath, root) ?? previous.path,
      { oid: previous.oid, path: previous.path, git },
      detectLanguage(previous.path),
      placement
    )
  if (opened) {
    useAppStore.getState().setPendingEditorReveal({
      filePath,
      fileId: opened.fileId,
      viewStateId: opened.viewStateId,
      line: origin.originalLine,
      column: 1,
      matchLength: 0
    })
  }
}

async function showCommit(entry: GitBlameHoverEntry, oid: string): Promise<void> {
  const worktreeId = entry.data.target.git.worktreeId
  if (!worktreeId) {
    return
  }
  const { executionHostId } = listingHost(entry.data.target.git)
  if ((await probeGitGraphSupport(worktreeId, executionHostId)) === false) {
    toast.error(gitGraphUpdateMessage(worktreeId, translate, executionHostId))
    return
  }
  await openGitGraphCommit(worktreeId, executionHostId, oid)
}

async function openRemote(entry: GitBlameHoverEntry, oid: string): Promise<void> {
  // Resolve against the remote as it is now; the hover's link may predate a remote change.
  const url = await getRuntimeGitRemoteCommitUrl(entry.data.target.git, { sha: oid })
  const workspaceId = originOf(entry).placement.placementWorkspaceId
  if (url && workspaceId) {
    await openGitRemoteCommitPage(workspaceId, url)
  }
}

/** Runs a hover link; arguments come from rendered Markdown, so anything unexpected is ignored. */
export function runGitBlameHoverCommand(command: GitBlameHoverCommand, value: unknown): void {
  const args = parseGitBlameCommandArgs(value)
  const entry = args && getGitBlameHoverEntry(args.entry)
  if (!entry) {
    return
  }
  const { line } = entry.data
  if (command === GIT_BLAME_HOVER_COMMANDS.openBlamePrior) {
    try {
      openBlamePrior(entry)
    } catch (error) {
      toast.error(
        (error instanceof Error && error.message) ||
          translate('editor.gitBlame.hover.openBlamePriorFailed', 'Failed to open the revision')
      )
    }
    return
  }
  if (command === GIT_BLAME_HOVER_COMMANDS.openChanges) {
    openChanges(entry).catch((error: unknown) => {
      toast.error(
        (error instanceof Error && error.message) ||
          translate('editor.gitBlame.openCommitFailed', 'Failed to load commit diff')
      )
    })
    return
  }
  const oid =
    line.kind !== 'commit'
      ? undefined
      : args.revision === 'previous'
        ? entry.previousOid
        : line.commit.oid
  if (!oid) {
    return
  }
  if (command === GIT_BLAME_HOVER_COMMANDS.copySha) {
    void copyCommitText(
      oid,
      translate('auto.components.right.sidebar.SourceControl.d172a4f068', 'Commit hash')
    )
    return
  }
  const run =
    command === GIT_BLAME_HOVER_COMMANDS.openRemote
      ? openRemote(entry, oid)
      : showCommit(entry, oid)
  run.catch((error: unknown) => {
    toast.error(
      command === GIT_BLAME_HOVER_COMMANDS.openRemote
        ? gitRemoteCommitOpenFailureMessage(error)
        : translate('editor.gitBlame.hover.commandFailed', 'Failed to open the commit')
    )
  })
}
