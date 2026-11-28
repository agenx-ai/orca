import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { resolveExecutableCommand } from '../../shell/command-resolution/node-cli-command-resolution'

import { gitHistoryTokens } from './git-history-token-store'
import { loadGitHistoryRefs } from './git-history-revisions'
import { loadGitHistoryFromExecutor } from './git-history-execution'

const repositories: string[] = []
const gitBinary = resolveExecutableCommand(process.env.ORCA_TEST_GIT_BINARY ?? 'git')

afterEach(async () => {
  await Promise.all(
    repositories.splice(0).map((repo) => rm(repo, { recursive: true, force: true }))
  )
})

async function createRepository(inheritedEnv: NodeJS.ProcessEnv = process.env) {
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
    Object.entries(inheritedEnv).filter(([key]) => !key.toUpperCase().startsWith('GIT_'))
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

describe('real Windows file history', () => {
  it.each(['false', 'true'])(
    'uses the index spelling with core.ignorecase=%s',
    async (ignoreCase) => {
      const { repo, git } = await createRepository()
      await git(['config', 'core.ignorecase', ignoreCase])
      await mkdir(join(repo, 'Lib'))
      await writeFile(join(repo, 'Lib', 'Old[1].txt'), 'one\n')
      await git(['add', '--', ':(literal)Lib/Old[1].txt'])
      await git(['commit', '--quiet', '-m', 'add old file'])
      await git(['mv', 'Lib/Old[1].txt', 'Lib/New[1].txt'])
      await git(['commit', '--quiet', '-m', 'rename file'])

      const execute = (args: string[]) => git(args)
      const path = 'lib/new[1].TXT'
      const windowsRoot = String.raw`C:\repo`
      const wslRoot = String.raw`\\wsl.localhost\Ubuntu\home\repo`
      const plain = await loadGitHistoryFromExecutor(execute, windowsRoot, { path })
      const followed = await loadGitHistoryFromExecutor(execute, windowsRoot, {
        path,
        follow: true
      })
      const linux = await loadGitHistoryFromExecutor(execute, wslRoot, { path })

      expect(plain.items.map((item) => item.subject)).toEqual(['rename file'])
      expect(followed.items.map((item) => item.subject)).toEqual(['rename file', 'add old file'])
      expect(linux.items).toEqual([])
    }
  )
})

describe('real branch-only history', () => {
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

  it('stops at the base, marks commits the upstream has, and pages with skip', async () => {
    const { repo, git } = await createRepository()
    await git(['checkout', '--quiet', 'first'])
    await git(['checkout', '--quiet', '-b', 'feature'])
    await writeFile(join(repo, 'notes.txt'), 'one\ntwo\n')
    await git(['add', 'notes.txt'])
    await git(['commit', '--quiet', '-m', 'F1'])
    const pushedOid = (await git(['rev-parse', 'HEAD'])).stdout.trim()
    await git(['remote', 'add', 'origin', join(repo, 'no-remote')])
    await git(['update-ref', 'refs/remotes/origin/feature', pushedOid])
    await git(['branch', '--quiet', '--set-upstream-to=origin/feature'])
    await git(['commit', '--quiet', '--allow-empty', '-m', 'F2'])
    await git(['commit', '--quiet', '--allow-empty', '-m', 'F3'])
    await git(['checkout', '--quiet', 'first'])
    await git(['commit', '--quiet', '--allow-empty', '-m', 'N1'])
    await git(['checkout', '--quiet', 'feature'])

    const options = { baseRef: 'first', branchOnly: true, limit: 2 }
    const page = await loadGitHistoryFromExecutor(git, repo, options)
    expect(page.items.map((item) => [item.subject, item.pushed])).toEqual([
      ['F3', false],
      ['F2', false]
    ])
    expect(page.branch).toMatchObject({ ahead: 3, behind: 1, unpushed: 2 })
    expect(page.branch?.baseRef.name).toBe('first')
    expect(page.hasMore).toBe(true)

    const next = await loadGitHistoryFromExecutor(git, repo, { ...options, skip: 2 })
    expect(next.skip).toBe(2)
    expect(next.hasMore).toBe(false)
    expect(next.items.map((item) => [item.subject, item.pushed, item.statistics])).toEqual([
      ['F1', true, { files: 1, insertions: 2, deletions: 0 }]
    ])

    const onBase = await loadGitHistoryFromExecutor(git, repo, { ...options, baseRef: 'feature' })
    expect(onBase.branch).toBeUndefined()
    expect(onBase.items.map((item) => item.subject)).toEqual(['F3', 'F2'])

    // A checkout of the base's own branch has nothing to cut out, however the base is spelled.
    await git(['update-ref', 'refs/remotes/origin/first', 'first'])
    await git(['checkout', '--quiet', 'first'])
    const onBaseBranch = await loadGitHistoryFromExecutor(git, repo, {
      ...options,
      baseRef: 'origin/first'
    })
    expect(onBaseBranch.branch).toBeUndefined()
    expect(onBaseBranch.items.map((item) => item.subject)).toEqual(['N1', 'A'])

    // With a remote named gh/team, gh/team/main is team/main's base, not its own branch.
    await git(['remote', 'add', 'gh/team', join(repo, 'no-remote')])
    await git(['update-ref', 'refs/remotes/gh/team/main', 'first'])
    await git(['checkout', '--quiet', '-b', 'team/main'])
    await git(['commit', '--quiet', '--allow-empty', '-m', 'T1'])
    const slashRemote = await loadGitHistoryFromExecutor(git, repo, {
      ...options,
      baseRef: 'gh/team/main'
    })
    expect(slashRemote.items.map((item) => item.subject)).toEqual(['T1'])

    // Pushed with `git push origin HEAD` and no tracking branch: pushed state follows the
    // same effective upstream as git.upstreamStatus.
    await git(['checkout', '--quiet', '-b', 'agent', 'first'])
    await git(['commit', '--quiet', '--allow-empty', '-m', 'A1'])
    await git(['update-ref', 'refs/remotes/origin/agent', 'HEAD'])
    await git(['commit', '--quiet', '--allow-empty', '-m', 'A2'])
    const untracked = await loadGitHistoryFromExecutor(git, repo, options)
    expect(untracked.items.map((item) => [item.subject, item.pushed])).toEqual([
      ['A2', false],
      ['A1', true]
    ])
    expect(untracked.branch).toMatchObject({ ahead: 2, unpushed: 1 })
  })
})

describe('filtered and pinned history', () => {
  it('walks only branch, remote and commit-pointing tag roots, including unborn HEAD', async () => {
    const { repo, git } = await createRepository()
    await git(['checkout', '--quiet', '--detach'])
    await git(['commit', '--quiet', '--allow-empty', '-m', 'remote only'])
    await git(['update-ref', 'refs/remotes/origin/other', 'HEAD'])
    await git(['commit', '--quiet', '--allow-empty', '-m', 'stash only'])
    await git(['update-ref', 'refs/stash', 'HEAD'])
    await git(['checkout', '--quiet', '--detach', 'first'])
    await git(['commit', '--quiet', '--allow-empty', '-m', 'pull only'])
    await git(['update-ref', 'refs/pull/1/head', 'HEAD'])
    await git(['checkout', '--quiet', '--detach', 'first'])
    await git(['commit', '--quiet', '--allow-empty', '-m', 'tag only'])
    await git(['tag', '-a', 'inner', '-m', 'inner'])
    await git(['tag', '-a', 'outer', 'inner', '-m', 'outer'])
    await git(['tag', 'tree', 'HEAD^{tree}'])
    await git(['symbolic-ref', 'refs/remotes/origin/alias', 'refs/remotes/origin/other'])
    await git(['checkout', '--quiet', 'first'])
    const refs = await loadGitHistoryRefs(git, repo)
    expect(refs.map((ref) => ref.id)).toEqual([
      'refs/heads/first',
      'refs/heads/unrelated',
      'refs/remotes/origin/other',
      'refs/tags/inner',
      'refs/tags/outer'
    ])
    const all = await loadGitHistoryFromExecutor(git, repo, { refs: 'all' })
    expect(all).not.toHaveProperty('resolvedRefs')
    expect(all.historyToken).toEqual(expect.any(String))
    expect(all.items.map((item) => item.subject).sort()).toEqual([
      'A',
      'B',
      'V',
      'remote only',
      'tag only'
    ])
    await git(['checkout', '--orphan', 'unborn'])
    const unborn = await loadGitHistoryFromExecutor(git, repo, { refs: 'all' })
    expect(unborn.items.map((item) => item.subject).sort()).toEqual([
      'A',
      'B',
      'V',
      'remote only',
      'tag only'
    ])
    const chosen = await loadGitHistoryFromExecutor(git, repo, { refs: ['refs/heads/unrelated'] })
    expect(chosen.items.map((item) => item.subject)).toEqual(['V'])
    expect(chosen.resolvedRefs).toEqual(['refs/heads/unrelated'])
    const tag = await loadGitHistoryFromExecutor(git, repo, {
      refs: ['refs/tags/outer', 'refs/tags/tree']
    })
    expect(tag.items.map((item) => item.subject)).toEqual(['tag only', 'A', 'B'])
    expect(tag.resolvedRefs).toEqual(['refs/tags/outer'])
  })

  it('keeps page two exact across branch movement and reports lost tokens', async () => {
    const { repo, git } = await createRepository()
    await git(['checkout', '--quiet', 'first'])
    const page = await loadGitHistoryFromExecutor(git, repo, { refs: 'all', limit: 1 })
    expect(page.items.map((item) => item.subject)).toEqual(['V'])
    await git(['commit', '--quiet', '--allow-empty', '-m', 'new'])
    const next = await loadGitHistoryFromExecutor(git, repo, {
      refs: 'all',
      historyToken: page.historyToken,
      skip: 1,
      limit: 2
    })
    expect(next.items.map((item) => item.subject)).toEqual(['A', 'B'])
    const wrongFilter = await loadGitHistoryFromExecutor(git, repo, {
      refs: 'head',
      historyToken: page.historyToken
    })
    expect(wrongFilter.historyChanged).toBe(true)
    for (let index = 0; index < 32; index++) {
      gitHistoryTokens.put(repo, 'all', [], [])
    }
    const evicted = await loadGitHistoryFromExecutor(git, repo, {
      refs: 'all',
      historyToken: page.historyToken
    })
    expect(evicted).toMatchObject({ items: [], historyChanged: true })
  })
})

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

it('keeps default history unpinned without evicting an explicitly pinned graph', async () => {
  const { repo, git } = await createRepository()
  const graph = await loadGitHistoryFromExecutor(git, repo, { refs: 'head', limit: 1 })
  expect(graph.historyToken).toEqual(expect.any(String))
  for (let i = 0; i < 40; i++) {
    const sidebar = await loadGitHistoryFromExecutor(git, repo)
    expect(sidebar.historyToken).toBeUndefined()
  }
  const next = await loadGitHistoryFromExecutor(git, repo, {
    refs: 'head',
    historyToken: graph.historyToken,
    skip: 1
  })
  expect(next.historyChanged).toBeUndefined()
})
