import { useEffect, useId, useRef, useState } from 'react'
import {
  ArrowUpFromLine,
  BookCheck,
  BookMarked,
  ChevronDown,
  ChevronRight,
  CloudUpload,
  FolderGit2,
  GitBranch,
  GitCommitHorizontal,
  Loader2,
  MoreHorizontal,
  Package,
  RefreshCw
} from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger
} from '@/components/ui/dropdown-menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { isMacUserAgent } from '@/app-shell/platform/user-agent-platform'
import type { ScmSelectMode } from '@/lib/source-control/scm-view/scm-view-store'
import {
  useScmRepoStatusBar,
  type ScmRepoStatusBarModel
} from '@/components/status-bar/use-scm-repo-status-bar'
import { WorkspaceBranchPicker } from '../../branches/WorkspaceBranchPicker'
import { useScmRepoCopyStatus } from '../changes/use-scm-repo-copy-status'
import type { ScmRepo } from '../repos/scm-repo-types'
import { ScmWriteGateProvider, useScmWriteGate } from '../repos/scm-write-gate'
import type { ScmFolderRoot } from '../repos/use-scm-folder-root'
import { useScmRepoSummary } from '../repos/use-scm-repo-summary'
import { RepositoryRowMenu } from './repository-row-menu'
import { syncLabel } from './repository-sync-label'
import { repositoryClickMode, type RepositoryRepoRow } from './repository-rows'
import { submoduleActionsFor, type SubmoduleTasks } from './submodule-actions-menu'
import { useRepositoryActions } from './use-repository-actions'

const KIND_ICONS = {
  repository: BookMarked,
  submodule: Package,
  worktree: FolderGit2
} as const

// aria-disabled keeps a disabled control hoverable, so its title still names the reason.
const ROW_ACTION_CLASS =
  'flex h-4.5 shrink-0 items-center gap-0.5 rounded-sm px-1 text-2xs text-muted-foreground outline-none hover:bg-background/60 hover:text-foreground aria-disabled:cursor-default aria-disabled:opacity-50 aria-disabled:hover:bg-transparent'

export type RepositoryRowProps = {
  row: RepositoryRepoRow
  /** Position among focusable rows, for roving focus. */
  index: number
  selected: boolean
  /** The focused repository, which drives the views pane and status bar. */
  active: boolean
  tabbable: boolean
  /** VS Code swaps in the "selected" icon only when there is more than one repository. */
  showSelectedIcon: boolean
  folder: ScmFolderRoot | null
  refreshRepo: (key: string) => Promise<void>
  /** Reruns the folder scan: after excluding a repository. */
  onRescan: () => void
  submoduleTasks: SubmoduleTasks
  onSelect: (key: string, mode: ScmSelectMode) => void
  onToggleExpanded: (key: string, expanded: boolean) => void
  onFocusIndex: (index: number) => void
}

/** The picker itself, mounted on first use so idle rows carry only their trigger. */
function RepositoryBranchPicker({
  repo,
  repoId,
  target,
  branch,
  trigger,
  onLanded
}: {
  repo: ScmRepo
  repoId: string
  target: NonNullable<ScmRepo['target']>
  branch: string
  trigger: React.ReactElement
  onLanded: () => void
}): React.JSX.Element {
  const status = useScmRepoCopyStatus(repo)
  const host = useRef<HTMLSpanElement | null>(null)
  const opened = useRef(false)
  // The click that mounted the picker should also open it (once, even if effects rerun).
  useEffect(() => {
    if (!opened.current) {
      opened.current = true
      host.current?.querySelector('button')?.click()
    }
  }, [])
  return (
    <span ref={host} className="flex min-w-0">
      <WorkspaceBranchPicker
        worktreeId={repo.worktreeId}
        worktreePath={repo.worktreePath}
        hostId={repo.executionHostId}
        repoId={repoId}
        target={target}
        branch={branch}
        trigger={trigger}
        onLanded={onLanded}
        {...(status ? { status } : {})}
      />
    </span>
  )
}

