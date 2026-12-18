/**
 * Synthetic selector addressing a linked/main worktree outside a workspace root via a repository
 * that the user already opened:
 * `linked-worktree:<encoded parent selector>:<encoded worktree path>`.
 *
 * The server verifies the target path against `git worktree list` of the resolved parent repo.
 */

const LINKED_WORKTREE_PREFIX = 'linked-worktree:'

export type ParsedLinkedWorktreeGitSelector = {
  parentSelector: string
  worktreePath: string
}

function stripIdPrefix(selector: string): string {
  return selector.startsWith('id:') ? selector.slice(3) : selector
}

export function isLinkedWorktreeGitSelector(selector: string): boolean {
  return stripIdPrefix(selector).startsWith(LINKED_WORKTREE_PREFIX)
}

export function createLinkedWorktreeGitSelector(
  parentSelector: string,
  worktreePath: string
): string {
  return `${LINKED_WORKTREE_PREFIX}${encodeURIComponent(parentSelector)}:${encodeURIComponent(worktreePath)}`
}

/** Null when not linked-worktree syntax; malformed selectors also return null and must be rejected. */
export function parseLinkedWorktreeGitSelector(
  selector: string
): ParsedLinkedWorktreeGitSelector | null {
  const body = stripIdPrefix(selector)
  if (!body.startsWith(LINKED_WORKTREE_PREFIX)) {
    return null
  }
  const rest = body.slice(LINKED_WORKTREE_PREFIX.length)
  const separator = rest.indexOf(':')
  if (separator <= 0) {
    return null
  }
  try {
    const parentSelector = decodeURIComponent(rest.slice(0, separator))
    const worktreePath = decodeURIComponent(rest.slice(separator + 1))
    return parentSelector && worktreePath ? { parentSelector, worktreePath } : null
  } catch {
    return null
  }
}

/** Parent repository selector for a linked-worktree selector; other selectors pass through unchanged. */
export function unwrapLinkedWorktreeGitSelector(selector: string): string {
  return parseLinkedWorktreeGitSelector(selector)?.parentSelector ?? selector
}
