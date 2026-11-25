import { useMemo, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { selectScmPersistKey, useScmSelection } from '@/lib/source-control/scm-view/scm-view-store'
import { normalizeSourceControlViewMode } from '../../commit/commit-drafts'
import {
  SourceControlBranchCompareMenuItems,
  SourceControlViewModeMenuItem,
  type SourceControlBranchCompareMenuActions
} from '../../panel/header-overflow-menu'
import { getNextSourceControlViewMode } from '../../panel/header-toolbar'
import { SourceControlFilterRow, SourceControlFilterToggle } from '../../panel/file-filter-controls'
import type { ScmPaneSpec } from '../panes/scm-pane-stack'
import type { ScmRepo } from '../repos/scm-repo-types'
import { ScmChangesPaneContext, type ScmChangesPaneState } from './scm-changes-context'
import { ScmChangesRepoNode } from './scm-changes-repo-node'

// VS Code's SCM decoration colors, scoped to this view so the rest of the app keeps the theme's.
const SCM_CHANGES_DECORATION_COLORS =
  '[--git-decoration-renamed:#007100] [--git-decoration-copied:#007100] [--git-decoration-conflicting:#ad0707] dark:[--git-decoration-renamed:#73c991] dark:[--git-decoration-copied:#73c991] dark:[--git-decoration-conflicting:#e4676b]'

export type ScmChangesPane = Pick<
  ScmPaneSpec,
  'title' | 'actions' | 'persistentActions' | 'menu' | 'children'
>

/**
 * The Changes pane for a ScmPaneStack: the selected repositories' commit input, actions and
 * resource groups, one node per repo when several are selected. `repos` is the published list
 * (useScmRepositories) and `refreshRepo` the status refresh (useScmStatusRefresh).
 */
export function useScmChangesPane({
  repos,
  refreshRepo
}: {
  repos: readonly ScmRepo[]
  refreshRepo: (key: string) => Promise<void>
}): ScmChangesPane {
  const t = useTranslate()
  const { selectedKeys } = useScmSelection()
  const persistKey = useAppStore(selectScmPersistKey)
  const viewMode = useAppStore((state) =>
    normalizeSourceControlViewMode(state.settings?.sourceControlViewMode)
  )
  const settingsLoaded = useAppStore((state) => state.settings !== null)
  const [filterQuery, setFilterQuery] = useState('')
  const [filterExpanded, setFilterExpanded] = useState(false)
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  const [titleSlot, setTitleSlot] = useState<HTMLSpanElement | null>(null)
  const [menuActions, setMenuActions] = useState<SourceControlBranchCompareMenuActions | null>(null)
  // The filter belongs to the workspace whose repos it narrows.
  const [filterScope, setFilterScope] = useState(persistKey)
  if (filterScope !== persistKey) {
    setFilterScope(persistKey)
    setFilterQuery('')
    setFilterExpanded(false)
  }

  const selected = new Set(selectedKeys)
  const visible = repos.filter((repo) => selected.has(repo.key))
  const single = visible.length === 1
  const refreshVisible = (): void => {
    for (const repo of visible) {
      void refreshRepo(repo.key)
    }
  }
  const paneState = useMemo<ScmChangesPaneState>(
    () => ({
      filterQuery,
      setFilterQuery,
      scroller,
      titleSlot: single ? titleSlot : null,
      publishMenu: single ? setMenuActions : null
    }),
    [filterQuery, scroller, single, titleSlot]
  )

  return {
    title: t('sourceControl.changes.title', 'Changes'),
    actions: (
      <>
        <SourceControlFilterToggle
          filterQuery={filterQuery}
          filterExpanded={filterExpanded}
          embedded
          onFilterExpandedChange={setFilterExpanded}
        />
        <Button
          type="button"
          variant="ghost"
          size="icon-xs"
          className="size-5 text-muted-foreground hover:text-foreground"
          title={t('sourceControl.changes.refresh', 'Refresh')}
          aria-label={t('sourceControl.changes.refresh', 'Refresh')}
          onClick={refreshVisible}
        >
          <RefreshCw className="size-3.5" />
        </Button>
      </>
    ),
    persistentActions: single ? (
      <span ref={setTitleSlot} className="flex min-w-0 items-center gap-1" />
    ) : undefined,
    menu: (
      <>
        <SourceControlViewModeMenuItem
          mode={viewMode}
          disabled={!settingsLoaded}
          onToggle={() =>
            void useAppStore
              .getState()
              .updateSettings({ sourceControlViewMode: getNextSourceControlViewMode(viewMode) })
          }
        />
        {single && menuActions ? (
          <>
            <DropdownMenuSeparator />
            <SourceControlBranchCompareMenuItems actions={menuActions} />
          </>
        ) : null}
      </>
    ),
    children: (
      <ScmChangesPaneContext.Provider value={paneState}>
        <div
          ref={setScroller}
          data-testid="scm-changes-pane"
          className={`scrollbar-sleek h-full overflow-auto ${SCM_CHANGES_DECORATION_COLORS}`}
        >
          {filterExpanded ? (
            <div className="flex min-w-0 items-center gap-1.5 border-b border-border px-3 py-1">
              <SourceControlFilterRow
                filterQuery={filterQuery}
                filterExpanded={filterExpanded}
                onFilterQueryChange={setFilterQuery}
                onFilterExpandedChange={setFilterExpanded}
              />
            </div>
          ) : null}
          {scroller
            ? visible.map((repo) => (
                <ScmChangesRepoNode
                  key={repo.key}
                  repo={repo}
                  single={single}
                  persistKey={persistKey}
                  onRefresh={(target) => void refreshRepo(target.key)}
                />
              ))
            : null}
        </div>
      </ScmChangesPaneContext.Provider>
    )
  }
}
