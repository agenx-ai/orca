import { useCallback, useRef, useState, type KeyboardEvent, type ReactElement } from 'react'
import { GitCommitHorizontal, History } from 'lucide-react'
import CommentMarkdown, {
  type CommentMarkdownExtension
} from '@/components/comment-markdown/CommentMarkdown'
import { openGitGraphCommit } from '@/components/editor/git-graph/git-graph-tab-controllers'
import { HoverCard, HoverCardContent, HoverCardTrigger } from '@/components/ui/hover-card'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import {
  formatGitCommitMessage,
  formatGitCommitStats,
  formatGitCommitTime
} from '@/lib/source-control/git-commit-hover-format'
import { gitGraphUpdateMessage } from '@/lib/source-control/graph/git-graph-tab'
import type { GitBranchChangeEntry } from '../../../../../../../../shared/git/diff/git-diff-compare-types'
import type { GitHistoryItem } from '../../../../../../../../shared/git/history/git-history-types'
import type { GitRemoteEntry } from '../../../../../../../../shared/git/remotes/git-remote-entry'
import type { GitHistoryCommitFilesState } from '../../../sync/git-history-commit-files'
import { useGitGraphSupport } from '../../../sync/git-graph-open-button'
import type { ScmRepo } from '../../repos/scm-repo-types'
import { useScmInlineActionContext } from '../scm-inline-action-context'
import { GitAuthorAvatar } from '../git-author-avatar'
import { CommitHoverRefs, isCommitHoverRef } from './commit-hover-refs'

const commitMarkdown: CommentMarkdownExtension = {
  remarkPlugins: [],
  sanitizeAttributes: {},
  components: { img: () => null }
}

function CommitHoverHeader({
  item,
  author,
  now
}: {
  item: GitHistoryItem
  author: string | undefined
  now: number
}) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const time =
    item.timestamp === undefined
      ? null
      : formatGitCommitTime({
          timestamp: item.timestamp,
          committerTimestamp: item.committerTimestamp,
          now,
          locale,
          t
        })
  const authorName = item.author?.trim() || author
  const authorEmail = item.authorEmail?.trim() || ''
  return (
    <div className="flex items-center gap-2">
      <GitAuthorAvatar name={item.author} email={item.authorEmail} size={32} />
      <div className="min-w-0 space-y-0.5 [overflow-wrap:anywhere]">
        {authorName || authorEmail ? (
          <div className="flex flex-wrap items-baseline gap-x-1 select-text">
            {authorName ? <strong className="text-theme-accent">{authorName}</strong> : null}
            {authorEmail ? (
              <span className="text-muted-foreground">{`<${authorEmail}>`}</span>
            ) : null}
          </div>
        ) : null}
        {time ? (
          <div className="flex flex-wrap items-baseline gap-x-1">
            <span className="inline-flex items-center gap-1">
              <History className="size-3 shrink-0" aria-hidden="true" />
              {time.relative}
            </span>
            <em>({time.absolute})</em>
          </div>
        ) : null}
      </div>
    </div>
  )
}

function CommitHoverStats({
  item,
  entries,
  repo,
  dismiss
}: {
  item: GitHistoryItem
  entries: readonly GitBranchChangeEntry[]
  repo: ScmRepo
  dismiss: () => void
}) {
  const t = useTranslate()
  const { support } = useGitGraphSupport(repo.worktreeId, true, repo.executionHostId)
  const stats = formatGitCommitStats(entries, t)
  return (
    <div
      className="flex flex-wrap items-baseline gap-x-1.5 gap-y-1"
      data-testid="scm-commit-hover-stats"
    >
      <button
        type="button"
        className="inline-flex items-center gap-1 rounded-[3px] bg-chat-inline-code-surface px-1 font-mono text-theme-accent enabled:hover:underline"
        disabled={support !== true}
        title={
          support === false
            ? gitGraphUpdateMessage(repo.worktreeId, t, repo.executionHostId)
            : undefined
        }
        onClick={() => {
          dismiss()
          void openGitGraphCommit(repo.worktreeId, repo.executionHostId, item.id)
        }}
      >
        <GitCommitHorizontal className="size-3.5 shrink-0" aria-hidden="true" />
        {item.id.slice(0, 7)}
      </button>
      <code className="rounded-[3px] bg-chat-inline-code-surface px-1">
        <span className="text-[color:var(--git-decoration-added)]">+{stats.added}</span>{' '}
        <span className="text-[color:var(--git-decoration-modified)]">~{stats.modified}</span>{' '}
        <span className="text-[color:var(--git-decoration-deleted)]">-{stats.deleted}</span>
      </code>
      <span>({stats.files})</span>
      <span>
        <span className="text-[color:var(--git-decoration-added)]">{stats.insertions}</span>
        {', '}
        <span className="text-[color:var(--git-decoration-deleted)]">{stats.deletions}</span>
      </span>
    </div>
  )
}

