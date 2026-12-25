/** What `fs:stat` and `files.stat` report about a path. */
export type PathStat = {
  size: number
  isDirectory: boolean
  mtime: number
  /** Permission bits (`mode & 0o777`); hosts that predate it omit it. */
  mode?: number
  /** Absolute spelling for an explicitly requested host path, if resolved. */
  resolvedPath?: string
}
