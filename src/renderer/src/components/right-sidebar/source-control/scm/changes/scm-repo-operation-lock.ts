// Stage-then-commit, amend and rebase continue each span several Git calls; one repo runs one.
const running = new Set<string>()

export function isScmRepoOperationRunning(repoKey: string): boolean {
  return running.has(repoKey)
}

/** Runs `operation` unless another one holds the repo; undefined when refused. */
export async function runScmRepoOperation<T>(
  repoKey: string,
  operation: () => Promise<T>
): Promise<T | undefined> {
  if (running.has(repoKey)) {
    return undefined
  }
  running.add(repoKey)
  try {
    return await operation()
  } finally {
    running.delete(repoKey)
  }
}
