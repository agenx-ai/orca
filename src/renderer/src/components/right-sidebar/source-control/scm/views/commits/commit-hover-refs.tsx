import { Cloud, Coffee, GitBranch, Gitlab, Tag, Target } from 'lucide-react'
import { GitHubIcon } from '@/components/icons/GitHubIcon'
import { normalizeGitRemoteUrl } from '../../../../../../../../shared/git/remotes/git-remote-identity'
import type { GitRemoteEntry } from '../../../../../../../../shared/git/remotes/git-remote-entry'
import { getPublicForgeProviderForHost } from '../../../../../../../../shared/git/remotes/public-forge-host'
import type { GitHistoryItemRef } from '../../../../../../../../shared/git/history/git-history-types'

function BitbucketIcon({ className }: { className?: string }) {
  return (
    <svg className={className} aria-hidden="true" viewBox="0 0 16 16" fill="currentColor">
      <path fillRule="evenodd" d="M1 2h14l-2 12H3L1 2Zm5 4 .6 4h2.8l.6-4H6Z" />
    </svg>
  )
}

function AzureDevOpsIcon({ className }: { className?: string }) {
  return (
    <svg className={className} aria-hidden="true" viewBox="0 0 16 16" fill="currentColor">
      <path d="m1 6 6-4V1l5 3-9 2v5l-2-1V6Zm2 5 9 1V4l3-1v10l-3 2-6-2v2l-3-4Z" />
    </svg>
  )
}

export function isCommitHoverRef(ref: GitHistoryItemRef): boolean {
  return (
    ref.category === 'branches' || ref.category === 'remote branches' || ref.category === 'tags'
  )
}

function remoteRefIcon(ref: GitHistoryItemRef, remotes: readonly GitRemoteEntry[]) {
  // Remote names can contain slashes; the most specific match owns the tracking ref.
  let remote: GitRemoteEntry | undefined
  for (const candidate of remotes) {
    if (
      ref.name.startsWith(`${candidate.name}/`) &&
      (!remote || candidate.name.length > remote.name.length)
    ) {
      remote = candidate
    }
  }
  const url = remote?.fetchUrl || remote?.pushUrl
  const host = url ? normalizeGitRemoteUrl(url)?.split('/', 1)[0] : undefined
  switch (host && getPublicForgeProviderForHost(host)) {
    case 'github':
      return GitHubIcon
    case 'gitlab':
      return Gitlab
    case 'bitbucket':
      return BitbucketIcon
    case 'azure-devops':
      return AzureDevOpsIcon
    case 'gitea':
      return Coffee
    case undefined:
    case null:
    case '':
      return Cloud
  }
}

export function CommitHoverRefs({
  refs,
  currentRefId,
  remotes
}: {
  refs: readonly GitHistoryItemRef[]
  currentRefId?: string
  remotes: readonly GitRemoteEntry[]
}) {
  if (refs.length === 0) {
    return null
  }
  return (
    <div className="flex flex-wrap gap-1" data-testid="scm-commit-hover-refs">
      {refs.map((ref) => {
        const Icon =
          ref.category === 'tags'
            ? Tag
            : ref.category === 'remote branches'
              ? remoteRefIcon(ref, remotes)
              : ref.id === currentRefId
                ? Target
                : GitBranch
        return (
          <span
            key={ref.id}
            className="inline-flex min-w-0 items-center gap-1 rounded-[3px] bg-git-ref-badge px-1.5 text-git-ref-badge-foreground"
          >
            <Icon className="size-3 shrink-0" aria-hidden="true" />
            <span className="[overflow-wrap:anywhere]">{ref.name}</span>
          </span>
        )
      })}
    </div>
  )
}
