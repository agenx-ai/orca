import { useEffect, useMemo, useState } from 'react'
import { ArrowUpDown, RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenuCheckboxItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useTranslate, type Translate } from '@/i18n/use-translate'
import { useAppStore } from '@/store/index'
import { selectScmPersistKey } from '@/lib/source-control/scm-view/scm-view-store'
import type { ScmRepoSort } from '@/lib/source-control/scm-view/scm-layout-persistence'
import { runtimePathExists } from '@/runtime/files/metadata/runtime-file-metadata-client'
import { folderNestedRepoPath } from '../../../../../../../shared/folder-workspaces/folder-nested-git'
import { scmLockedBodyPx } from '../panes/scm-pane-layout'
import type { ScmPaneSpec } from '../panes/scm-pane-stack'
import type { ScmRepositoriesModel } from '../repos/use-scm-repositories'
import { RepositoriesPane, type RepositoryNotice } from './repositories-pane'
import { buildRepositoryRows } from './repository-rows'
import { useSubmoduleTasks } from './submodule-actions-menu'
import {
  DEFAULT_REPOSITORIES_VISIBLE,
  useRepositoriesViewState
} from './use-repositories-view-state'

export type RepositoriesPaneInput = {
  model: ScmRepositoriesModel
  /** useScmStatusRefresh().refreshRepo for the same model. */
  refreshRepo: (key: string) => Promise<void>
}

function useRootRepoUpgradeNotice(model: ScmRepositoriesModel, t: Translate): string | null {
  const { folder, rootRepoSupported, disconnected } = model
  const target = folder?.target
  const canProbe = target?.kind === 'environment' && rootRepoSupported === false && !disconnected
  const scanning = model.scan?.scanning ?? false
  const hostName = useAppStore((state) =>
    target?.kind === 'environment'
      ? state.runtimeEnvironments.find((host) => host.id === target.environmentId)?.name
      : undefined
  )
  const [markerFolder, setMarkerFolder] = useState<typeof folder>(null)
  useEffect(() => {
    if (!canProbe || !folder || !target || scanning) {
      return
    }
    let active = true
    void runtimePathExists(
      { target, worktreeId: folder.folderWorktree.id, worktreePath: folder.folderPath },
      folderNestedRepoPath(folder.folderPath, '.git')
    ).then(
      (exists) => {
        if (active) {
          setMarkerFolder(exists ? folder : null)
        }
      },
      () => undefined
    )
    return () => {
      active = false
    }
  }, [canProbe, folder, scanning, target])
  return canProbe && markerFolder === folder
    ? t(
        'sourceControl.repositories.rootUpdateHost',
        'Update Orca on {{host}} to show the repository at the folder root.',
        {
          host: hostName ?? t('sourceControl.panel.theHost', 'the host')
        }
      )
    : null
}

function scanningLabel(scan: NonNullable<ScmRepositoriesModel['scan']>, t: Translate): string {
  return scan.scanProgress !== null
    ? t('sourceControl.repositories.scanningCount', 'Scanning repositories… {{count}}', {
        count: scan.scanProgress
      })
    : t('sourceControl.repositories.scanning', 'Scanning repositories…')
}

/** True when a scan runs while repositories are already shown; avoids inserting a layout-shifting notice row. */
export function isBackgroundRepositoriesScan(model: ScmRepositoriesModel): boolean {
  const scan = model.scan
  return scan !== null && scan.scanning && model.repos.length > 0
}

export function scanNotices(
  model: ScmRepositoriesModel,
  t: Translate,
  rootUpgradeNotice: string | null
): { leading: RepositoryNotice[]; trailing: RepositoryNotice[] } {
  const leading: RepositoryNotice[] = []
  const trailing: RepositoryNotice[] = []
  if (rootUpgradeNotice) {
    trailing.push({ id: 'root-upgrade', tone: 'warning', text: rootUpgradeNotice })
  }
  // Direct-SSH and older-host notices are the panel's banner (ScmPanel).
  const scan = model.scan
  if (!scan) {
    return { leading, trailing }
  }
  if (scan.scanning && !isBackgroundRepositoriesScan(model)) {
    leading.push({
      id: 'scanning',
      testId: 'folder-repos-scanning',
      tone: 'muted',
      text: scanningLabel(scan, t),
      action: {
        label: t('sourceControl.repositories.stopScan', 'Stop'),
        onClick: scan.cancelScan
      }
    })
  }
  const result = scan.result
  const stopped = scan.stopped || result?.stopped
  if (stopped) {
    trailing.push({
      id: 'stopped',
      tone: 'warning',
      text: t('sourceControl.repositories.scanStopped', 'Scan was stopped.')
    })
  }
  if (result === null) {
    if (scan.loading) {
      trailing.push({
        id: 'loading',
        tone: 'muted',
        text: t('sourceControl.repositories.loading', 'Loading repositories…')
      })
    } else if (scan.error) {
      trailing.push({ id: 'error', tone: 'error', text: scan.error })
    }
    return { leading, trailing }
  }
  if (model.repos.length === 0 && !stopped && !result.timedOut && !rootUpgradeNotice) {
    trailing.push({
      id: 'empty',
      tone: 'muted',
      text: t('sourceControl.repositories.empty', 'No Git repositories found in this folder.')
    })
  }
  if (scan.error) {
    trailing.push({ id: 'error', tone: 'error', text: scan.error })
  }
  if (!stopped && result.timedOut) {
    trailing.push({
      id: 'timed-out',
      tone: 'warning',
      text: t('sourceControl.repositories.scanTimedOut', 'Scan timed out before finishing.')
    })
  } else if (!stopped && result.truncated) {
    trailing.push({
      id: 'truncated',
      tone: 'warning',
      text: t(
        'sourceControl.repositories.scanTruncated',
        'Repository limit reached; some repositories were hidden.'
      )
    })
  }
  if (result.settingsError) {
    trailing.push({
      id: 'settings',
      tone: 'warning',
      text: t(
        'sourceControl.repositories.settingsInvalid',
        '.vscode/settings.json could not be read or parsed; scan defaults are in use.'
      )
    })
  }
  return { leading, trailing }
}

