export type BranchInlineAction =
  | 'switch-to'
  | 'switch'
  | 'open-worktree'
  | 'fetch'
  | 'pull'
  | 'push'
  | 'publish'
  | 'create-review'
  | 'compare-head'
  | 'compare-working'

export function branchInlineActionOffers(input: {
  kind: 'current' | 'local' | 'occupied' | 'remote'
  upstream?: { ahead: number; behind: number }
  hasRemote: boolean
  hasReviewUrl: boolean
  alt: boolean
}): BranchInlineAction[] {
  const { kind, upstream, hasRemote, hasReviewUrl, alt } = input
  const actions: BranchInlineAction[] = []
  switch (kind) {
    case 'current':
      actions.push('switch')
      break
    case 'local':
      actions.push('switch-to')
      break
    case 'occupied':
      actions.push('open-worktree')
      break
    case 'remote':
      break
  }
  if (kind === 'remote') {
    actions.push('fetch')
  } else if (upstream) {
    if (upstream.behind > 0) {
      actions.push(alt ? 'fetch' : 'pull')
    } else if (upstream.ahead > 0) {
      actions.push('push')
    } else {
      actions.push(alt ? 'pull' : 'fetch')
    }
  } else if (hasRemote) {
    actions.push('publish')
  }
  if (hasReviewUrl && (upstream || kind === 'remote')) {
    actions.push('create-review')
  }
  actions.push(kind === 'current' || alt ? 'compare-working' : 'compare-head')
  return actions
}

export type CommitInlineAction =
  | 'undo'
  | 'push'
  | 'push-to'
  | 'open-changes'
  | 'open-working-changes'
  | 'compare-head'
  | 'compare-working'
  | 'copy-sha'
  | 'copy-message'
  | 'open-remote'
  | 'copy-remote'

export function commitInlineActionOffers(input: {
  head: boolean
  currentHistory: boolean
  unpushed: boolean
  hasRemote: boolean
  hasUpstream: boolean
  hasHostedRemote: boolean
  alt: boolean
}): CommitInlineAction[] {
  const { head, currentHistory, unpushed, hasRemote, hasUpstream, hasHostedRemote, alt } = input
  const actions: CommitInlineAction[] = []
  if (head && currentHistory) {
    actions.push('undo')
    if (unpushed && hasRemote) {
      actions.push('push')
    }
  } else if (currentHistory && unpushed && hasUpstream) {
    actions.push('push-to')
  }
  actions.push(
    alt ? 'open-working-changes' : 'open-changes',
    alt ? 'compare-working' : 'compare-head',
    alt ? 'copy-message' : 'copy-sha'
  )
  if (hasHostedRemote) {
    actions.push(alt ? 'copy-remote' : 'open-remote')
  }
  return actions
}
