/** Repositories the views pane shows: those the filter still lists, or all when it lists none. */
export function filterScmViewRepos<T extends { key: string }>(
  repos: readonly T[],
  filter: readonly string[] | null
): readonly T[] {
  if (!filter) {
    return repos
  }
  const wanted = new Set(filter)
  const shown = repos.filter((repo) => wanted.has(repo.key))
  return shown.length > 0 ? shown : repos
}

/**
 * Shows or hides one repository. Returns null once every listed repository is shown again; the
 * last shown repository cannot be hidden. Keys no longer listed are dropped.
 */
export function toggleScmViewRepoFilter(
  repoKeys: readonly string[],
  filter: readonly string[] | null,
  key: string
): string[] | null {
  const shown = new Set(
    filterScmViewRepos(
      repoKeys.map((k) => ({ key: k })),
      filter
    ).map((r) => r.key)
  )
  if (shown.has(key)) {
    if (shown.size === 1) {
      return filter ? [...filter] : null
    }
    shown.delete(key)
  } else {
    shown.add(key)
  }
  const next = repoKeys.filter((k) => shown.has(k))
  return next.length === repoKeys.length ? null : next
}
