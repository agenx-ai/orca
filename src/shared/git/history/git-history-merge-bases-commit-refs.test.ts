import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { resolveExecutableCommand } from '../../shell/command-resolution/node-cli-command-resolution'
import { loadGitHistoryFromExecutor } from './git-history-execution'

const repositories: string[] = []
const gitBinary = resolveExecutableCommand(process.env.ORCA_TEST_GIT_BINARY ?? 'git')

afterEach(async () => {
  await Promise.all(
    repositories.splice(0).map((repo) => rm(repo, { recursive: true, force: true }))
  )
})

async function createRepository() {
  if (!gitBinary) {
    throw new Error('Git is required for the real history regression')
  }
  const repo = await mkdtemp(join(tmpdir(), 'orca-history-roots-'))
  repositories.push(repo)
  const emptyConfig = join(repo, 'empty-git-config')
  const emptyHooks = join(repo, 'empty-hooks')
  await writeFile(emptyConfig, '')
  await mkdir(emptyHooks)
  const fixtureEnv = Object.fromEntries(
    Object.entries(process.env).filter(([key]) => !key.toUpperCase().startsWith('GIT_'))
  )
  const git = async (args: string[], cwd = repo, date = '2000-01-04T00:00:00Z') => {
    const usesStdin = args.includes('--stdin') || args[0] === 'cat-file'
    const result = await runProcess({
      ...(usesStdin ? { input: date } : {}),
      program: gitBinary,
      args,
      cwd,
      env: {
        ...fixtureEnv,
        GIT_CONFIG_NOSYSTEM: '1',
        GIT_CONFIG_GLOBAL: emptyConfig,
        GIT_AUTHOR_DATE: usesStdin ? '2000-01-04T00:00:00Z' : date,
        GIT_COMMITTER_DATE: usesStdin ? '2000-01-04T00:00:00Z' : date
      },
      timeoutMs: 10000,
      maxOutputBytes: 1024 * 1024
    })
    if (result.code !== 0 || result.timedOut || result.outputTruncated) {
      // Stderr on its own line, as Git's own errors read, so fatal-prefix checks see it.
      throw new Error(`git ${args.join(' ')} failed:\n${result.stderr}`)
    }
    return { stdout: result.stdout }
  }
  await git(['init', '--quiet'])
  await git(['config', 'user.name', 'Graph Fixture'])
  await git(['config', 'user.email', 'graph-fixture@example.test'])
  await git(['config', 'commit.gpgsign', 'false'])
  await git(['config', 'core.hooksPath', emptyHooks])
  await git(['checkout', '-b', 'first'])
  await git(['commit', '--quiet', '--allow-empty', '-m', 'B'], repo, '2000-01-01T00:00:00Z')
  await git(['commit', '--quiet', '--allow-empty', '-m', 'A'], repo, '2000-01-02T00:00:00Z')
  await git(['checkout', '--orphan', 'unrelated'])
  await git(['commit', '--quiet', '--allow-empty', '-m', 'V'], repo, '2000-01-03T00:00:00Z')
  return { repo, git }
}

