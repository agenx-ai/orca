import { readGitCommandFailureStderr } from '../../../shared/git/commands/git-command-failure-text'
import {
  gitTransportFailureMessage,
  stripCredentialsFromMessage
} from '../../../shared/git/remotes/git-remote-error'

/** Git's own progress lines on stderr; never the reason a switch reported an error. */
const GIT_CHECKOUT_PROGRESS =
  /^(Switched to( a new)? branch|Already on|Your branch|Previous HEAD position|HEAD is now at)\b/

/** Prefer git's own error line; else the last line that is not git progress (a hook's output). */
export function gitFailureLine(stderr: string): string | null {
  const lines = stderr
    .split('\n')
    .map((line) => line.trim())
    // WSL git runs in an interactive login shell, which writes `logout` to stderr as it exits.
    .filter((line) => line && line !== 'logout' && !GIT_CHECKOUT_PROGRESS.test(line))
  return lines.find((line) => /^(error|fatal):/.test(line)) ?? lines.at(-1) ?? null
}

/** One credential-free line of Git's diagnostic, never the raw process error (argv, paths). */
export function gitFailureError(error: unknown, fallback: string): Error {
  const line = gitFailureLine(readGitCommandFailureStderr(error) ?? '')
  return new Error(line ? stripCredentialsFromMessage(line) : fallback)
}

/** Remote work maps credential and network failures to the shared wording first. */
export function gitRemoteFailureError(error: unknown, fallback: string): Error {
  const transport = gitTransportFailureMessage(readGitCommandFailureStderr(error) ?? '')
  return transport ? new Error(transport) : gitFailureError(error, fallback)
}

/** Git refusing to start because the checkout's own changes would be lost. */
export function isLocalChangesRefusal(stderr: string): boolean {
  return /would be overwritten|local changes.*would|commit your changes or stash|cannot rebase: (you have unstaged|your index contains)/i.test(
    stderr
  )
}

function isGitProcessFailure(error: unknown): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    ('stderr' in error || 'spawnargs' in error || 'cmd' in error)
  )
}

/** Process failures become one cleaned line; messages Orca wrote pass through unchanged. */
export async function withGitFailureMessage<T>(
  fallback: string,
  run: () => Promise<T>,
  toError: (error: unknown, fallback: string) => Error = gitFailureError
): Promise<T> {
  try {
    return await run()
  } catch (error) {
    throw isGitProcessFailure(error) ? toError(error, fallback) : error
  }
}