function RepositoryBranchButton({
  repo,
  status
}: {
  repo: ScmRepo
  status: ScmRepoStatusBarModel
}): React.JSX.Element | null {
  const t = useTranslate()
  const gate = useScmWriteGate()
  const [mounted, setMounted] = useState(false)
  const { view, repoId, canWrite, onBranchLanded } = status
  const target = repo.target
  const canSwitch = gate.writable && canWrite && repoId !== null && target !== null
  // A disconnect unmounts the picker, closing an open popover so it cannot write.
  if (mounted && !canSwitch) {
    setMounted(false)
  }
  if (!view) {
    return null
  }
  const label = `${view.branch}${view.markers}`
  const Icon = view.detached ? GitCommitHorizontal : GitBranch
  const trigger = (
    <button
      type="button"
      tabIndex={-1}
      data-testid="scm-repo-branch"
      aria-disabled={canSwitch ? undefined : true}
      aria-label={t('sourceControl.branchPicker.switch', 'Switch branch: {{branch}}', {
        branch: view.branch
      })}
      title={gate.reason ?? label}
      className={cn(ROW_ACTION_CLASS, 'min-w-0 max-w-40')}
      onClick={() => {
        if (canSwitch && !mounted) {
          setMounted(true)
        }
      }}
    >
      <Icon className="size-3 shrink-0" />
      <span className="truncate">{label}</span>
    </button>
  )
  if (!mounted || !canSwitch || !repoId || !target) {
    return trigger
  }
  return (
    <RepositoryBranchPicker
      repo={repo}
      repoId={repoId}
      target={target}
      branch={view.branch}
      trigger={trigger}
      onLanded={onBranchLanded}
    />
  )
}

function RepositorySyncButton({
  repo,
  status,
  busy,
  onSync
}: {
  repo: ScmRepo
  status: ScmRepoStatusBarModel
  busy: boolean
  onSync: () => void
}): React.JSX.Element | null {
  const t = useTranslate()
  const gate = useScmWriteGate()
  const sync = status.view?.sync
  if (!sync) {
    return null
  }
  const label = syncLabel(sync, t)
  const blockedTitle = sync.blockedReason
    ? t('sourceControl.changes.noRemote', 'No remote is configured for this repository.')
    : null
  const running = busy || status.busyKind !== null
  const enabled =
    gate.writable && status.canWrite && repo.target !== null && !running && !blockedTitle
  const Icon = running
    ? Loader2
    : sync.action === 'publish'
      ? CloudUpload
      : sync.action === 'force_push'
        ? ArrowUpFromLine
        : RefreshCw
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          tabIndex={-1}
          data-testid={sync.action === 'publish' ? 'scm-repo-publish' : 'scm-repo-sync'}
          data-action={sync.action}
          aria-disabled={enabled ? undefined : true}
          aria-label={sync.counts ? `${label} ${sync.counts}` : label}
          className={ROW_ACTION_CLASS}
          onClick={() => {
            if (enabled) {
              onSync()
            }
          }}
        >
          <Icon className={cn('size-3 shrink-0', running && 'animate-spin')} />
          {sync.counts ? <span className="tabular-nums">{sync.counts}</span> : null}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={4}>
        {gate.reason ?? blockedTitle ?? label}
      </TooltipContent>
    </Tooltip>
  )
}