const isMacPlatform = (): boolean => navigator.userAgent.includes('Mac')

/** `aria-keyshortcuts` for the row key that opens and enters its commit card. */
export function commitHoverKeyShortcuts(): string {
  return isMacPlatform() ? 'Meta+I' : 'Control+I'
}

export function CommitHoverCard({
  children,
  item,
  author,
  now,
  currentRefId,
  entries,
  repo,
  onLoad
}: {
  children: ReactElement
  item: GitHistoryItem
  author: string | undefined
  now: number
  currentRefId?: string
  entries: GitHistoryCommitFilesState | undefined
  repo: ScmRepo
  onLoad: (item: GitHistoryItem) => void
}) {
  const t = useTranslate()
  const [open, setOpen] = useState(false)
  const [entered, setEntered] = useState(false)
  const contentRef = useRef<HTMLDivElement>(null)
  // Entered by keyboard: the trigger's blur and pointer timers must not close it.
  const keyboardRef = useRef(false)
  const rowRef = useRef<HTMLElement | null>(null)
  // Focus returning to the row after Esc would reopen the card through the trigger's focus handler.
  const suppressReopenRef = useRef(false)
  const returnFocusRef = useRef<HTMLElement | null>(null)
  const { remotes, remotesPending } = useScmInlineActionContext()
  const [readyRemotes, setReadyRemotes] = useState<readonly GitRemoteEntry[] | null>(null)
  const refs = (item.references ?? []).filter(isCommitHoverRef)
  const needsRemotes = refs.some((ref) => ref.category === 'remote branches')
  if (
    open &&
    readyRemotes === null &&
    entries?.status === 'ready' &&
    (!needsRemotes || !remotesPending)
  ) {
    setReadyRemotes(remotes ?? [])
  }
  const isMac = isMacPlatform()
  const changeOpen = (next: boolean): void => {
    if (next ? suppressReopenRef.current : keyboardRef.current) {
      return
    }
    setOpen(next)
    if (next) {
      onLoad(item)
    } else {
      setReadyRemotes(null)
    }
  }
  const leaveKeyboard = (): void => {
    keyboardRef.current = false
    setEntered(false)
  }
  const close = (): void => {
    leaveKeyboard()
    changeOpen(false)
  }
  const closeToRow = (): void => {
    close()
    suppressReopenRef.current = true
    // An inline action unmounts once the row loses focus; its row's main button stays.
    const target = returnFocusRef.current?.isConnected
      ? returnFocusRef.current
      : rowRef.current?.querySelector('button')
    target?.focus()
  }
  // Presence mounts the card a render after `open` flips, so focus it as it attaches.
  const attachContent = useCallback((node: HTMLDivElement | null) => {
    contentRef.current = node
    if (node && keyboardRef.current) {
      node.focus({ preventScroll: true })
    }
  }, [])
  // VS Code's Show Hover is Ctrl+K Ctrl+I; Mod+K is Orca's palette, so the row takes Mod+I.
  const openFromKeyboard = (event: KeyboardEvent<HTMLElement>): void => {
    const mod = isMac ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey
    // `code` covers layouts whose I key types another letter.
    const keyI = event.key.toLowerCase() === 'i' || event.code === 'KeyI'
    if (event.defaultPrevented || !mod || event.shiftKey || event.altKey || !keyI) {
      return
    }
    event.preventDefault()
    returnFocusRef.current = event.target instanceof HTMLElement ? event.target : null
    rowRef.current = event.currentTarget
    suppressReopenRef.current = false
    keyboardRef.current = true
    setEntered(true)
    if (!open) {
      changeOpen(true)
    }
    // Already mounted (open or still animating out): no attach will follow.
    contentRef.current?.focus({ preventScroll: true })
  }
  // Radix marks the card's controls tabindex=-1 on every render, so Tab cycles them by hand.
  const handleContentKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (!keyboardRef.current) {
      return
    }
    // Radix gives Escape only to the topmost card; a card hovered later must not take it.
    if (event.key === 'Escape') {
      event.preventDefault()
      closeToRow()
      return
    }
    if (event.key !== 'Tab') {
      return
    }
    event.preventDefault()
    const items = [
      ...event.currentTarget.querySelectorAll<HTMLElement>('a[href], button:not(:disabled)')
    ]
    if (items.length === 0) {
      return
    }
    const index =
      document.activeElement instanceof HTMLElement ? items.indexOf(document.activeElement) : -1
    const next = event.shiftKey
      ? (index <= 0 ? items.length : index) - 1
      : (index + 1) % items.length
    items[next].focus()
  }
  return (
    <HoverCard open={open} openDelay={isMac ? 1500 : 500} onOpenChange={changeOpen}>
      <HoverCardTrigger
        asChild
        onKeyDown={openFromKeyboard}
        onPointerEnter={() => {
          suppressReopenRef.current = false
        }}
        onBlur={() => {
          suppressReopenRef.current = false
        }}
      >
        {children}
      </HoverCardTrigger>
      <HoverCardContent
        ref={attachContent}
        tabIndex={-1}
        // Non-modal: the row and the rest of the panel stay reachable.
        role={entered ? 'dialog' : undefined}
        aria-label={entered ? item.subject : undefined}
        side="left"
        align="start"
        collisionPadding={8}
        variant="commit-details"
        data-testid="scm-commit-hover"
        onKeyDown={handleContentKeyDown}
        onEscapeKeyDown={(event) => {
          const target = event.target
          // The card holding keyboard focus closes itself from its own keydown.
          if (
            keyboardRef.current ||
            (target instanceof Element &&
              !contentRef.current?.contains(target) &&
              target.closest('[data-slot="hover-card-content"]'))
          ) {
            event.preventDefault()
          }
        }}
        onPointerDownOutside={leaveKeyboard}
        onBlur={(event) => {
          const next = event.relatedTarget
          if (keyboardRef.current && next instanceof Node && !event.currentTarget.contains(next)) {
            close()
          }
        }}
      >
        <div className="space-y-2">
          <div className="space-y-1">
            <CommitHoverHeader item={item} author={author} now={now} />
            {entries?.status === 'error' ? (
              <span className="block text-destructive" role="status">
                {entries.error}
              </span>
            ) : entries?.status === 'ready' && readyRemotes !== null ? (
              <CommitHoverStats item={item} entries={entries.entries} repo={repo} dismiss={close} />
            ) : (
              <span className="block text-muted-foreground" role="status">
                {t('sourceControl.views.loading', 'Loading…')}
              </span>
            )}
          </div>
          <CommentMarkdown
            className="[&_.comment-md-p]:block [&_.comment-md-p+.comment-md-p]:mt-1 [&_a]:text-theme-accent"
            content={formatGitCommitMessage(item.message || item.subject)}
            allowRawHtml={false}
            renderMermaid={false}
            extension={commitMarkdown}
          />
          {entries?.status === 'ready' && readyRemotes !== null ? (
            <CommitHoverRefs refs={refs} currentRefId={currentRefId} remotes={readyRemotes} />
          ) : null}
        </div>
      </HoverCardContent>
    </HoverCard>
  )
}
