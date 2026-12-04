export type GitUserIdentity = { name?: string; email?: string }

/** Every configured part matches, as GitLens marks the current user; emails ignore case. */
export function isGitUser(user: GitUserIdentity, author: { name: string; email: string }): boolean {
  return (
    (user.name !== undefined || user.email !== undefined) &&
    (user.name === undefined || user.name === author.name) &&
    (user.email === undefined || user.email.toLowerCase() === author.email.toLowerCase())
  )
}