function RepositoryRowContent({
  row,
  index,
  selected,
  active,
  tabbable,
  showSelectedIcon,
  folder,
  refreshRepo,
  onRescan,
  submoduleTasks,
  onSelect,
  onToggleExpanded,
  onFocusIndex
}: RepositoryRowProps): React.JSX.Element {
  const t = useTranslate()
  const reasonId = useId()
  const gate = useScmWriteGate()
  const [menuOpen, setMenuOpen] = useState(false)
  const { repo } = row
  const summary = useScmRepoSummary(repo)
  const status = useScmRepoStatusBar(repo)
  const actions = useRepositoryActions({ repo, folder, refreshRepo, onExcluded: onRescan })
  const submodules = submoduleActionsFor(
    submoduleTasks,
    repo.key,
    repo.nested?.hasSubmodules && repo.target
      ? { target: repo.target, worktreeId: repo.worktreeId }
      : null,
    actions.writable
  )
  const runSync = (): void => {
    if (actions.writable()) {
      status.runSync()
    }
  }
  // Only plain repositories swap to a "selected" icon, as in VS Code.
  const KindIcon =
    repo.kind === 'repository' && showSelectedIcon && selected ? BookCheck : KIND_ICONS[repo.kind]
  const Chevron = row.expanded ? ChevronDown : ChevronRight
  const menuLabel = t('sourceControl.repositories.actions', 'Repository actions')

  return (
    <div
      role="treeitem"
      tabIndex={tabbable ? 0 : -1}
      aria-selected={selected}
      aria-current={active ? 'true' : undefined}
      aria-level={row.depth + 1}
      aria-expanded={row.expandable ? row.expanded : undefined}
      aria-disabled={repo.rootVerified === false ? true : undefined}
      aria-describedby={gate.reason ? reasonId : undefined}
      data-testid="folder-repo-row"
      data-row-index={index}
      data-repo-key={repo.key}
      data-relative-path={repo.nested?.relativePath ?? repo.worktreePath}
      data-submodule={repo.kind === 'submodule' ? 'true' : undefined}
      data-worktree={repo.kind === 'worktree' ? 'true' : undefined}
      data-current={active ? 'true' : undefined}
      title={repo.worktreePath}
      className={cn(
        'group/repo-row flex h-5.5 cursor-pointer items-center gap-1 pr-1 text-xs outline-none hover:bg-accent focus-visible:ring-1 focus-visible:ring-ring focus-visible:ring-inset',
        selected ? 'bg-accent/70 text-accent-foreground' : 'text-foreground',
        // The active row carries a bar so it stands out among several selected rows.
        active && 'bg-accent shadow-[inset_2px_0_0_0_var(--color-ring)]'
      )}
      style={{ paddingLeft: 4 + row.depth * 12 }}
      onClick={(event) => {
        if (repo.rootVerified === false) {
          return
        }
        onSelect(repo.key, repositoryClickMode(event, isMacUserAgent()))
      }}
      onContextMenu={(event) => {
        // Portaled menus and popovers bubble through React here; only the row's own DOM opens its menu.
        if (!(event.target instanceof Node) || !event.currentTarget.contains(event.target)) {
          return
        }
        event.preventDefault()
        setMenuOpen(true)
      }}
      onDoubleClick={() => {
        if (row.expandable) {
          onToggleExpanded(repo.key, !row.expanded)
        }
      }}
      onFocus={(event) => {
        if (event.target === event.currentTarget) {
          onFocusIndex(index)
        }
      }}
    >
      {gate.reason ? (
        <span id={reasonId} className="sr-only">
          {gate.reason}
        </span>
      ) : null}
      {row.expandable ? (
        <button
          type="button"
          tabIndex={-1}
          aria-label={
            row.expanded
              ? t('sourceControl.repositories.collapse', 'Collapse')
              : t('sourceControl.repositories.expand', 'Expand')
          }
          className="flex size-4 shrink-0 items-center justify-center text-muted-foreground"
          onClick={(event) => {
            event.stopPropagation()
            onToggleExpanded(repo.key, !row.expanded)
          }}
          onDoubleClick={(event) => event.stopPropagation()}
        >
          <Chevron className="size-4" />
        </button>
      ) : (
        <span className="size-4 shrink-0" />
      )}
      <KindIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
      <span className="min-w-0 shrink truncate font-semibold">{repo.name}</span>
      {row.description ? (
        <span className="min-w-0 shrink-[2] truncate text-2xs text-muted-foreground">
          {row.description}
        </span>
      ) : null}
      {repo.hostLabel ? (
        <span className="min-w-0 shrink-[2] truncate text-2xs text-muted-foreground">
          {repo.hostLabel}
        </span>
      ) : null}
      {/* Row controls act on this repository without changing the selection or expansion. */}
      <div
        className="ml-auto flex min-w-0 shrink-0 items-center gap-0.5"
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => event.stopPropagation()}
      >
        <RepositoryBranchButton repo={repo} status={status} />
        <RepositorySyncButton repo={repo} status={status} busy={actions.busy} onSync={runSync} />
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <Tooltip>
            <TooltipTrigger asChild>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  tabIndex={-1}
                  data-testid="folder-repo-actions"
                  data-repo={repo.nested?.relativePath ?? repo.worktreePath}
                  aria-label={menuLabel}
                  aria-busy={submodules.task !== null || actions.busy}
                  className={cn(ROW_ACTION_CLASS, 'size-4.5 justify-center px-0')}
                >
                  {submodules.task ? (
                    <Loader2 className="size-3.5 animate-spin" />
                  ) : (
                    <MoreHorizontal className="size-3.5" />
                  )}
                </button>
              </DropdownMenuTrigger>
            </TooltipTrigger>
            <TooltipContent side="top" sideOffset={4}>
              {menuLabel}
            </TooltipContent>
          </Tooltip>
          <DropdownMenuContent align="end" className="min-w-[200px]">
            <RepositoryRowMenu
              repo={repo}
              summary={summary}
              actions={actions}
              status={status}
              onSync={runSync}
              submodules={repo.nested?.hasSubmodules ? submodules : null}
            />
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  )
}

/** One repository row (22px): icon, bold name, parent folder only for duplicate names, branch, sync, "…". */
export function RepositoryRow(props: RepositoryRowProps): React.JSX.Element {
  return (
    <ScmWriteGateProvider repo={props.row.repo}>
      <RepositoryRowContent {...props} />
    </ScmWriteGateProvider>
  )
}
