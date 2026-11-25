import React, { useMemo, useState } from 'react'
import { File, Pin } from 'lucide-react'
import { useAppStore } from '@/store/index'
import { useTranslate } from '@/i18n/use-translate'
import { basename } from '@/lib/path'
import { GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY } from '../../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { useRuntimeTargetCapability } from '../../../folder/use-runtime-target-capability'
import { useGitHistoryCommitActions } from '../../../sync/use-git-history-commit-actions'
import { useGitHistoryCommitFiles } from '../../../sync/use-git-history-commit-files'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { CommitNode } from '../commits/commit-node'
import { useCommitsHistory } from '../commits/use-commits-history'
import type { ScmViewFileContentProps } from '../scm-view-registry'
import { ScmViewRepoScope } from '../scm-view-repo-scope'
import { SCM_VIEW_INDENT_PX, ScmViewTreeRow } from '../scm-view-tree-row'
import { useScmViewRowOpening } from '../use-scm-view-row-opening'
import { useFileHistoryOptions } from './file-history-options'
import { findFileHistoryRepo, type FileHistoryFile } from './file-history-repo'
import { markFileHistoryOpenedDiff, useFileHistoryEditorFile } from './use-file-history-editor-file'

function Note({
  text,
  depth = 0,
  tone = 'text-muted-foreground'
}: {
  text: string
  depth?: number
  tone?: string
}): React.JSX.Element {
  return (
    <div
      data-testid="scm-file-history-note"
      className={`py-1 pr-3 text-xs ${tone}`}
      style={{ paddingLeft: depth > 0 ? 24 + depth * SCM_VIEW_INDENT_PX : 16 }}
    >
      {text}
    </div>
  )
}

type TreeProps = {
  repo: ScmRepo
  file: FileHistoryFile
  relativePath: string
  follow: boolean
  pinned: boolean
  refreshRevision: number
}

/** The file, then the commits touching it (expanding to their files) and Load more. */
function FileHistoryTree({
  repo,
  file,
  relativePath,
  follow,
  pinned,
  refreshRevision
}: TreeProps): React.JSX.Element {
  const t = useTranslate()
  const filter = useMemo(() => ({ path: relativePath, follow }), [relativePath, follow])
  const history = useCommitsHistory(repo, refreshRevision, filter)
  const [expanded, setExpanded] = useState(true)
  const { resolveSplitTargetGroupId } = useScmViewRowOpening(repo)
  const commitActions = useGitHistoryCommitActions({
    activeWorktreeId: repo.worktreeId,
    worktreePath: repo.worktreePath,
    activeRepoTarget: repo.target,
    ownerConnectionId: repo.connectionId,
    resolveSplitTargetGroupId
  })
  // A file's diff opened from here comes to the front; following the editor, the view stays on `file`.
  const actions: typeof commitActions = {
    ...commitActions,
    openCommitFile: (item, entry, event) => {
      const before = useAppStore.getState().activeFileId
      commitActions.openCommitFile(item, entry, event)
      const opened = useAppStore.getState().activeFileId
      if (!pinned && opened && opened !== before) {
        markFileHistoryOpenedDiff(opened, file)
      }
    }
  }
  const { result } = history
  const commitFiles = useGitHistoryCommitFiles(result, actions.loadCommitFiles)

  const body = (): React.ReactNode => {
    if (!result) {
      return history.error ? (
        <Note text={history.error} depth={1} tone="text-destructive" />
      ) : (
        <Note text={t('sourceControl.views.loading', 'Loading…')} depth={1} />
      )
    }
    return (
      <>
        {history.error ? <Note text={history.error} depth={1} tone="text-destructive" /> : null}
        {result.items.length === 0 ? (
          <Note
            text={t('sourceControl.views.fileHistory.noCommits', 'No commits found for this file')}
            depth={1}
          />
        ) : null}
        {result.items.map((item) => (
          <CommitNode
            key={item.id}
            item={item}
            depth={1}
            // Path-limited history cannot tell which commits the upstream lacks.
            unpushed={false}
            expanded={commitFiles.expanded.has(item.id)}
            files={commitFiles.filesByCommit[item.id]}
            loadedAt={history.loadedAt}
            repo={repo}
            actions={actions}
            // File history is read from HEAD.
            inHeadHistory
            onToggle={() => commitFiles.handleToggleExpand(item)}
          />
        ))}
        {result.hasMore ? (
          <ScmViewTreeRow
            data-testid="scm-file-history-load-more"
            depth={1}
            label={
              <span className="text-muted-foreground">
                {history.loadingMore
                  ? t('sourceControl.views.loading', 'Loading…')
                  : t('sourceControl.views.loadMore', 'Load more')}
              </span>
            }
            onActivate={history.loadMore}
          />
        ) : null}
      </>
    )
  }

  return (
    <div data-testid="scm-file-history-view" aria-busy={history.loading || undefined}>
      <ScmViewTreeRow
        data-testid="scm-file-history-file"
        data-pinned={pinned ? 'true' : undefined}
        depth={0}
        expanded={expanded}
        icon={
          pinned ? (
            <Pin className="size-3.5 text-muted-foreground" />
          ) : (
            <File className="size-3.5 text-muted-foreground" />
          )
        }
        label={relativePath}
        description={repo.name}
        tooltip={file.filePath}
        onActivate={() => setExpanded(!expanded)}
      />
      {expanded ? body() : null}
    </div>
  )
}

