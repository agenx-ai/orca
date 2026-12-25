import React from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { ScmRepo } from '../repos/scm-repo-types'
import type { ScmViewDef } from './scm-view-registry'
import { ScmViewRepoScope } from './scm-view-repo-scope'
import { ScmViewRowSelection } from './scm-view-row-selection'

const NOTE_CLASS = 'px-4 py-2 text-xs text-muted-foreground'

/**
 * The current view. Repository views show `activeRepo`, the focused repository, and nothing until
 * it resolves; file views get every repository. `unsupported` replaces the view with the reason
 * its host cannot show it.
 */
export function ScmViewsBody({
  view,
  repos,
  activeRepo,
  refreshRevision,
  unsupported
}: {
  view: ScmViewDef
  repos: readonly ScmRepo[]
  activeRepo: ScmRepo | null
  refreshRevision: number
  unsupported: string | undefined
}): React.JSX.Element | null {
  const t = useTranslate()
  if (unsupported !== undefined) {
    return <div className={NOTE_CLASS}>{unsupported}</div>
  }
  if (view.scope === 'file') {
    const FileContent = view.FileContent
    return FileContent ? (
      <FileContent
        repos={repos}
        refreshRevision={refreshRevision}
        selectionScopeKey={activeRepo?.key}
      />
    ) : (
      <ComingSoon />
    )
  }
  const Content = view.RepoContent
  if (!Content) {
    return <ComingSoon />
  }
  if (repos.length === 0) {
    return (
      <div className={NOTE_CLASS}>{t('sourceControl.views.noRepositories', 'No repositories')}</div>
    )
  }
  if (!activeRepo) {
    return null
  }
  const inlineActions =
    view.id === 'commits' || view.id === 'contributors' || view.id === 'tags'
      ? { refreshRevision, readCurrentBranch: view.id !== 'tags' }
      : undefined
  return (
    <ScmViewRowSelection>
      <ScmViewRepoScope repo={activeRepo} inlineActions={inlineActions}>
        <Content repo={activeRepo} refreshRevision={refreshRevision} depth={0} />
      </ScmViewRepoScope>
    </ScmViewRowSelection>
  )
}

function ComingSoon(): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className={NOTE_CLASS} data-testid="scm-view-coming-soon">
      {t('sourceControl.views.comingSoon', 'Coming soon')}
    </div>
  )
}
