export type GitContributor = {
  name: string
  email: string
  commitCount: number
}

/** `head`: commits reachable from HEAD; `all`: also every local and remote-tracking branch. */
export const GIT_CONTRIBUTOR_SCOPES = ['head', 'all'] as const
export type GitContributorScope = (typeof GIT_CONTRIBUTOR_SCOPES)[number]
