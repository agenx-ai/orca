import React, { useEffect, useMemo, useRef, useState } from 'react'
import { ChevronsUpDown, GitGraph } from 'lucide-react'
import {
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger
} from '@/components/ui/dropdown-menu'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'
import { isImeOwnedKeyboardEvent } from '@/lib/text-input/ime/ime-composition-keyboard-event'
import type { GitHistoryItem } from '../../../../../../../shared/git/history/git-history-types'
import type { GitHistoryPanelState } from '../../sync/use-git-history'
import { formatGitHistoryAge } from '../../sync/git-history-format'
import { formatSourceControlRefLabel } from '../../panel/branch-context-stats'
import {
  ALL_CHANGES_SCOPE,
  changeScopeKey,
  commitScopeFromPage,
  shortCommitId,
  type SourceControlChangeScope
} from '../../panel/change-scope'

const COMMIT_FILTER_THRESHOLD = 10
const MENU_ITEM_SELECTOR = '[role="menuitemradio"], [role="menuitem"]'

/** What the pane's scope submenu renders; the focused repo's section publishes it. */
export type ScmChangesScopeMenuData = {
  scope: SourceControlChangeScope
  onScopeChange: (scope: SourceControlChangeScope) => void
  /** Whether this repo's submenu is open; its section stays live while it is. */
  menuOpen: boolean
  onOpenChange: (open: boolean) => void
  baseRef: string | null
  onChangeBaseRef: () => void
  allDetail: string
  uncommittedDetail: string
  historyContextKey: string
  historyState: GitHistoryPanelState
  graphSupported: boolean
  onOpenGitGraph: () => void
  onRetry: () => void
}

export function fileCountLabel(t: Translate, count: number): string {
  return t('auto.components.right.sidebar.SourceControl.scopeFileCount', '{{count}} files', {
    count,
    defaultValue_one: '{{count}} file'
  })
}

function commitCountLabel(t: Translate, count: number): string {
  return t('auto.components.right.sidebar.SourceControl.scopeCommitCount', '{{count}} commits', {
    count,
    defaultValue_one: '{{count}} commit'
  })
}

export function allScopeDetail(t: Translate, files: number, commitsAhead: number): string {
  return commitsAhead > 0
    ? `${fileCountLabel(t, files)} · ${commitCountLabel(t, commitsAhead)}`
    : fileCountLabel(t, files)
}

export function uncommittedScopeDetail(t: Translate, files: number): string {
  return files > 0
    ? fileCountLabel(t, files)
    : t('auto.components.right.sidebar.SourceControl.scopeNone', 'None')
}

export function commitMetaLine(item: GitHistoryItem, intlLocale: string): string {
  return [shortCommitId(item), item.author, formatGitHistoryAge(item.timestamp, intlLocale)]
    .filter(Boolean)
    .join(' · ')
}

/** The current scope in words, for the pane title and the submenu trigger. */
export function scmChangesScopeLabel(t: Translate, scope: SourceControlChangeScope): string {
  if (scope.kind === 'commit') {
    return scope.commit.subject
  }
  return scope.kind === 'uncommitted'
    ? t('auto.components.right.sidebar.SourceControl.scopeUncommitted', 'Uncommitted')
    : t('auto.components.right.sidebar.SourceControl.scopeAllChanges', 'All changes')
}

function ScopeItemText({ title, detail }: { title: string; detail?: string }): React.JSX.Element {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
      <span className="truncate">{title}</span>
      {detail ? <span className="truncate text-2xs text-muted-foreground">{detail}</span> : null}
    </span>
  )
}