/** Hosts that strip `path` would answer with the whole history; ask to update them instead. */
function FileHistoryRepoContent(props: TreeProps): React.JSX.Element {
  const t = useTranslate()
  const { repo, relativePath, follow } = props
  const supported = useRuntimeTargetCapability(repo.target, GIT_HISTORY_FILTERS_RUNTIME_CAPABILITY)
  const environmentId = repo.target?.kind === 'environment' ? repo.target.environmentId : null
  const hostName = useAppStore((state) =>
    environmentId
      ? (state.runtimeEnvironments?.find((entry) => entry.id === environmentId)?.name ??
        environmentId)
      : null
  )
  if (supported === false) {
    return (
      <Note
        text={t('sourceControl.views.updateHost', 'Update Orca on {{host}} to use {{view}}', {
          host: hostName ?? repo.hostLabel ?? repo.name,
          view: t('sourceControl.views.fileHistory.title', 'File History')
        })}
      />
    )
  }
  // Keyed so another file or rename mode starts with fresh history and expansion.
  return <FileHistoryTree key={`${relativePath}\0${follow}`} {...props} />
}

/**
 * File History: the editor's file (or the pinned one) in the innermost repository containing it,
 * on that repository's host. Rendered once, without repository groups.
 */
export function FileHistoryView({
  repos,
  refreshRevision
}: ScmViewFileContentProps): React.JSX.Element {
  const t = useTranslate()
  const options = useFileHistoryOptions()
  const editorFile = useFileHistoryEditorFile()
  const file = options.pinned ?? editorFile
  const match = useMemo(() => (file ? findFileHistoryRepo(repos, file) : null), [repos, file])

  if (!file) {
    return (
      <Note text={t('sourceControl.views.fileHistory.noFile', 'Open a file to see its history')} />
    )
  }
  if (match === 'ambiguous') {
    return (
      <Note
        text={t(
          'sourceControl.views.fileHistory.ambiguousHost',
          'Repositories on several hosts contain {{file}}, and its tab does not say which one it is from',
          { file: basename(file.filePath) }
        )}
      />
    )
  }
  if (!match) {
    return (
      <Note
        text={t(
          'sourceControl.views.fileHistory.notInRepository',
          '{{file}} is not in a repository',
          {
            file: basename(file.filePath)
          }
        )}
      />
    )
  }
  return (
    <ScmViewRepoScope key={match.repo.key} repo={match.repo}>
      <FileHistoryRepoContent
        repo={match.repo}
        file={file}
        relativePath={match.relativePath}
        follow={options.follow}
        pinned={options.pinned !== null}
        refreshRevision={refreshRevision}
      />
    </ScmViewRepoScope>
  )
}
