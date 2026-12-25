export type GitTagEntry = {
  name: string
  /** The ref's object: the tag object for an annotated tag, else the commit. */
  commit: string
  message: string | null
  /** Full id of the commit the tag points at; null for a tree, blob or tag of a tag. Older hosts omit it. */
  target?: string | null
  /** Tagger date of an annotated tag, else the commit date (ISO 8601). Older hosts omit it. */
  date?: string | null
}

/** Guards option injection; Git itself rejects the remaining malformed names. */
export function isSafeGitTagName(name: string): boolean {
  return name.length > 0 && !name.startsWith('-')
}