describe('criss-cross upstream and commit refs', () => {
  it('returns every merge base of a criss-cross merge with the upstream', async () => {
    const { repo, git } = await createRepository()
    await git(['checkout', '--quiet', 'first'])
    await git(['checkout', '--quiet', '-b', 'side'])
    await git(['commit', '--quiet', '--allow-empty', '-m', 'Y1'])
    const y1 = (await git(['rev-parse', 'HEAD'])).stdout.trim()
    await git(['checkout', '--quiet', 'first'])
    await git(['commit', '--quiet', '--allow-empty', '-m', 'X1'])
    const x1 = (await git(['rev-parse', 'HEAD'])).stdout.trim()
    await git(['merge', '--quiet', '--no-ff', '-m', 'MX', 'side'])
    await git(['checkout', '--quiet', 'side'])
    await git(['merge', '--quiet', '--no-ff', '-m', 'MY', x1])
    await git(['remote', 'add', 'origin', join(repo, 'no-remote')])
    await git(['update-ref', 'refs/remotes/origin/first', 'side'])
    await git(['checkout', '--quiet', 'first'])
    await git(['branch', '--quiet', '--set-upstream-to=origin/first'])

    const page = await loadGitHistoryFromExecutor(git, repo)
    expect([...(page.mergeBases ?? [])].sort()).toEqual([x1, y1].sort())
    expect(page.mergeBase).toBe(page.mergeBases?.[0])
    expect(page.hasOutgoingChanges).toBe(true)
  })

  it('lists the history of a full commit id that no ref points at', async () => {
    const { repo, git } = await createRepository()
    await git(['checkout', '--quiet', '--detach', 'first'])
    await git(['commit', '--quiet', '--allow-empty', '-m', 'detached'])
    const detached = (await git(['rev-parse', 'HEAD'])).stdout.trim()
    const tree = (await git(['rev-parse', 'HEAD^{tree}'])).stdout.trim()
    await git(['checkout', '--quiet', 'first'])

    const page = await loadGitHistoryFromExecutor(git, repo, { refs: [detached] })
    expect(page.items.map((item) => item.subject)).toEqual(['detached', 'A', 'B'])
    expect(page.resolvedRefs).toEqual([detached])
    const mixed = await loadGitHistoryFromExecutor(git, repo, {
      refs: ['refs/heads/unrelated', detached]
    })
    expect(mixed.items.map((item) => item.subject).sort()).toEqual(['A', 'B', 'V', 'detached'])
    expect(mixed.resolvedRefs).toEqual(['refs/heads/unrelated', detached].sort())

    // Ids that name no commit here (a tree, a missing object) list nothing, like unknown refs.
    const missing = await loadGitHistoryFromExecutor(git, repo, { refs: [tree, 'f'.repeat(40)] })
    expect(missing.items).toEqual([])
    expect(missing.resolvedRefs).toEqual([])

    // Hex case does not matter; the id comes back as Git spells it.
    const upper = await loadGitHistoryFromExecutor(git, repo, { refs: [detached.toUpperCase()] })
    expect(upper.items.map((item) => item.subject)).toEqual(['detached', 'A', 'B'])
    expect(upper.resolvedRefs).toEqual([detached])

    for (const ref of [detached.slice(0, 12), `${detached}^`, 'HEAD']) {
      await expect(loadGitHistoryFromExecutor(git, repo, { refs: [ref] })).rejects.toThrow()
    }
  })

  it('uses the pinned base and non-current tip for a bounded branch range', async () => {
    const { repo, git } = await createRepository()
    const tip = (await git(['rev-parse', 'refs/heads/first'])).stdout.trim()
    const base = (await git(['rev-parse', 'refs/heads/first^'])).stdout.trim()
    const pinned = await loadGitHistoryFromExecutor(git, repo, {
      refs: [tip],
      baseRef: base,
      branchOnly: true,
      limit: 1
    })
    expect(pinned.items.map(({ subject }) => subject)).toEqual(['A'])
    expect(pinned.hasMore).toBe(false)
    const unrelated = (await git(['rev-parse', 'HEAD'])).stdout.trim()
    const truncated = await loadGitHistoryFromExecutor(git, repo, {
      refs: [tip],
      baseRef: unrelated,
      branchOnly: true,
      limit: 1
    })
    expect(truncated.items.map(({ subject }) => subject)).toEqual(['A'])
    expect(truncated.hasMore).toBe(true)
  })

  it('lists a SHA-256 commit id but not its SHA-1-length prefix', async (context) => {
    const { repo, git } = await createRepository()
    const sha256 = join(repo, 'sha256')
    try {
      await git(['init', '--quiet', '--object-format=sha256', sha256])
    } catch {
      // Git before 2.29 has no SHA-256 repositories.
      context.skip()
    }
    await git(['config', 'user.name', 'Graph Fixture'], sha256)
    await git(['config', 'user.email', 'graph-fixture@example.test'], sha256)
    await git(['commit', '--quiet', '--allow-empty', '-m', 'S1'], sha256)
    const oid = (await git(['rev-parse', 'HEAD'], sha256)).stdout.trim()
    expect(oid).toHaveLength(64)

    const page = await loadGitHistoryFromExecutor(git, sha256, { refs: [oid.toUpperCase()] })
    expect(page.items.map((item) => item.subject)).toEqual(['S1'])
    expect(page.resolvedRefs).toEqual([oid])
    // Git would resolve the 40-character prefix as an abbreviation; refs takes only whole ids.
    const prefix = await loadGitHistoryFromExecutor(git, sha256, { refs: [oid.slice(0, 40)] })
    expect(prefix.items).toEqual([])
    expect(prefix.resolvedRefs).toEqual([])
  })
})
