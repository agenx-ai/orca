import React from 'react'
import { ArrowDownToLine, Cloud, GitBranch, Loader2 } from 'lucide-react'
import { ContextMenu, ContextMenuTrigger } from '@/components/ui/context-menu'
import { formatUiCoarseRelativeTime } from '@/i18n/relative-time-format'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { useNow } from '@/lib/window-activity/use-now'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { useScmWriteGate } from '../../repos/scm-write-gate'
import type { CommitNodeActions } from '../commits/commit-node-menu'
import { BranchInlineActions } from '../branches/branch-inline-actions'
import { ScmViewRefCommits } from '../scm-view-ref-commits'
import { ScmViewRowAction } from '../scm-view-row-action'
import { SCM_VIEW_INDENT_PX, ScmViewTreeRow } from '../scm-view-tree-row'
import type { ScmViewBranches } from '../use-scm-view-branches'
import { RemoteBranchNodeMenu, RemoteNodeMenu, type RemoteNodeActions } from './remote-node-menu'
import { remoteTrackingSourceBranch, type RemoteBranchGroup } from './remote-tree'
import { useRemoteBranchTimes } from './use-remote-branch-times'

const TIME_TICK_MS = 60_000

/** One remote: name and URL; expands to its branches, each with its latest commit time. */
export function RemoteNode({
  group,
  depth,
  expanded,
  fetching,
  active,
  context,
  repo,
  branches,
  commitActions,
  actions,
  onToggle
}: {
  group: RemoteBranchGroup
  depth: number
  expanded: boolean
  fetching: boolean
  /** The pane is open; folded panes read nothing. */
  active: boolean
  context: RuntimeGitContext | null
  repo: ScmRepo
  branches: ScmViewBranches
  commitActions: CommitNodeActions
  actions: RemoteNodeActions
  onToggle: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const gate = useScmWriteGate()
  const now = useNow(TIME_TICK_MS)
  const { remote } = group
  const times = useRemoteBranchTimes(context, group.branches, expanded && active)
  const url = remote.fetchUrl ?? remote.pushUrl ?? ''
  return (
    <>
      <ContextMenu>
        <ContextMenuTrigger asChild>
          <ScmViewTreeRow
            nodeId={`remote:${remote.name}`}
            data-testid="folder-remote-row"
            data-remote={remote.name}
            depth={depth}
            expanded={expanded}
            icon={<Cloud className="size-3.5 text-muted-foreground" />}
            label={remote.name}
            description={
              fetching ? t('sourceControl.views.remotes.fetching', 'Fetching…') : url || undefined
            }
            tooltip={[
              remote.name,
              remote.fetchUrl,
              remote.pushUrl !== remote.fetchUrl ? remote.pushUrl : null
            ]
              .filter(Boolean)
              .join('\n')}
            onActivate={onToggle}
            actions={
              fetching ? (
                <Loader2 className="mr-1 size-3 animate-spin text-muted-foreground" />
              ) : (
                <ScmViewRowAction
                  data-testid="scm-remote-fetch"
                  data-remote={remote.name}
                  label={t('sourceControl.views.remotes.fetch', 'Fetch')}
                  blockedReason={gate.reason}
                  disabled={actions.busy}
                  onClick={() => actions.fetch(remote)}
                >
                  <ArrowDownToLine className="size-3" />
                </ScmViewRowAction>
              )
            }
          />
        </ContextMenuTrigger>
        <RemoteNodeMenu remote={remote} repo={repo} actions={actions} />
      </ContextMenu>
      {expanded && group.branches.length === 0 ? (
        <div
          className="py-1 pr-3 text-xs text-muted-foreground"
          style={{ paddingLeft: 24 + (depth + 1) * SCM_VIEW_INDENT_PX }}
        >
          {t('sourceControl.views.remotes.noBranches', 'No remote branches')}
        </div>
      ) : null}
      {expanded
        ? group.branches.map(({ ref, shortName }) => {
            const open = branches.expanded.has(ref.id)
            const branchName = remoteTrackingSourceBranch(ref.id, remote.fetchRefspecs)
            const page = branches.commits[ref.id]
            // Tips outside the shared page get their time once the branch's own page loaded.
            const time =
              times.get(ref.id) ??
              (page?.status === 'ready' ? page.result.items[0]?.timestamp : undefined)
            return (
              <React.Fragment key={ref.id}>
                <ContextMenu>
                  <ContextMenuTrigger asChild>
                    <ScmViewTreeRow
                      nodeId={ref.id}
                      data-testid="scm-remote-branch-row"
                      data-branch={ref.name}
                      depth={depth + 1}
                      expanded={open}
                      icon={<GitBranch className="size-3.5 text-muted-foreground" />}
                      label={shortName}
                      description={
                        time === undefined
                          ? undefined
                          : formatUiCoarseRelativeTime(time - now, intlLocale)
                      }
                      tooltip={ref.name}
                      onActivate={() => branches.toggleBranch(ref)}
                      actions={
                        <BranchInlineActions
                          branch={ref}
                          repo={repo}
                          source={{
                            kind: 'remote',
                            remote,
                            branchName,
                            busy: actions.busy,
                            fetch: (name) => actions.fetchBranch(remote.name, name)
                          }}
                        />
                      }
                    />
                  </ContextMenuTrigger>
                  <RemoteBranchNodeMenu
                    remote={remote.name}
                    branch={branchName}
                    repo={repo}
                    actions={actions}
                  />
                </ContextMenu>
                {open ? (
                  <ScmViewRefCommits
                    state={page}
                    listId={ref.id}
                    repo={repo}
                    actions={commitActions}
                    depth={depth + 2}
                    onLoadMore={() => branches.loadMore(ref)}
                  />
                ) : null}
              </React.Fragment>
            )
          })
        : null}
    </>
  )
}
