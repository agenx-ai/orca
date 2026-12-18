import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useUiLanguageRevision } from '@/i18n/use-ui-language-revision'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import { selectScmPersistKey, useScmSelection } from '@/lib/source-control/scm-view/scm-view-store'
import { useActiveWorktree } from '@/store/workspaces/selection/use-selected-worktree'
import { useRepoById } from '@/store/repos/use-repository-catalog'
import { isFolderRepo } from '../../../../../../shared/repository/repo-kind'
import { OriginalFolderOverview } from '../../folder-workspaces/OriginalFolderOverview'
import { useOriginalFolderProject } from '../../folder-workspaces/use-original-folder-project'
import { ProjectSecretsMissingBanner } from '../panel/ProjectSecretsMissingBanner'
import { TaskFolderUnifiedSourceControl } from '../panel/TaskFolderUnifiedSourceControl'
import { useTaskFolderSourceControlRoute } from '../panel/use-task-folder-source-control-route'
import { useScmChangesPane } from './changes/use-scm-changes-pane'
import { ScmPaneStack } from './panes/scm-pane-stack'
import { ScmOwnerStatusObservers } from './repos/scm-owner-status-observers'
import { useScmRepositories, type ScmRepositoriesModel } from './repos/use-scm-repositories'
import { useScmStatusRefresh } from './repos/use-scm-status-refresh'
import { useRepositoriesPaneSpec } from './repositories/repositories-pane-spec'
import { useScmViewsPaneSpec } from './views/scm-views-pane-spec'

import '../review/hosted-review-header-chrome'
import '../sync/compare-summary'
import '../listing/conflict-status-cards'
import '../listing/too-many-changes-banner'
import '../listing/action-button'
import '../sync/use-branch-compare'
import '../commit/commit-area'
import '../commit/commit-shortcut'
import '../commit/component-gates'
import '../sync/remote-refresh'
import '../ai/text-generation-defaults'

const BANNER_CLASS =
  'shrink-0 border-b border-status-warning-border bg-status-warning-background px-3 py-2 text-xs text-status-warning-text'

/** Workspace-wide notices above the panes: no runtime to scan on, an older host, or no contact. */
function ScmPanelBanner({ model }: { model: ScmRepositoriesModel }): React.JSX.Element | null {
  const t = useTranslate()
  const target = model.folder?.target ?? null
  const environmentId = target?.kind === 'environment' ? target.environmentId : null
  const hostName = useAppStoreKey('runtimeEnvironments', (runtimeEnvironments) =>
    environmentId
      ? (runtimeEnvironments?.find((environment) => environment.id === environmentId)?.name ?? null)
      : null
  )
  // A direct-SSH folder never had repositories to manage, so a lost connection adds nothing.
  if (model.nestedSupport === 'direct-ssh') {
    return (
      <div data-testid="scm-direct-ssh-unsupported" className={BANNER_CLASS}>
        {t(
          'sourceControl.panel.directSshUnsupported',
          'Source Control does not support folders on direct SSH hosts. Connect the host as an Orca server to manage its repositories.'
        )}
      </div>
    )
  }
  return (
    <>
      {model.disconnected ? (
        <div data-testid="folder-repos-disconnected" className={BANNER_CLASS}>
          {t(
            'auto.components.right.sidebar.FolderRepoScm.hostDisconnected',
            'The host is disconnected. Reconnect to manage repositories.'
          )}
        </div>
      ) : null}
      {model.nestedSupport === 'host-upgrade' ? (
        <div data-testid="scm-host-upgrade" className={BANNER_CLASS}>
          {t(
            'auto.components.right.sidebar.FolderRepoScm.hostUpgrade',
            'Update Orca on {{host}} to use multi-repository Source Control.',
            {
              host: hostName ?? t('sourceControl.panel.theHost', 'the host')
            }
          )}
        </div>
      ) : null}
    </>
  )
}

function ScmPanelPanes({
  model,
  layoutKey
}: {
  model: ScmRepositoriesModel
  layoutKey: string
}): React.JSX.Element {
  const { selectedKeys } = useScmSelection()
  const { refreshRepo } = useScmStatusRefresh({
    scopeKey: model.scopeKey,
    repos: model.repos,
    selectedKeys,
    folder: model.folder,
    settings: model.refreshSettings,
    rescanVersion: model.scan?.rescanVersion ?? 0
  })
  const repositories = useRepositoriesPaneSpec({ model, refreshRepo })
  const changes = useScmChangesPane({ repos: model.repos, refreshRepo, layoutKey })
  const views = useScmViewsPaneSpec({ repos: model.repos })
  return (
    <>
      <ScmPaneStack
        layoutKey={layoutKey}
        className="min-h-0 flex-1"
        panes={[repositories, { id: 'changes', ...changes }, views]}
      />
      <ScmOwnerStatusObservers repos={model.repos} selectedKeys={selectedKeys} />
    </>
  )
}

/**
 * The Source Control panel for every workspace kind: an ordinary repository, a folder of nested
 * repositories, and a project group's attached worktrees all show as Repositories, Changes and the
 * views pane.
 */
function ScmPanelInner(): React.JSX.Element {
  const t = useTranslate()
  useUiLanguageRevision()
  const model = useScmRepositories()
  const persistKey = useAppStore(selectScmPersistKey)
  const layoutKey = persistKey ?? model.scopeKey
  const worktree = useActiveWorktree()
  const repo = useRepoById(worktree?.repoId ?? null)
  const folderAnchor = repo ? isFolderRepo(repo) : false
  const originalProject = useOriginalFolderProject(repo, worktree)
  const members = worktree?.taskFolderMembers
  const taskFolderRoute = useTaskFolderSourceControlRoute(
    repo &&
      worktree?.taskFolderRoot &&
      (folderAnchor ? members?.some((member) => member.kind === 'git') : (members?.length ?? 0) > 1)
      ? { worktreeId: worktree.id, hostId: worktree.hostId }
      : null
  )
  const panes =
    layoutKey !== null && (model.folder || model.repos.length > 0) ? (
      <ScmPanelPanes model={model} layoutKey={layoutKey} />
    ) : null
  if (originalProject && repo) {
    return <OriginalFolderOverview key={worktree?.id} repo={repo} project={originalProject} />
  }
  if (!panes && !taskFolderRoute) {
    return (
      <div className="flex h-full items-center justify-center px-4 text-center text-xs text-muted-foreground">
        {t(
          'auto.components.right.sidebar.SourceControl.c07b236287',
          'Select a workspace to view changes'
        )}
      </div>
    )
  }
  return (
    <div data-testid="scm-panel" className="flex h-full min-h-0 flex-col bg-background">
      {!folderAnchor && repo && worktree ? (
        <ProjectSecretsMissingBanner
          repoId={worktree.repoId}
          projectId={worktree.projectId}
          hostId={worktree.hostId}
        />
      ) : null}
      {taskFolderRoute && worktree?.taskFolderRoot && members ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-auto scrollbar-sleek">
          <TaskFolderUnifiedSourceControl
            key={JSON.stringify([taskFolderRoute.hostId, worktree.id, worktree.taskFolderId])}
            taskFolderId={worktree.taskFolderId}
            route={taskFolderRoute}
            taskFolderRoot={worktree.taskFolderRoot}
            members={members}
            anchorCheckoutPath={folderAnchor ? '' : worktree.path}
            anchorContent={folderAnchor ? null : panes}
          />
        </div>
      ) : (
        <>
          <ScmPanelBanner model={model} />
          {panes}
        </>
      )}
    </div>
  )
}

const ScmPanel = React.memo(ScmPanelInner)
export default ScmPanel