function moveThroughCommitFilter(
  event: React.KeyboardEvent<HTMLDivElement>,
  input: HTMLInputElement | null
): void {
  if (!input || isImeOwnedKeyboardEvent(event) || !(event.target instanceof HTMLElement)) {
    return
  }
  const down = event.key === 'ArrowDown'
  if (!down && event.key !== 'ArrowUp') {
    return
  }
  let above: HTMLElement | undefined
  let below: HTMLElement | undefined
  for (const item of event.currentTarget.querySelectorAll<HTMLElement>(MENU_ITEM_SELECTOR)) {
    if (item.hasAttribute('data-disabled')) {
      continue
    }
    if (item.compareDocumentPosition(input) & Node.DOCUMENT_POSITION_FOLLOWING) {
      above = item
    } else {
      below = item
      break
    }
  }
  const row = event.target.closest(MENU_ITEM_SELECTOR)
  const destination =
    event.target === input
      ? down
        ? below
        : above
      : (down && row === above) || (!down && row === below)
        ? input
        : null
  if (destination) {
    event.preventDefault()
    event.stopPropagation()
    destination.focus()
  }
}

/** The scope radio group and commit picker; shared by the submenu and its tests. */
export function ScmChangesScopeMenuContent({
  data
}: {
  data: ScmChangesScopeMenuData
}): React.JSX.Element {
  const t = useTranslate()
  const intlLocale = useIntlLocale()
  const [query, setQuery] = useState('')
  const [queryContextKey, setQueryContextKey] = useState(data.historyContextKey)
  if (queryContextKey !== data.historyContextKey) {
    setQueryContextKey(data.historyContextKey)
    setQuery('')
  }
  const filterRef = useRef<HTMLInputElement>(null)
  const result = data.historyState.result
  const commits = useMemo(() => result?.items ?? [], [result])
  const normalizedQuery = query.trim().toLowerCase()
  const visibleCommits = useMemo(
    () =>
      normalizedQuery
        ? commits.filter(
            (item) =>
              item.subject.toLowerCase().includes(normalizedQuery) ||
              item.id.startsWith(normalizedQuery) ||
              (item.author ?? '').toLowerCase().includes(normalizedQuery)
          )
        : commits,
    [commits, normalizedQuery]
  )
  const commitsById = useMemo(() => new Map(commits.map((item) => [item.id, item])), [commits])
  // Plain HEAD pages (no base, older host, branch is its own base) read as Recent commits.
  const commitsLabel = result?.branch
    ? t('auto.components.right.sidebar.SourceControl.scopeBranchCommits', 'Commits on this branch')
    : t('auto.components.right.sidebar.SourceControl.scopeRecentCommits', 'Recent commits')

  return (
    <div
      data-testid="scm-changes-scope-menu"
      onKeyDownCapture={(event) => moveThroughCommitFilter(event, filterRef.current)}
    >
      {data.baseRef ? (
        <>
          <DropdownMenuItem onSelect={data.onChangeBaseRef}>
            <span className="min-w-0 flex-1 truncate">
              {t(
                'auto.components.right.sidebar.SourceControl.scopeCompareTo',
                'Compare to {{ref}}',
                { ref: formatSourceControlRefLabel(data.baseRef) }
              )}
            </span>
            <ChevronsUpDown className="size-3 text-muted-foreground" />
          </DropdownMenuItem>
          <DropdownMenuSeparator />
        </>
      ) : null}
      <DropdownMenuRadioGroup
        value={changeScopeKey(data.scope)}
        onValueChange={(value) => {
          if (value === 'all') {
            data.onScopeChange(ALL_CHANGES_SCOPE)
          } else if (value === 'uncommitted') {
            data.onScopeChange({ kind: 'uncommitted' })
          } else {
            const commit = commitsById.get(value.slice('commit:'.length))
            if (commit && result) {
              data.onScopeChange(commitScopeFromPage(commit, result))
            }
          }
        }}
      >
        <DropdownMenuRadioItem value="all" className="items-start">
          <ScopeItemText
            title={t('auto.components.right.sidebar.SourceControl.scopeAllChanges', 'All changes')}
            detail={data.allDetail}
          />
        </DropdownMenuRadioItem>
        <DropdownMenuRadioItem value="uncommitted" className="items-start">
          <ScopeItemText
            title={t('auto.components.right.sidebar.SourceControl.scopeUncommitted', 'Uncommitted')}
            detail={data.uncommittedDetail}
          />
        </DropdownMenuRadioItem>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{commitsLabel}</DropdownMenuLabel>
        {commits.length > COMMIT_FILTER_THRESHOLD || query.length > 0 ? (
          <div className="px-1.5 pb-1">
            <input
              ref={filterRef}
              type="text"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                // Keep menu typeahead from moving focus off the field while typing.
                if (event.key !== 'Escape' && event.key !== 'Tab') {
                  event.stopPropagation()
                }
              }}
              placeholder={t(
                'auto.components.right.sidebar.SourceControl.scopeFilterCommits',
                'Filter commits'
              )}
              aria-label={t(
                'auto.components.right.sidebar.SourceControl.scopeFilterCommits',
                'Filter commits'
              )}
              className="h-6 w-full rounded-md border border-input bg-transparent px-2 text-xs outline-none placeholder:text-muted-foreground focus-visible:border-ring"
            />
          </div>
        ) : null}
        {visibleCommits.map((item) => (
          <DropdownMenuRadioItem key={item.id} value={`commit:${item.id}`} className="items-start">
            <ScopeItemText title={item.subject} detail={commitMetaLine(item, intlLocale)} />
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
      {data.historyState.status === 'error' ? (
        <div className="flex items-center gap-2 px-2.5 py-1 text-xs text-muted-foreground">
          <span className="min-w-0 flex-1 truncate" title={data.historyState.error}>
            {t(
              'auto.components.right.sidebar.SourceControl.scopeCommitsFailed',
              "Couldn't load commits."
            )}
          </span>
          <DropdownMenuItem
            className="shrink-0"
            onSelect={(event) => {
              // Retry in place; closing the menu would hide the result it fetches.
              event.preventDefault()
              data.onRetry()
            }}
          >
            {t('auto.components.right.sidebar.SourceControl.scopeRetryCommits', 'Retry')}
          </DropdownMenuItem>
        </div>
      ) : visibleCommits.length === 0 ? (
        <div className="px-2.5 py-1 text-xs text-muted-foreground">
          {!result
            ? t(
                'auto.components.right.sidebar.SourceControl.scopeLoadingCommits',
                'Loading commits…'
              )
            : normalizedQuery
              ? t(
                  'auto.components.right.sidebar.SourceControl.scopeNoMatchingCommits',
                  'No matching commits'
                )
              : result.branch
                ? t(
                    'auto.components.right.sidebar.SourceControl.scopeNoBranchCommitsYet',
                    'No commits on this branch yet'
                  )
                : t(
                    'auto.components.right.sidebar.SourceControl.scopeNoCommitsYet',
                    'No commits yet'
                  )}
        </div>
      ) : null}
      <DropdownMenuSeparator />
      <DropdownMenuItem disabled={!data.graphSupported} onSelect={data.onOpenGitGraph}>
        <GitGraph className="size-3.5 text-muted-foreground" />
        {t(
          'auto.components.right.sidebar.SourceControl.scopeOlderHistory',
          'Older history in Git Graph'
        )}
      </DropdownMenuItem>
    </div>
  )
}

/** The Changes pane "…" menu's Scope submenu: all changes, uncommitted, or a picked commit. */
export function ScmChangesScopeSubMenu({
  data
}: {
  data: ScmChangesScopeMenuData
}): React.JSX.Element {
  const t = useTranslate()
  const { onOpenChange } = data
  // Unmounting with the parent menu does not always report a close; the section must go idle.
  useEffect(() => () => onOpenChange(false), [onOpenChange])
  return (
    <DropdownMenuSub onOpenChange={data.onOpenChange}>
      <DropdownMenuSubTrigger data-testid="scm-changes-scope-trigger">
        {t('sourceControl.changes.scopeMenu', 'Scope')}
        <span className="min-w-0 truncate text-muted-foreground">
          {scmChangesScopeLabel(t, data.scope)}
        </span>
      </DropdownMenuSubTrigger>
      <DropdownMenuSubContent
        scrollable
        collisionPadding={8}
        className="w-[min(340px,calc(100vw-16px))]"
      >
        <ScmChangesScopeMenuContent data={data} />
      </DropdownMenuSubContent>
    </DropdownMenuSub>
  )
}
