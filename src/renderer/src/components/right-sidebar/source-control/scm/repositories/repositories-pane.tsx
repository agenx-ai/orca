import { useRef, useState } from 'react'
import { Package } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/class-names'
import { useTranslate } from '@/i18n/use-translate'
import { isMacUserAgent } from '@/app-shell/platform/user-agent-platform'
import { useScmSelection, useScmViewStore } from '@/lib/source-control/scm-view/scm-view-store'
import type { ScmFolderRoot } from '../repos/use-scm-folder-root'
import { RepositoryRow } from './repository-row'
import type { SubmoduleTasks } from './submodule-actions-menu'
import {
  repositoryRowKey,
  type RepositoryRepoRow,
  type RepositoryRow as Row,
  type RepositoryUninitializedRow
} from './repository-rows'

export type RepositoryNotice = {
  id: string
  tone: 'muted' | 'warning' | 'error'
  text: string
  action?: { label: string; onClick: () => void }
  /** Overrides `scm-repos-notice-${id}`, keeping a testid the folder panel already used. */
  testId?: string
}

function NoticeLine({ notice }: { notice: RepositoryNotice }): React.JSX.Element {
  return (
    <div
      data-testid={notice.testId ?? `scm-repos-notice-${notice.id}`}
      className={cn(
        'flex min-h-5.5 items-center gap-2 px-2 text-2xs',
        notice.tone === 'error'
          ? 'text-destructive'
          : notice.tone === 'warning'
            ? 'text-status-warning-text'
            : 'text-muted-foreground'
      )}
    >
      <span className="min-w-0 flex-1 truncate" title={notice.text}>
        {notice.text}
      </span>
      {notice.action ? (
        <Button
          type="button"
          size="xs"
          variant="ghost"
          className="h-4.5 shrink-0"
          onClick={notice.action.onClick}
        >
          {notice.action.label}
        </Button>
      ) : null}
    </div>
  )
}

function UninitializedSubmoduleRow({
  row
}: {
  row: RepositoryUninitializedRow
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      role="treeitem"
      aria-selected={false}
      aria-disabled="true"
      aria-level={row.depth + 1}
      data-testid="scm-repo-uninitialized-submodule"
      data-relative-path={row.relativePath}
      title={row.relativePath}
      className="flex h-5.5 items-center gap-1 pr-1 text-xs text-muted-foreground"
      style={{ paddingLeft: 4 + row.depth * 12 }}
    >
      <span className="size-4 shrink-0" />
      <Package aria-hidden="true" className="size-4 shrink-0 opacity-60" />
      <span className="min-w-0 truncate font-semibold">{row.name}</span>
      <span className="min-w-0 truncate text-2xs">
        {t('sourceControl.repositories.notInitialized', 'Not initialized')}
      </span>
    </div>
  )
}

function isRepoRow(row: Row): row is RepositoryRepoRow {
  return row.kind === 'repo'
}

/**
 * The Repositories pane body: a multi-select tree with roving focus. The selection decides which
 * repositories Changes shows; the focused (active) repository drives the views pane and status bar.
 */
export function RepositoriesPane({
  rows,
  notices,
  repoCount,
  folder,
  refreshRepo,
  onRescan,
  submoduleTasks,
  onToggleExpanded
}: {
  rows: readonly Row[]
  /** Scan state and errors; leading notices render above the rows. */
  notices: { leading: RepositoryNotice[]; trailing: RepositoryNotice[] }
  repoCount: number
  folder: ScmFolderRoot | null
  refreshRepo: (key: string) => Promise<void>
  onRescan: () => void
  /** Kept above the pane so a task survives collapsing its row or the pane. */
  submoduleTasks: SubmoduleTasks
  onToggleExpanded: (key: string, expanded: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  const treeRef = useRef<HTMLDivElement | null>(null)
  const { selectedKeys, activeKey } = useScmSelection()
  const selectRepo = useScmViewStore((state) => state.selectRepo)
  const focusRepo = useScmViewStore((state) => state.focusRepo)
  const [focusedKey, setFocusedKey] = useState<string | null>(null)
  const navRows = rows.filter(isRepoRow)
  const orderedKeys = navRows.map((row) => row.key)
  const indexByKey = new Map(orderedKeys.map((key, index) => [key, index] as const))
  const selected = new Set(selectedKeys)
  const focusIndex = indexByKey.get(focusedKey ?? '') ?? indexByKey.get(activeKey ?? '') ?? 0
  const isMac = isMacUserAgent()

  const selectableRow = (key: string): boolean => {
    const row = navRows.find((candidate) => candidate.key === key)
    return row !== undefined && row.repo.rootVerified !== false
  }

  const select = (key: string, mode: Parameters<typeof selectRepo>[1]): void => {
    if (!selectableRow(key)) {
      return
    }
    setFocusedKey(key)
    selectRepo(key, mode, orderedKeys)
  }

  const focusRow = (index: number): void => {
    const key = orderedKeys[index]
    if (key === undefined) {
      return
    }
    setFocusedKey(key)
    treeRef.current?.querySelector<HTMLElement>(`[data-row-index="${index}"]`)?.focus()
  }

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>): void => {
    // Only keys pressed on a row itself; row controls keep their own keys.
    const rowElement = event.target instanceof HTMLElement ? event.target : null
    if (!rowElement?.dataset.rowIndex) {
      return
    }
    const index = Number(rowElement.dataset.rowIndex)
    const result = repositoryRowKey(
      event.key,
      { shift: event.shiftKey, primary: isMac ? event.metaKey : event.ctrlKey },
      navRows,
      index
    )
    if (!result) {
      return
    }
    event.preventDefault()
    if (result.kind === 'focus') {
      focusRow(result.index)
      const key = orderedKeys[result.index]
      if (key === undefined || !selectableRow(key)) {
        return
      }
      // Focus makes the repository active (views pane, status bar) without changing the selection.
      if (result.select) {
        selectRepo(key, result.select, orderedKeys)
      } else {
        focusRepo(key)
      }
    } else if (result.kind === 'select') {
      select(orderedKeys[index]!, result.mode)
    } else {
      onToggleExpanded(orderedKeys[index]!, result.expanded)
    }
  }

  return (
    <div className="flex min-h-full flex-col">
      {notices.leading.map((notice) => (
        <NoticeLine key={notice.id} notice={notice} />
      ))}
      <div
        ref={treeRef}
        role="tree"
        aria-label={t('sourceControl.repositories.title', 'Repositories')}
        aria-multiselectable="true"
        data-testid="scm-repositories-tree"
        onKeyDown={onKeyDown}
      >
        {rows.map((row) => {
          if (row.kind === 'uninitialized') {
            return <UninitializedSubmoduleRow key={row.key} row={row} />
          }
          const index = indexByKey.get(row.key) ?? -1
          return (
            <RepositoryRow
              key={row.key}
              row={row}
              index={index}
              selected={selected.has(row.key)}
              active={row.key === activeKey}
              tabbable={index === focusIndex}
              showSelectedIcon={repoCount > 1}
              folder={folder}
              refreshRepo={refreshRepo}
              onRescan={onRescan}
              submoduleTasks={submoduleTasks}
              onSelect={select}
              onToggleExpanded={onToggleExpanded}
              onFocusIndex={(focused) => setFocusedKey(orderedKeys[focused] ?? null)}
            />
          )
        })}
      </div>
      {notices.trailing.map((notice) => (
        <NoticeLine key={notice.id} notice={notice} />
      ))}
    </div>
  )
}
