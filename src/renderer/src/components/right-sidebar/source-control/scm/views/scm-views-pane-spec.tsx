import { useState } from 'react'
import { RefreshCw, Star } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator
} from '@/components/ui/dropdown-menu'
import { Separator } from '@/components/ui/separator'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import {
  selectScmPersistKey,
  selectScmScopeKey,
  useScmSelection
} from '@/lib/source-control/scm-view/scm-view-store'
import { isScmViewsFilesLayout } from '@/lib/source-control/scm-view/scm-views-files-layout'
import type { ScmPaneSpec } from '../panes/scm-pane-stack'
import type { ScmRepo } from '../repos/scm-repo-types'
import { ScmViewDescriptionProvider } from './scm-view-description'
import { SCM_VIEW_TITLE_ACTION_SLOTS, SCM_VIEWS, scmViewDef } from './scm-view-registry'
import { ScmViewsBody } from './scm-views-body'
import { ScmViewsFilesLayoutProvider } from './scm-views-files-layout-context'
import { ScmViewsIconStrip } from './scm-views-icon-strip'
import { useScmViewsState } from './use-scm-views-state'
import { useScmViewsUnsupported } from './use-scm-views-unsupported'

// size-5 header buttons with the header's gap-0.5 between them.
const TITLE_ACTION_SLOTS_PX = SCM_VIEW_TITLE_ACTION_SLOTS * 22 - 2
// The header beside the icon strip and the title (ScmPaneHeader): pl-0.5, the chevron and the
// title's gaps before the description (26); the header and strip gaps, Separator, Refresh, "…"
// and pr-1 (59); the view's title actions.
const HEADER_RESERVED_PX = 26 + 59 + TITLE_ACTION_SLOTS_PX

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
  const [description, setDescription] = useState<string | null>(null)
  const [shownViews, setShownViews] = useState(SCM_VIEWS.length)
  const view = scmViewDef(state.viewId)
  const activeRepo = repos.find((repo) => repo.key === activeKey) ?? null
  const unsupported = useScmViewsUnsupported(activeRepo, t)
  const TitleActions = view.TitleActions
  const refreshLabel = t('sourceControl.views.refresh', 'Refresh')

  return {
    id: 'views',
    title: view.title(t),
    description,
    hideActionsUntilRevealed: true,
    persistentActions: (
      <ScmViewsIconStrip
        current={state.viewId}
        defaultViewId={state.defaultViewId}
        unsupported={unsupported}
        shown={shownViews}
        reservePx={HEADER_RESERVED_PX}
        onFit={setShownViews}
        onSelect={state.selectView}
        onSetAsDefault={state.setAsDefault}
      />
    ),
    actions: (
      <>
        <Separator orientation="vertical" className="mx-0.5 data-[orientation=vertical]:h-3.5" />
        <div
          className="flex shrink-0 items-center justify-end gap-0.5"
          style={{ width: TITLE_ACTION_SLOTS_PX }}
          data-testid="scm-views-title-actions"
        >
          {TitleActions ? <TitleActions activeRepo={activeRepo} repos={repos} /> : null}
        </div>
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
    // Views whose icons do not fit (in strip order), followed by the shared files layout selector.
    menu: (
      <>
        {shownViews < SCM_VIEWS.length ? (
          <>
            <DropdownMenuRadioGroup
              value={state.viewId}
              onValueChange={(id) => {
                const next = SCM_VIEWS.find((entry) => entry.id === id)
                if (next) {
                  state.selectView(next.id)
                }
              }}
            >
              {SCM_VIEWS.slice(shownViews).map((entry) => {
                const Icon = entry.icon
                const blocked = entry.id === state.viewId ? undefined : unsupported.get(entry.id)
                return (
                  <DropdownMenuRadioItem
                    key={entry.id}
                    value={entry.id}
                    data-scm-view-menu-item={entry.id}
                    disabled={blocked !== undefined}
                  >
                    <Icon className="size-3.5" />
                    {blocked === undefined ? (
                      entry.title(t)
                    ) : (
                      // A disabled item shows no tooltip, so it says why in place, as the icon's does.
                      <span className="flex min-w-0 flex-col">
                        <span>{entry.title(t)}</span>
                        <span className="text-2xs text-muted-foreground">{blocked}</span>
                      </span>
                    )}
                  </DropdownMenuRadioItem>
                )
              })}
            </DropdownMenuRadioGroup>
            {shownViews <= SCM_VIEWS.findIndex((entry) => entry.id === state.viewId) ? (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  disabled={state.viewId === state.defaultViewId}
                  onSelect={() => state.setAsDefault(state.viewId)}
                >
                  <Star className="size-3.5" />
                  {t('sourceControl.views.setAsDefault', 'Set as Default')}
                </DropdownMenuItem>
              </>
            ) : null}
            <DropdownMenuSeparator />
          </>
        ) : null}
        <DropdownMenuRadioGroup
          value={state.filesLayout}
          onValueChange={(value) => {
            if (isScmViewsFilesLayout(value)) {
              state.setFilesLayout(value)
            }
          }}
        >
          <DropdownMenuRadioItem value="list" data-testid="scm-views-files-layout-list">
            {t('sourceControl.views.filesLayout.list', 'View Files as List')}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="tree" data-testid="scm-views-files-layout-tree">
            {t('sourceControl.views.filesLayout.tree', 'View Files as Tree')}
          </DropdownMenuRadioItem>
          <DropdownMenuRadioItem value="auto" data-testid="scm-views-files-layout-auto">
            {t('sourceControl.views.filesLayout.auto', 'View Files as Auto')}
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </>
    ),
    children: (
      <ScmViewsFilesLayoutProvider value={state.filesLayout}>
        <ScmViewDescriptionProvider value={setDescription}>
          <ScmViewsBody
            key={view.scope === 'file' ? view.id : JSON.stringify([view.id, activeRepo?.key])}
            view={view}
            repos={repos}
            activeRepo={activeRepo}
            refreshRevision={refreshRevision}
            unsupported={unsupported.get(view.id)}
          />
        </ScmViewDescriptionProvider>
      </ScmViewsFilesLayoutProvider>
    )
  }
}
