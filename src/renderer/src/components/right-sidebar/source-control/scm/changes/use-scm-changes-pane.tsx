import { useCallback, useMemo, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DropdownMenuSeparator } from '@/components/ui/dropdown-menu'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { useAppStoreKey } from '@/store/use-app-store-keys'
import {
  selectScmPersistKey,
  useScmActiveRepo,
  useScmSelection
} from '@/lib/source-control/scm-view/scm-view-store'
import { normalizeSourceControlViewMode } from '../../commit/commit-drafts'
import {
  SourceControlBranchCompareMenuItems,
  SourceControlViewModeMenuItem,
  type SourceControlBranchCompareMenuActions
} from '../../panel/header-overflow-menu'
import { getNextSourceControlViewMode } from '../../panel/header-toolbar'
import {
  SourceControlFilterRow,
  SourceControlFilterToggle,
  useSourceControlFilterToggleFocus
} from '../../panel/file-filter-controls'
import type { ScmPaneSpec } from '../panes/scm-pane-stack'
import { useScmPaneScrollTop } from '../panes/use-scm-pane-scroll'
import type { ScmRepo } from '../repos/scm-repo-types'
import { ScmChangesPaneContext, type ScmChangesPaneState } from './scm-changes-context'
import { ScmChangesRepoNode } from './scm-changes-repo-node'
import {
  ScmChangesScopeSubMenu,
  scmChangesScopeLabel,
  type ScmChangesScopeMenuData
} from './scm-changes-scope-menu'

// VS Code's SCM decoration colors, scoped to this view so the rest of the app keeps the theme's.
const SCM_CHANGES_DECORATION_COLORS =
  '[--git-decoration-renamed:#007100] [--git-decoration-copied:#007100] [--git-decoration-conflicting:#ad0707] dark:[--git-decoration-renamed:#73c991] dark:[--git-decoration-copied:#73c991] dark:[--git-decoration-conflicting:#e4676b]'

export type ScmChangesPane = Pick<
  ScmPaneSpec,
  'title' | 'description' | 'actions' | 'persistentActions' | 'menu' | 'children'
> & { managesOwnScroll: true }

/**
 * The Changes pane for a ScmPaneStack: the selected repositories' commit input, actions and
 * resource groups, one node per repo when several are selected. `repos` is the published list
 * (useScmRepositories) and `refreshRepo` the status refresh (useScmStatusRefresh).
 */
export function useScmChangesPane({
  repos,
  refreshRepo,
  layoutKey
}: {
  repos: readonly ScmRepo[]
  refreshRepo: (key: string) => Promise<void>
  layoutKey: string
}): ScmChangesPane {
  const t = useTranslate()
  const { selectedKeys } = useScmSelection()
  const activeRepo = useScmActiveRepo()
  const persistKey = useAppStore(selectScmPersistKey)
  const viewMode = useAppStoreKey('settings', (settings) =>
    normalizeSourceControlViewMode(settings?.sourceControlViewMode)
  )
  const settingsLoaded = useAppStoreKey('settings', (settings) => settings !== null)
  const [filterQuery, setFilterQuery] = useState('')
  const [filterExpanded, setFilterExpanded] = useState(false)
  const { toggleRef, onCollapsed } = useSourceControlFilterToggleFocus()
  const [scroller, setScroller] = useState<HTMLDivElement | null>(null)
  useScmPaneScrollTop(scroller, layoutKey, 'changes')
  const [titleSlot, setTitleSlot] = useState<HTMLSpanElement | null>(null)
  const [menuActions, setMenuActions] = useState<SourceControlBranchCompareMenuActions | null>(null)
  const [scopeMenus, setScopeMenus] = useState<ReadonlyMap<string, ScmChangesScopeMenuData>>(
    () => new Map()
  )
  const publishScopeMenu = useCallback((repoKey: string, data: ScmChangesScopeMenuData | null) => {
    setScopeMenus((previous) => {
      if (data === null) {
        if (!previous.has(repoKey)) {
          return previous
        }
        const next = new Map(previous)
        next.delete(repoKey)
        return next
      }
      if (previous.get(repoKey) === data) {
        return previous
      }
      const next = new Map(previous)
      next.set(repoKey, data)
      return next
    })
  }, [])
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
  // The focused repo owns the pane's scope submenu; with no focus, the first shown repo does.
  const scopeRepoKey =
    visible.find((repo) => repo.key === activeRepo?.key)?.key ?? visible[0]?.key ?? null
  const scopeMenu = scopeRepoKey ? (scopeMenus.get(scopeRepoKey) ?? null) : null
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
      publishMenu: single ? setMenuActions : null,
      scopeMenu,
      publishScopeMenu
    }),
    [filterQuery, scroller, single, titleSlot, scopeMenu, publishScopeMenu]
  )

  return {
    managesOwnScroll: true,
    title: t('sourceControl.changes.title', 'Changes'),
    description:
      scopeMenu && scopeMenu.scope.kind !== 'all'
        ? scmChangesScopeLabel(t, scopeMenu.scope)
        : undefined,
    actions: (
      <>
        <SourceControlFilterToggle
          filterQuery={filterQuery}
          filterExpanded={filterExpanded}
          embedded
          onFilterExpandedChange={setFilterExpanded}
          ref={toggleRef}
        />
        <Button
          type="button"
          variant="ghost-muted"
          size="icon-xs"
          className="size-5"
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
        {scopeMenu ? <ScmChangesScopeSubMenu data={scopeMenu} /> : null}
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
          // scroll-pt keeps rows scrolled into view clear of the sticky filter row.
          className={`scrollbar-sleek h-full overflow-auto ${filterExpanded ? 'scroll-pt-9.25' : ''} ${SCM_CHANGES_DECORATION_COLORS}`}
        >
          {filterExpanded ? (
            // Sticky so the filter stays in reach while the repo lists scroll or collapse.
            <div
              data-file-list-header=""
              className="sticky top-0 z-10 flex min-w-0 items-center gap-1.5 border-b border-border bg-sidebar px-3 py-1"
            >
              <SourceControlFilterRow
                filterQuery={filterQuery}
                filterExpanded={filterExpanded}
                onFilterQueryChange={setFilterQuery}
                onFilterExpandedChange={setFilterExpanded}
                onCollapsed={onCollapsed}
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
                  scopeMenuOpen={scopeMenus.get(repo.key)?.menuOpen ?? false}
                  onRefresh={(target) => void refreshRepo(target.key)}
                />
              ))
            : null}
        </div>
      </ScmChangesPaneContext.Provider>
    )
  }
}