/**
 * The Repositories pane as a ScmPaneStack entry. Hidden by default while the workspace has exactly
 * one repository (shown again from any pane's "…" menu); a folder with none yet stays visible so
 * its scan state shows. The body locks to min(rows, visible) × 22px unless the user unlocks it.
 */
export function useRepositoriesPaneSpec({
  model,
  refreshRepo
}: RepositoriesPaneInput): ScmPaneSpec {
  const t = useTranslate()
  const persistKey = useAppStore(selectScmPersistKey)
  const view = useRepositoriesViewState(persistKey)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const rows = useMemo(
    () => buildRepositoryRows(model.repos, view.sort, collapsed),
    [collapsed, model.repos, view.sort]
  )
  const rootUpgradeNotice = useRootRepoUpgradeNotice(model, t)
  const notices = scanNotices(model, t, rootUpgradeNotice)
  const noticeCount = notices.leading.length + notices.trailing.length
  const scan = model.scan
  const rescan = (): void => scan?.rescan()
  // Submodule changes add or remove rows (rescan) and move the parent's own status.
  const submoduleTasks = useSubmoduleTasks((key) => {
    rescan()
    void refreshRepo(key)
  })

  const toggleExpanded = (key: string, expanded?: boolean): void => {
    setCollapsed((current) => {
      const next = new Set(current)
      if (expanded ?? next.has(key)) {
        next.delete(key)
      } else {
        next.add(key)
      }
      return next
    })
  }

  const title = t('sourceControl.repositories.title', 'Repositories')
  const rescanLabel = t('sourceControl.repositories.rescan', 'Rescan Repositories')
  const rescanTooltip = scan?.scanning ? scanningLabel(scan, t) : rescanLabel
  const sortLabels: Record<ScmRepoSort, string> = {
    discovery: t('sourceControl.repositories.sortDiscovery', 'Discovery Time'),
    name: t('sourceControl.repositories.sortName', 'Name'),
    path: t('sourceControl.repositories.sortPath', 'Path')
  }

  return {
    id: 'repositories',
    title,
    visibleByDefault:
      rootUpgradeNotice !== null ||
      (model.folder ? model.repos.length !== 1 : model.repos.length > 1),
    lockedBodyPx: scmLockedBodyPx(rows.length + noticeCount, view.visibleRows),
    actions: scan ? (
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon-xs"
            className="size-5"
            data-testid="scm-repos-rescan"
            aria-label={rescanTooltip}
            aria-disabled={scan.scanning || undefined}
            aria-busy={scan.scanning || undefined}
            disabled={model.disconnected}
            onClick={() => {
              if (!scan.scanning) {
                rescan()
              }
            }}
          >
            <RefreshCw className={cn('size-3.5', scan.scanning && 'animate-spin')} />
          </Button>
        </TooltipTrigger>
        <TooltipContent side="top" sideOffset={4}>
          {rescanTooltip}
        </TooltipContent>
      </Tooltip>
    ) : undefined,
    menu: (
      <>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <ArrowUpDown className="size-3.5" />
            {t('sourceControl.repositories.sortBy', 'Sort By')}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup
              value={view.sort}
              onValueChange={(value) => {
                if (value === 'discovery' || value === 'name' || value === 'path') {
                  view.setSort(value)
                }
              }}
            >
              {(['discovery', 'name', 'path'] as const).map((sort) => (
                <DropdownMenuRadioItem key={sort} value={sort}>
                  {sortLabels[sort]}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <DropdownMenuCheckboxItem
          checked={view.visibleRows > 0}
          onCheckedChange={(checked) =>
            view.setVisibleRows(checked === true ? DEFAULT_REPOSITORIES_VISIBLE : 0)
          }
        >
          {t('sourceControl.repositories.fitHeight', 'Fit Height to Repositories')}
        </DropdownMenuCheckboxItem>
      </>
    ),
    children: (
      <RepositoriesPane
        rows={rows}
        notices={notices}
        repoCount={model.repos.length}
        folder={model.folder}
        refreshRepo={refreshRepo}
        onRescan={rescan}
        submoduleTasks={submoduleTasks}
        onToggleExpanded={toggleExpanded}
      />
    )
  }
}
