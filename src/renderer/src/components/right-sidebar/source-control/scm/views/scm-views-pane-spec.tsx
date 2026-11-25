import { useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import {
  selectScmPersistKey,
  selectScmScopeKey,
  useScmSelection
} from '@/lib/source-control/scm-view/scm-view-store'
import type { ScmPaneSpec } from '../panes/scm-pane-stack'
import type { ScmRepo } from '../repos/scm-repo-types'
import { scmViewDef } from './scm-view-registry'
import { ScmViewsBody } from './scm-views-body'
import { ScmViewsIconStrip } from './scm-views-icon-strip'
import { ScmViewsRepoFilterPopover } from './scm-views-repo-filter-popover'
import { useScmViewsState } from './use-scm-views-state'
import { useScmViewsUnsupported } from './use-scm-views-unsupported'

/**
 * The third pane (`id: 'views'`) for a ScmPaneStack: an icon strip switching between views, the
 * title naming the current one. `repos` is the published list (useScmRepositories().repos); the
 * active repository comes from the Repositories selection.
 */
export function useScmViewsPaneSpec({ repos }: { repos: readonly ScmRepo[] }): ScmPaneSpec {
  const t = useTranslate()
  const scopeKey = useAppStore(selectScmScopeKey)
  const persistKey = useAppStore(selectScmPersistKey)
  const state = useScmViewsState(scopeKey, persistKey)
  const { activeKey } = useScmSelection()
  const [refreshRevision, setRefreshRevision] = useState(0)
  const [filterOpen, setFilterOpen] = useState(false)
  const view = scmViewDef(state.viewId)
  const activeRepo = repos.find((repo) => repo.key === activeKey) ?? null
  const unsupported = useScmViewsUnsupported(activeRepo, t)
  const TitleActions = view.TitleActions
  const refreshLabel = t('sourceControl.views.refresh', 'Refresh')

  return {
    id: 'views',
    title: view.title(t),
    persistentActions: (
      <ScmViewsRepoFilterPopover
        open={filterOpen}
        repos={repos}
        repoFilter={state.repoFilter}
        onOpenChange={setFilterOpen}
        onChange={state.setRepoFilter}
      >
        <ScmViewsIconStrip
          current={state.viewId}
          defaultViewId={state.defaultViewId}
          canFilter={repos.length > 1}
          unsupported={unsupported}
          onSelect={state.selectView}
          onFilterRepositories={() => setFilterOpen(true)}
          onSetAsDefault={state.setAsDefault}
        />
      </ScmViewsRepoFilterPopover>
    ),
    actions: (
      <>
        {TitleActions ? <TitleActions activeRepo={activeRepo} repos={repos} /> : null}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="size-5"
              data-testid="scm-views-refresh"
              aria-label={refreshLabel}
              onClick={() => setRefreshRevision((revision) => revision + 1)}
            >
              <RefreshCw className="size-3.5" />
            </Button>
          </TooltipTrigger>
          <TooltipContent side="top" sideOffset={4}>
            {refreshLabel}
          </TooltipContent>
        </Tooltip>
      </>
    ),
    children: (
      <ScmViewsBody
        view={view}
        repos={repos}
        repoFilter={state.repoFilter}
        activeKey={activeKey}
        refreshRevision={refreshRevision}
        unsupported={unsupported.get(view.id)}
        onOpenFilter={() => setFilterOpen(true)}
      />
    )
  }
}
