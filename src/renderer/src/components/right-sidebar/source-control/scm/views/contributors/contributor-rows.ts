import type {
  GitContributor,
  GitContributorScope
} from '../../../../../../../../shared/git/contributors/git-contributor'
import type { GitHistoryRefs } from '../../../../../../../../shared/git/history/git-history-types'

/** Most commits first; ties keep the host's order. */
export function sortContributors(contributors: readonly GitContributor[]): GitContributor[] {
  return [...contributors].sort((a, b) => b.commitCount - a.commitCount)
}

/** The mailmapped `Name <email>` ident shortlog groups by: the row's key and its history filter. */
export function contributorIdent(contributor: Pick<GitContributor, 'name' | 'email'>): string {
  return `${contributor.name} <${contributor.email}>`
}

/**
 * The history a contributor's commits are read from, matching the scope their count covers
 * (git.contributors `all` counts HEAD and every branch, remote branch and tag, as refs 'all' lists).
 */
export function contributorHistoryRefs(scope: GitContributorScope): GitHistoryRefs {
  return scope === 'all' ? 'all' : 'head'
}
