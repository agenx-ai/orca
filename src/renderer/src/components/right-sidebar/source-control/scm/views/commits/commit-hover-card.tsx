import { useState, type ReactElement } from 'react'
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
import type {
  GitHistoryItem,
  GitHistoryItemRef
} from '../../../../../../../../shared/git/history/git-history-types'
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

function CommitHoverDetails({
  item,
  author,
  now,
  entries,
  refs,
  currentRefId,
  remotes,
  repo,
  dismiss
}: {
  item: GitHistoryItem
  author: string | undefined
  now: number
  entries: readonly GitBranchChangeEntry[]
  refs: readonly GitHistoryItemRef[]
  currentRefId?: string
  remotes: readonly GitRemoteEntry[]
  repo: ScmRepo
  dismiss: () => void
}) {
  const t = useTranslate()
  const locale = useIntlLocale()
  const { support } = useGitGraphSupport(repo.worktreeId, true, repo.executionHostId)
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
  const stats = formatGitCommitStats(entries, t)
  return (
    <div className="space-y-2">
      <div className="space-y-1">
        <div className="flex items-center gap-2">
          <GitAuthorAvatar name={item.author} email={item.authorEmail} size={32} />
          <div className="flex flex-wrap items-baseline gap-x-1 [overflow-wrap:anywhere]">
            {author ? <strong className="text-theme-accent">{author}</strong> : null}
            {time ? (
              <>
                <span className="inline-flex items-center gap-1">
                  <History className="size-3 shrink-0" aria-hidden="true" />
                  {time.relative}
                </span>
                <em>({time.absolute})</em>
              </>
            ) : null}
          </div>
        </div>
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
      </div>
      <CommentMarkdown
        className="[&_.comment-md-p]:block [&_.comment-md-p+.comment-md-p]:mt-1 [&_a]:text-theme-accent"
        content={formatGitCommitMessage(item.message || item.subject)}
        allowRawHtml={false}
        renderMermaid={false}
        extension={commitMarkdown}
      />
      <CommitHoverRefs refs={refs} currentRefId={currentRefId} remotes={remotes} />
    </div>
  )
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
  const changeOpen = (next: boolean): void => {
    setOpen(next)
    if (next) {
      onLoad(item)
    } else {
      setReadyRemotes(null)
    }
  }
  return (
    <HoverCard
      open={open}
      openDelay={navigator.userAgent.includes('Mac') ? 1500 : 500}
      onOpenChange={changeOpen}
    >
      <HoverCardTrigger asChild>{children}</HoverCardTrigger>
      <HoverCardContent
        side="left"
        align="start"
        collisionPadding={8}
        variant="commit-details"
        data-testid="scm-commit-hover"
      >
        {entries?.status === 'error' ? (
          <span className="text-destructive" role="status">
            {entries.error}
          </span>
        ) : entries?.status === 'ready' && readyRemotes !== null ? (
          <CommitHoverDetails
            item={item}
            author={author}
            now={now}
            entries={entries.entries}
            refs={refs}
            currentRefId={currentRefId}
            remotes={readyRemotes}
            repo={repo}
            dismiss={() => changeOpen(false)}
          />
        ) : (
          <span role="status">{t('sourceControl.views.loading', 'Loading…')}</span>
        )}
      </HoverCardContent>
    </HoverCard>
  )
}
