import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { getRemoteCommitUrl } from './repo-remote-queries'

const SHA = 'a'.repeat(40)

describe('remote commit URL real Git contract', () => {
  const tempPaths: string[] = []

  afterEach(() => {
    for (const path of tempPaths.splice(0)) {
      rmSync(path, { recursive: true, force: true })
    }
  })

  function createRepo(): { repoPath: string; git: (...args: string[]) => string } {
    const repoPath = mkdtempSync(join(tmpdir(), 'orca-remote-commit-url-'))
    tempPaths.push(repoPath)
    const git = (...args: string[]): string =>
      execFileSync('git', args, { cwd: repoPath, encoding: 'utf8' })
    git('init', '--quiet')
    git('config', 'user.name', 'Orca Test')
    git('config', 'user.email', 'orca@example.test')
    git('config', 'commit.gpgSign', 'false')
    git('config', 'core.hooksPath', '.git/no-hooks')
    writeFileSync(join(repoPath, 'fixture.txt'), 'base\n')
    git('add', 'fixture.txt')
    git('commit', '--quiet', '-m', 'base')
    git('branch', '-M', 'feature')
    return { repoPath, git }
  }

  it('prefers the current branch upstream remote over origin', async () => {
    const { repoPath, git } = createRepo()
    git('remote', 'add', 'origin', 'https://gitlab.com/me/fork.git')
    git('remote', 'add', 'upstream', 'git@github.com:acme/project.git')
    git('config', 'branch.feature.remote', 'upstream')

    await expect(getRemoteCommitUrl(repoPath, SHA)).resolves.toBe(
      `https://github.com/acme/project/commit/${SHA}`
    )
  })

  it('falls back to origin, then other hosted remotes by name, when upstream is not hosted', async () => {
    const { repoPath, git } = createRepo()
    git('remote', 'add', 'mirror', '/srv/mirror/project.git')
    git('remote', 'add', 'origin', 'https://github.com/me/project.git')
    git('remote', 'add', 'zeta', 'https://github.com/zeta/project.git')
    git('remote', 'add', 'alpha', 'https://bitbucket.org/alpha/project.git')
    git('config', 'branch.feature.remote', 'mirror')

    await expect(getRemoteCommitUrl(repoPath, SHA)).resolves.toBe(
      `https://github.com/me/project/commit/${SHA}`
    )

    git('remote', 'set-url', 'origin', '/srv/origin/project.git')
    await expect(getRemoteCommitUrl(repoPath, SHA)).resolves.toBe(
      `https://bitbucket.org/alpha/project/commits/${SHA}`
    )
  })

  it('skips branch upstream on detached HEAD', async () => {
    const { repoPath, git } = createRepo()
    git('remote', 'add', 'origin', 'https://github.com/me/project.git')
    git('remote', 'add', 'upstream', 'https://github.com/acme/project.git')
    git('config', 'branch.feature.remote', 'upstream')
    git('checkout', '--quiet', '--detach', 'HEAD')

    await expect(getRemoteCommitUrl(repoPath, SHA)).resolves.toBe(
      `https://github.com/me/project/commit/${SHA}`
    )
  })

  it('returns null when no remote is a recognized host', async () => {
    const { repoPath, git } = createRepo()
    git('remote', 'add', 'origin', '/srv/mirror/project.git')

    await expect(getRemoteCommitUrl(repoPath, SHA)).resolves.toBeNull()
  })
})
