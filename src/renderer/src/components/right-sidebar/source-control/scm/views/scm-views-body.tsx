import React, { useState } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { ScmRepo } from '../repos/scm-repo-types'
import { useScmRepoSummary } from '../repos/use-scm-repo-summary'
import type { ScmViewDef } from './scm-view-registry'
import { ScmViewRepoScope } from './scm-view-repo-scope'
import { ScmViewTreeRow } from './scm-view-tree-row'
import { filterScmViewRepos } from './scm-views-repo-filter'

const NOTE_CLASS = 'px-4 py-2 text-xs text-muted-foreground'

function ScmViewRepoGroup({
  repo,
  view,
  expanded,
  refreshRevision,
  onToggle
}: {
  repo: ScmRepo
  view: ScmViewDef
  expanded: boolean
  refreshRevision: number
  onToggle: () => void
}): React.JSX.Element {
  const summary = useScmRepoSummary(repo)
  const Content = view.scope === 'repo' ? view.RepoContent : undefined
  return (
    <div data-scm-view-repo={repo.key}>
      <ScmViewTreeRow
        depth={0}
        expanded={expanded}
        label={<span className="font-semibold">{repo.name}</span>}
        description={summary.branch ?? undefined}
        tooltip={repo.pathLabel}
        onActivate={onToggle}
      />
      {/* Folded groups stay unmounted so they run no Git reads. */}
      {expanded && Content ? (
        <ScmViewRepoScope repo={repo}>
          <Content repo={repo} refreshRevision={refreshRevision} depth={1} />
        </ScmViewRepoScope>
      ) : null}
    </div>
  )
}

/**
 * The current view. Repository views render flat in a single-repository workspace; otherwise each
 * shown repository gets a group under a "Showing N repositories" row that opens the filter, the
 * active one (or the first shown, when the active one is filtered out) expanded. File views render
 * once. `unsupported` replaces the view with the reason its host cannot show it.
 */
export function ScmViewsBody({
  view,
  repos,
  repoFilter,
  activeKey,
  refreshRevision,
  unsupported,
  onOpenFilter
}: {
  view: ScmViewDef
  repos: readonly ScmRepo[]
  repoFilter: readonly string[] | null
  activeKey: string | null
  refreshRevision: number
  unsupported: string | undefined
  onOpenFilter: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const shown = filterScmViewRepos(repos, repoFilter)
  const lead = shown.some((repo) => repo.key === activeKey) ? activeKey : (shown[0]?.key ?? null)
  // Groups follow the lead repository: a new lead opens and the others fold.
  const [expanded, setExpanded] = useState(() => ({
    lead,
    keys: new Set(lead ? [lead] : [])
  }))
  let expandedKeys = expanded.keys
  if (expanded.lead !== lead) {
    expandedKeys = new Set(lead ? [lead] : [])
    setExpanded({ lead, keys: expandedKeys })
  }

  if (unsupported !== undefined) {
    return <div className={NOTE_CLASS}>{unsupported}</div>
  }
  if (view.scope === 'file') {
    const FileContent = view.FileContent
    return FileContent ? (
      <FileContent repos={repos} refreshRevision={refreshRevision} />
    ) : (
      <ComingSoon />
    )
  }
  const Content = view.RepoContent
  if (!Content) {
    return <ComingSoon />
  }
  if (repos.length === 1) {
    return (
      // Keyed so a different lone repository starts with fresh view state.
      <ScmViewRepoScope key={repos[0].key} repo={repos[0]}>
        <Content repo={repos[0]} refreshRevision={refreshRevision} depth={0} />
      </ScmViewRepoScope>
    )
  }
  if (shown.length === 0) {
    return (
      <div className={NOTE_CLASS}>{t('sourceControl.views.noRepositories', 'No repositories')}</div>
    )
  }
  const toggle = (key: string): void => {
    const keys = new Set(expandedKeys)
    if (!keys.delete(key)) {
      keys.add(key)
    }
    setExpanded({ lead, keys })
  }
  return (
    <div>
      <button
        type="button"
        data-testid="scm-views-repo-filter-summary"
        className="flex h-5.5 w-full items-center px-2 text-left text-2xs text-muted-foreground outline-none hover:bg-accent hover:text-foreground focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset"
        onClick={onOpenFilter}
      >
        <span className="truncate">
          {t(
            'sourceControl.views.showingRepositories',
            'Showing {{count}} repositories — click to filter',
            {
              count: shown.length
            }
          )}
        </span>
      </button>
      {shown.map((repo) => (
        <ScmViewRepoGroup
          key={repo.key}
          repo={repo}
          view={view}
          expanded={expandedKeys.has(repo.key)}
          refreshRevision={refreshRevision}
          onToggle={() => toggle(repo.key)}
        />
      ))}
    </div>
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
