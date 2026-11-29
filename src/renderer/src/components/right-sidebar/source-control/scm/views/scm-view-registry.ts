import type React from 'react'
import {
  Archive,
  Cloud,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  History,
  Tag,
  Users,
  type LucideIcon
} from 'lucide-react'
import type { Translate } from '@/i18n/use-translate'
import type { RuntimeCapability } from '../../../../../../../shared/remote-runtime/protocol/protocol-version'
import {
  GIT_CONTRIBUTORS_RUNTIME_CAPABILITY,
  GIT_STASH_RUNTIME_CAPABILITY,
  GIT_TAGS_RUNTIME_CAPABILITY
} from '../../../../../../../shared/source-control/runtime/source-control-runtime-capabilities'
import type { ScmRepo } from '../repos/scm-repo-types'
import { BranchesView } from './branches/branches-view'
import { CommitsTitleActions } from './commits/commits-title-actions'
import { CommitsView } from './commits/commits-view'
import { ContributorsTitleActions } from './contributors/contributors-title-actions'
import { ContributorsView } from './contributors/contributors-view'
import { FileHistoryTitleActions } from './file-history/file-history-title-actions'
import { FileHistoryView } from './file-history/file-history-view'
import { RemotesView } from './remotes/remotes-view'
import { StashesTitleActions } from './stashes/stashes-title-actions'
import { StashesView } from './stashes/stashes-view'
import { TagsTitleActions } from './tags/tags-title-actions'
import { TagsView } from './tags/tags-view'
import { WorktreesView } from './worktrees/worktrees-view'

export type ScmViewId =
  | 'commits'
  | 'worktrees'
  | 'branches'
  | 'remotes'
  | 'stashes'
  | 'tags'
  | 'contributors'
  | 'fileHistory'

export type ScmViewContentProps = {
  repo: ScmRepo
  /** Bumped by the pane's Refresh; views reload their data when it changes. */
  refreshRevision: number
  /** Tree depth of the view's top rows; the pane renders them flat at 0. */
  depth: number
}

export type ScmViewFileContentProps = {
  /** Every repository of the workspace; the view finds the one owning its file. */
  repos: readonly ScmRepo[]
  refreshRevision: number
  selectionScopeKey?: string
}

export type ScmViewTitleActionsProps = {
  /** The focused repository (Repositories pane); null before the list is published. */
  activeRepo: ScmRepo | null
  /** Every repository of the workspace, as file-scoped views get them. */
  repos: readonly ScmRepo[]
}

type ScmViewDefBase = {
  id: ScmViewId
  icon: LucideIcon
  title: (t: Translate) => string
  /** Runtime capability the active repository's host needs; without it the icon is disabled. */
  capability?: RuntimeCapability
  /** Header icons shown before Refresh while the view is current. */
  TitleActions?: React.ComponentType<ScmViewTitleActionsProps>
  /** How many buttons TitleActions renders; the widest view sizes the header slot. */
  titleActionCount?: number
}

/** Unset content shows a "Coming soon" placeholder. */
export type ScmViewDef = ScmViewDefBase &
  (
    | {
        /** Shows the focused repository (Repositories pane), flat. */
        scope: 'repo'
        RepoContent?: React.ComponentType<ScmViewContentProps>
      }
    | {
        /** Follows the editor's file: rendered once with every repository. */
        scope: 'file'
        FileContent?: React.ComponentType<ScmViewFileContentProps>
      }
  )

export const DEFAULT_SCM_VIEW_ID: ScmViewId = 'commits'

/** Icon strip order. A view ships by setting its content here. */
export const SCM_VIEWS: readonly ScmViewDef[] = [
  {
    id: 'commits',
    scope: 'repo',
    icon: GitCommitHorizontal,
    title: (t) => t('sourceControl.views.commits.title', 'Commits'),
    RepoContent: CommitsView,
    TitleActions: CommitsTitleActions,
    titleActionCount: 1
  },
  {
    id: 'worktrees',
    scope: 'repo',
    icon: FolderGit2,
    title: (t) => t('sourceControl.views.worktrees.title', 'Worktrees'),
    RepoContent: WorktreesView
  },
  {
    id: 'branches',
    scope: 'repo',
    icon: GitBranch,
    title: (t) => t('sourceControl.views.branches.title', 'Branches'),
    RepoContent: BranchesView
  },
  {
    id: 'remotes',
    scope: 'repo',
    icon: Cloud,
    title: (t) => t('sourceControl.views.remotes.title', 'Remotes'),
    RepoContent: RemotesView
  },
  {
    id: 'stashes',
    scope: 'repo',
    icon: Archive,
    title: (t) => t('sourceControl.views.stashes.title', 'Stashes'),
    capability: GIT_STASH_RUNTIME_CAPABILITY,
    RepoContent: StashesView,
    TitleActions: StashesTitleActions,
    titleActionCount: 2
  },
  {
    id: 'tags',
    scope: 'repo',
    icon: Tag,
    title: (t) => t('sourceControl.views.tags.title', 'Tags'),
    capability: GIT_TAGS_RUNTIME_CAPABILITY,
    RepoContent: TagsView,
    TitleActions: TagsTitleActions,
    titleActionCount: 1
  },
  {
    id: 'contributors',
    scope: 'repo',
    icon: Users,
    title: (t) => t('sourceControl.views.contributors.title', 'Contributors'),
    capability: GIT_CONTRIBUTORS_RUNTIME_CAPABILITY,
    RepoContent: ContributorsView,
    TitleActions: ContributorsTitleActions,
    titleActionCount: 1
  },
  {
    id: 'fileHistory',
    scope: 'file',
    icon: History,
    title: (t) => t('sourceControl.views.fileHistory.title', 'File History'),
    FileContent: FileHistoryView,
    TitleActions: FileHistoryTitleActions,
    titleActionCount: 2
  }
]

/** Header buttons of the view with the most, so switching views keeps the icon strip in place. */
export const SCM_VIEW_TITLE_ACTION_SLOTS = Math.max(
  0,
  ...SCM_VIEWS.map((view) => view.titleActionCount ?? 0)
)

export function isScmViewId(value: unknown): value is ScmViewId {
  return SCM_VIEWS.some((view) => view.id === value)
}

export function scmViewDef(id: ScmViewId): ScmViewDef {
  return SCM_VIEWS.find((view) => view.id === id) ?? SCM_VIEWS[0]
}
