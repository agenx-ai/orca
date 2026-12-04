export type GitStashEntry = {
  index: number
  selector: string
  commit: string
  message: string
  branch: string | null
  date: string | null
  /** Commit holding the untracked files a stash saved (its third parent); older hosts omit it. */
  untrackedCommit?: string | null
}

export type GitStashCreateOptions = {
  message?: string
  includeUntracked?: boolean
  /** Only the staged changes (`--staged`, Git 2.35+); the working tree keeps the rest. */
  staged?: boolean
}

/** `stashKept`: a pop applied the entry but could not drop it, so it is still listed. */
export type GitStashApplyResult = {
  stashKept?: true
}

/** `dropped`: entries removed; the others were already gone. */
export type GitStashDropManyResult = {
  dropped: number
}
