import { ScmInlineActionProvider, useScmInlineRemotes } from '../scm-inline-action-context'
import React, { useState } from 'react'
import { Plus } from 'lucide-react'
import { useTranslate } from '@/i18n/use-translate'
import {
  addRuntimeGitRemote,
  fastForwardRuntimeGitBranch,
  fetchRuntimeGitRemote,
  pruneRuntimeGitRemote,
  removeRuntimeGitRemote
} from '@/runtime/source-control/git/runtime-git-remote-client'
import type { GitRemoteEntry } from '../../../../../../../../shared/git/remotes/git-remote-entry'
import { GIT_REMOTES_RUNTIME_CAPABILITY } from '../../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import { FolderRemoteCreateForm } from '../../../folder/folder-remote-create-form'
import { FolderRemoteRemoveDialog } from '../../../folder/folder-remote-remove-dialog'
import { useRuntimeTargetCapability } from '../../../folder/use-runtime-target-capability'
import { useGitHistoryCommitActions } from '../../../sync/use-git-history-commit-actions'
import { useScmPaneCollapsed } from '../../panes/scm-pane-collapsed'
import type { ScmViewContentProps } from '../scm-view-registry'
import { SCM_VIEW_INDENT_PX, ScmViewTreeRow } from '../scm-view-tree-row'
import { useScmViewBranches } from '../use-scm-view-branches'
import { useScmViewRowOpening } from '../use-scm-view-row-opening'
import { useScmViewWrite } from '../use-scm-view-write'
import { useScmViewConfirm } from '../scm-view-confirm-dialog'
import { deleteRemoteBranch } from './remote-branch-delete'
import { RemoteNode } from './remote-node'
import type { RemoteNodeActions } from './remote-node-menu'
import { groupRemoteBranches } from './remote-tree'

/**
 * Remotes view for one repository: remotes (name, URL) → their branches (latest commit time) →
 * commits → files, then Add Remote. Fetch and Remove act on a remote; hosts without the remote
 * RPCs show why instead.
 */
export function RemotesView(props: ScmViewContentProps): React.JSX.Element {
  const t = useTranslate()
  const supported = useRuntimeTargetCapability(props.repo.target, GIT_REMOTES_RUNTIME_CAPABILITY)
  if (supported !== true) {
    return (
      <div
        className="py-1 pr-3 text-xs text-muted-foreground"
        style={{ paddingLeft: 24 + props.depth * SCM_VIEW_INDENT_PX }}
      >
        {supported === false
          ? t('sourceControl.views.remotes.upgrade', 'Update Orca on the host to manage remotes.')
          : t('sourceControl.views.loading', 'Loading…')}
      </div>
    )
  }
  return <RemotesTree {...props} />
}

