type GitExec = (args: string[]) => Promise<unknown>

const FULL_GIT_OBJECT_ID_PATTERN = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/i

export function isFullGitObjectId(value: string): boolean {
  return FULL_GIT_OBJECT_ID_PATTERN.test(value.trim())
}

export async function hasCommitObjectViaGitExec(gitExec: GitExec, ref: string): Promise<boolean> {
  const candidate = ref.trim()
  if (!isFullGitObjectId(candidate)) {
    return false
  }
  try {
    await gitExec(['rev-parse', '--verify', '--quiet', `${candidate}^{commit}`])
    return true
  } catch {
    return false
  }
}

/** Accept `oid` only when Git resolves it to exactly that commit: no abbreviations, refs or tag objects. */
export async function requireExactCommitId(
  gitExec: (args: string[]) => Promise<{ stdout: string }>,
  oid: string
): Promise<string> {
  const resolved = isFullGitObjectId(oid)
    ? await gitExec(['rev-parse', '--verify', '--quiet', `${oid}^{commit}`]).then(
        ({ stdout }) => stdout.trim(),
        () => ''
      )
    : ''
  if (!resolved || resolved !== oid.toLowerCase()) {
    throw new Error('Expected the full id of a commit in this repository.')
  }
  return resolved
}
