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
import type { ScmRepo } from '../repos/scm-repo-types'
import { CommitsTitleActions } from './commits/commits-title-actions'
import { CommitsView } from './commits/commits-view'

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
  /** Tree depth of the view's top rows: 1 under a repository group, 0 when shown flat. */
  depth: number
}

export type ScmViewFileContentProps = {
  /** Every repository of the workspace; the view finds the one owning its file. */
  repos: readonly ScmRepo[]
  refreshRevision: number
}

export type ScmViewTitleActionsProps = {
  /** The focused repository (Repositories pane); null before the list is published. */
  activeRepo: ScmRepo | null
}

type ScmViewDefBase = {
  id: ScmViewId
  icon: LucideIcon
  title: (t: Translate) => string
  /** Runtime capability the active repository's host needs; without it the icon is disabled. */
  capability?: RuntimeCapability
  /** Header icons shown before Refresh while the view is current. */
  TitleActions?: React.ComponentType<ScmViewTitleActionsProps>
}

/** Unset content shows a "Coming soon" placeholder. */
export type ScmViewDef = ScmViewDefBase &
  (
    | {
        /** Per repository: flat for a single-repository workspace, else one group per repository. */
        scope: 'repo'
        RepoContent?: React.ComponentType<ScmViewContentProps>
      }
    | {
        /** Follows the editor's file: rendered once, without repository groups. */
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
    title: (t) => t('sourceControl.views.commits', 'Commits'),
    RepoContent: CommitsView,
    TitleActions: CommitsTitleActions
  },
  {
    id: 'worktrees',
    scope: 'repo',
    icon: FolderGit2,
    title: (t) => t('sourceControl.views.worktrees', 'Worktrees')
  },
  {
    id: 'branches',
    scope: 'repo',
    icon: GitBranch,
    title: (t) => t('sourceControl.views.branches', 'Branches')
  },
  {
    id: 'remotes',
    scope: 'repo',
    icon: Cloud,
    title: (t) => t('sourceControl.views.remotes', 'Remotes')
  },
  {
    id: 'stashes',
    scope: 'repo',
    icon: Archive,
    title: (t) => t('sourceControl.views.stashes', 'Stashes')
  },
  { id: 'tags', scope: 'repo', icon: Tag, title: (t) => t('sourceControl.views.tags', 'Tags') },
  {
    id: 'contributors',
    scope: 'repo',
    icon: Users,
    title: (t) => t('sourceControl.views.contributors', 'Contributors')
  },
  {
    id: 'fileHistory',
    scope: 'file',
    icon: History,
    title: (t) => t('sourceControl.views.fileHistory', 'File History')
  }
]

export function isScmViewId(value: unknown): value is ScmViewId {
  return SCM_VIEWS.some((view) => view.id === value)
}

export function scmViewDef(id: ScmViewId): ScmViewDef {
  return SCM_VIEWS.find((view) => view.id === id) ?? SCM_VIEWS[0]
}
