import { describe, expect, it } from 'vitest'
import { withGitFailureMessage } from './git-failure-diagnostic'

function processError(stderr: string, message: string): Error {
  return Object.assign(new Error(message), { stderr })
}

describe('Git failure diagnostic', () => {
  it('returns one credential-free line to callers from multi-line stderr with a remote URL', async () => {
    const url = 'https://user:s3cr3t@git.example.test/team/repo.git'
    const stderr = [
      `warning: redirecting to '${url}/'`,
      `fatal: unable to access '${url}/': Could not resolve host: git.example.test`,
      `error: failed to fetch from '${url}'`,
      ''
    ].join('\n')
    const error = processError(stderr, `Command failed: git fetch ${url}\n${stderr}`)

    let caught: unknown
    try {
      await withGitFailureMessage('Git could not fetch.', async () => {
        throw error
      })
    } catch (failure) {
      caught = failure
    }

    expect(caught).toBeInstanceOf(Error)
    expect(caught instanceof Error ? caught.message : String(caught)).toBe(
      "fatal: unable to access 'https://git.example.test/team/repo.git/': Could not resolve host: git.example.test"
    )
    const message = caught instanceof Error ? caught.message : ''
    expect(message).not.toContain('\n')
    expect(message).not.toContain('s3cr3t')
    expect(message).not.toContain('user:')
  })
})