function RemotesTree({ repo, refreshRevision, depth }: ScmViewContentProps): React.JSX.Element {
  const t = useTranslate()
  const collapsed = useScmPaneCollapsed()
  const branches = useScmViewBranches(repo, refreshRevision, 'remotes')
  const failed = t('sourceControl.views.remotes.actionFailed', 'Remote action failed.')
  const list = useScmInlineRemotes(repo, refreshRevision)
  const write = useScmViewWrite(repo)
  const dialog = useScmViewConfirm()
  const { resolveSplitTargetGroupId } = useScmViewRowOpening(repo)
  const commitActions = useGitHistoryCommitActions({
    activeWorktreeId: repo.worktreeId,
    worktreePath: repo.worktreePath,
    activeRepoTarget: repo.target,
    ownerConnectionId: repo.connectionId,
    resolveSplitTargetGroupId
  })
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const [fetching, setFetching] = useState<string | null>(null)
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [pendingRemove, setPendingRemove] = useState<GitRemoteEntry | null>(null)

  const actions: RemoteNodeActions = {
    busy: write.busy,
    fetch: (remote) => {
      if (write.busy || write.blocked !== null) {
        return
      }
      setFetching(remote.name)
      void write
        .run(
          (context) => fetchRuntimeGitRemote(context, remote.name),
          t('sourceControl.views.remotes.fetched', 'Fetched {{name}}.', { name: remote.name }),
          failed
        )
        .finally(() => setFetching(null))
    },
    fetchBranch: (remote, remoteBranch) =>
      void write.run(
        (context) => fastForwardRuntimeGitBranch(context, { remote, remoteBranch }),
        t('sourceControl.views.remotes.fetched', 'Fetched {{name}}.', {
          name: `${remote}/${remoteBranch}`
        }),
        failed
      ),
    prune: (remote) => {
      void write.run(
        (context) => pruneRuntimeGitRemote(context, remote.name),
        t('sourceControl.views.remotes.pruned', 'Pruned {{name}}.', { name: remote.name }),
        failed
      )
    },
    remove: setPendingRemove,
    deleteBranch: (remote, branch) =>
      void deleteRemoteBranch(t, write, dialog.confirm, remote, branch)
  }

  const addRemote = (): void => {
    const remoteName = name.trim()
    const remoteUrl = url.trim()
    if (!remoteName || !remoteUrl) {
      return
    }
    void write
      .run(
        (context) => addRuntimeGitRemote(context, remoteName, remoteUrl),
        t('sourceControl.views.remotes.added', 'Remote {{name}} added.', { name: remoteName }),
        failed
      )
      .then((done) => {
        if (done) {
          setCreating(false)
          setName('')
          setUrl('')
        }
      })
  }

  const removeRemote = (remote: GitRemoteEntry): void => {
    setPendingRemove(null)
    void write.run(
      (context) => removeRuntimeGitRemote(context, remote.name),
      t('sourceControl.views.remotes.removed', 'Remote {{name}} removed.', { name: remote.name }),
      failed
    )
  }

  const note = (text: string, tone = 'text-muted-foreground'): React.JSX.Element => (
    <div
      className={`py-1 pr-3 text-xs ${tone}`}
      style={{ paddingLeft: 24 + depth * SCM_VIEW_INDENT_PX }}
    >
      {text}
    </div>
  )
  let body: React.ReactNode
  if (list.data === null) {
    body = list.error
      ? note(list.error, 'text-destructive')
      : note(t('sourceControl.views.loading', 'Loading…'))
  } else {
    const groups = groupRemoteBranches(list.data, branches.data?.remote ?? [])
    body = (
      <>
        {list.error ? note(list.error, 'text-destructive') : null}
        {branches.state.status === 'error' ? note(branches.state.error, 'text-destructive') : null}
        {groups.length === 0
          ? note(t('sourceControl.views.remotes.noRemotes', 'No remotes'))
          : null}
        {groups.map((group) => (
          <RemoteNode
            key={group.remote.name}
            group={group}
            depth={depth}
            expanded={expanded.has(group.remote.name)}
            fetching={fetching === group.remote.name}
            active={!collapsed}
            context={branches.context}
            repo={repo}
            branches={branches}
            commitActions={commitActions}
            actions={actions}
            onToggle={() => {
              const next = new Set(expanded)
              if (!next.delete(group.remote.name)) {
                next.add(group.remote.name)
              }
              setExpanded(next)
            }}
          />
        ))}
      </>
    )
  }

  const addLabel = t('sourceControl.views.remotes.addRemote', 'Add Remote…')
  const content = (
    <div data-testid="scm-remotes-view" aria-busy={list.loading || undefined}>
      {body}
      {creating ? (
        <div style={{ paddingLeft: depth * SCM_VIEW_INDENT_PX }}>
          <FolderRemoteCreateForm
            busy={write.busy || write.blocked !== null}
            name={name}
            url={url}
            onNameChange={setName}
            onUrlChange={setUrl}
            onCancel={() => setCreating(false)}
            onSubmit={addRemote}
          />
        </div>
      ) : (
        <ScmViewTreeRow
          nodeId="add-remote"
          data-testid="scm-remote-add"
          depth={depth}
          icon={<Plus className="size-3.5 text-muted-foreground" />}
          label={<span className="text-muted-foreground">{addLabel}</span>}
          tooltip={write.blocked ?? addLabel}
          aria-disabled={write.blocked === null ? undefined : true}
          onActivate={() => {
            if (write.blocked === null) {
              setCreating(true)
            }
          }}
        />
      )}
      {dialog.dialog(write.busy || write.blocked !== null)}
      <FolderRemoteRemoveDialog
        remote={pendingRemove}
        busy={write.busy || write.blocked !== null}
        onCancel={() => setPendingRemove(null)}
        onConfirm={removeRemote}
      />
    </div>
  )
  return (
    <ScmInlineActionProvider repo={repo} refreshRevision={refreshRevision} remotes={list}>
      {content}
    </ScmInlineActionProvider>
  )
}
