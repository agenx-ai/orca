export type GitContributor = {
  name: string
  email: string
  commitCount: number
}

/** `head`: commits reachable from HEAD; `all`: also every local branch, remote-tracking branch and tag. */
export const GIT_CONTRIBUTOR_SCOPES = ['head', 'all'] as const
export type GitContributorScope = (typeof GIT_CONTRIBUTOR_SCOPES)[number]
