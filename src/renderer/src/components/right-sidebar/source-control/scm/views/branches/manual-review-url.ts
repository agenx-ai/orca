import type { HostedReviewProvider } from '../../../../../../../../shared/source-control/hosted-review/hosted-review-contracts'
import type { GitPushTarget } from '../../../../../../../../shared/worktree/types'
import {
  parseRemoteRepo,
  type ManualReviewProvider,
  type RemoteRepoRef
} from '../../../review/remote-repo'

type ManualReviewUrlInput = {
  baseRef: string | null | undefined
  /** Let the provider select its default target when no base ref is supplied. */
  useDefaultBase?: boolean
  branchName: string | null | undefined
  repoRemoteName?: string | null
  repoRemoteUrl?: string | null
  provider?: HostedReviewProvider | null
  pushTarget?: GitPushTarget | null
  /** Tracking upstream in `<remote>/<branch>` form (git `branch.upstream`). */
  upstreamName?: string | null
}

type ParsedUpstream = { remoteName: string; branchName: string }

function parseUpstream(name: string | null | undefined): ParsedUpstream | null {
  const trimmed = name?.trim()
  if (!trimmed) {
    return null
  }
  const slash = trimmed.indexOf('/')
  if (slash <= 0 || slash === trimmed.length - 1) {
    return null
  }
  return { remoteName: trimmed.slice(0, slash), branchName: trimmed.slice(slash + 1) }
}

function normalizeProvider(
  provider: HostedReviewProvider | null | undefined
): ManualReviewProvider | null {
  return provider && provider !== 'unsupported' ? provider : null
}

function branchFromRef(ref: string | null | undefined, remoteName?: string | null): string | null {
  const trimmed = ref?.trim()
  if (!trimmed) {
    return null
  }
  const prefixes = remoteName
    ? [`refs/remotes/${remoteName}/`, `remotes/${remoteName}/`, `${remoteName}/`]
    : ['refs/heads/']
  for (const prefix of prefixes) {
    if (trimmed.startsWith(prefix)) {
      return trimmed.slice(prefix.length) || null
    }
  }
  if (trimmed.startsWith('refs/remotes/')) {
    const remoteAndBranch = trimmed.slice('refs/remotes/'.length)
    const slashIndex = remoteAndBranch.indexOf('/')
    return slashIndex > 0 ? remoteAndBranch.slice(slashIndex + 1) : null
  }
  if (trimmed.startsWith('remotes/')) {
    const remoteAndBranch = trimmed.slice('remotes/'.length)
    const slashIndex = remoteAndBranch.indexOf('/')
    return slashIndex > 0 ? remoteAndBranch.slice(slashIndex + 1) : null
  }
  if (trimmed.startsWith('refs/heads/')) {
    return trimmed.slice('refs/heads/'.length) || null
  }
  return trimmed
}

function githubHeadRef(base: RemoteRepoRef, head: RemoteRepoRef, branch: string): string {
  if (base.path.toLowerCase() === head.path.toLowerCase()) {
    return branch
  }
  const owner = head.path.split('/')[0]
  return owner ? `${owner}:${branch}` : branch
}

function appendQuery(url: string, values: Record<string, string>): string {
  const search = new URLSearchParams(values)
  return `${url}?${search.toString()}`
}

// Keep / and : literal in GitHub/Gitea refs; encoding them prevents branch resolution.
function encodeCompareRef(ref: string): string {
  return ref
    .split(':')
    .map((segment) => segment.split('/').map(encodeURIComponent).join('/'))
    .join(':')
}

export function buildSourceControlManualReviewUrl(input: ManualReviewUrlInput): string | null {
  const baseBranch = branchFromRef(input.baseRef, input.repoRemoteName)
  const localBranch = input.branchName?.trim()
  if ((!baseBranch && !input.useDefaultBase) || !localBranch || localBranch === 'HEAD') {
    return null
  }

  const baseRemoteUrl = input.repoRemoteUrl?.trim() || input.pushTarget?.remoteUrl?.trim()
  const headRemoteUrl = input.pushTarget?.remoteUrl?.trim() || baseRemoteUrl
  if (!baseRemoteUrl || !headRemoteUrl) {
    return null
  }

  // An unresolvable fork upstream would make a base-repo compare link point to a missing branch.
  const upstream = parseUpstream(input.upstreamName)
  const baseRemoteName = input.repoRemoteName?.trim() || null
  const hasResolvableForkUrl = Boolean(input.pushTarget?.remoteUrl?.trim())
  if (
    upstream &&
    baseRemoteName &&
    upstream.remoteName !== baseRemoteName &&
    !hasResolvableForkUrl
  ) {
    return null
  }

  const baseRepo = parseRemoteRepo(baseRemoteUrl, input.provider)
  const headRepo = parseRemoteRepo(headRemoteUrl, input.provider)
  if (!baseRepo || !headRepo) {
    return null
  }

  // Without a push target or upstream, no remote branch is known to exist for a working compare link.
  const pushedBranch = input.pushTarget?.branchName?.trim()
  if (!pushedBranch && !upstream) {
    return null
  }

  const provider = normalizeProvider(input.provider) ?? baseRepo.provider ?? headRepo.provider
  // Use the remote branch name; it may differ from the local name.
  const headBranch =
    pushedBranch ||
    (upstream && (!baseRemoteName || upstream.remoteName === baseRemoteName)
      ? upstream.branchName
      : localBranch)

  switch (provider) {
    case null:
      return null
    case 'github': {
      const head = githubHeadRef(baseRepo, headRepo, headBranch)
      return `${baseRepo.webBaseUrl}/compare/${encodeCompareRef(baseBranch ? `${baseBranch}...${head}` : head)}?expand=1`
    }
    case 'gitlab':
      // Open GitLab’s MR form in the source project; the base project cannot resolve a fork’s source branch.
      return appendQuery(`${headRepo.webBaseUrl}/-/merge_requests/new`, {
        'merge_request[source_branch]': headBranch,
        ...(baseBranch ? { 'merge_request[target_branch]': baseBranch } : {})
      })
    case 'bitbucket':
      return appendQuery(`${baseRepo.webBaseUrl}/pull-requests/new`, {
        source: headBranch,
        ...(baseBranch ? { dest: baseBranch } : {})
      })
    case 'azure-devops':
      return appendQuery(`${baseRepo.webBaseUrl}/pullrequestcreate`, {
        sourceRef: `refs/heads/${headBranch}`,
        ...(baseBranch ? { targetRef: `refs/heads/${baseBranch}` } : {})
      })
    case 'gitea':
      return `${baseRepo.webBaseUrl}/compare/${encodeCompareRef(baseBranch ? `${baseBranch}...${headBranch}` : headBranch)}`
  }
}
