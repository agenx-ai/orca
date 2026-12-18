import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createFolderNestedGitSelector } from '../../../../../shared/folder-workspaces/folder-nested-git'
import type { RuntimeCapability } from '../../../../../shared/remote-runtime/protocol/protocol-version'
import { REPO_SEARCH_CANONICAL_REFS_RUNTIME_CAPABILITY } from '../../../../../shared/remote-runtime/protocol/worktree-runtime-capabilities'
import { Store } from '../../../../persistence/loading-store/store'
import {
  closeTestStores,
  createSqliteTestStore
} from '../../../../persistence/persistence-test-harness'
import { OrcaRuntimeService } from '../../../orca-runtime'
import type { RpcRequest, RpcResponse } from '../../core'
import { RpcDispatcher } from '../../dispatcher'
import { REPO_METHODS } from './repo'

type RemoteFixture = {
  barePath: string
  checkoutPath: string
}

function runGit(sandbox: string, cwd: string, ...args: string[]): void {
  execFileSync(
    'git',
    ['-c', 'user.name=Orca', '-c', 'user.email=orca@example.test', '-C', cwd, ...args],
    {
      stdio: 'ignore',
      env: { ...process.env, GIT_CEILING_DIRECTORIES: sandbox }
    }
  )
}

async function createRepoWithRemoteBranches(
  sandbox: string,
  name: string,
  checkoutPath: string,
  branches: readonly string[]
): Promise<RemoteFixture> {
  const barePath = join(sandbox, `${name}-remote.git`)
  const seedPath = join(sandbox, `${name}-seed`)
  await mkdir(barePath, { recursive: true })
  await mkdir(seedPath, { recursive: true })
  runGit(sandbox, barePath, 'init', '--bare', '-q', '-b', 'main')
  runGit(sandbox, seedPath, 'init', '-q', '-b', 'main')
  await writeFile(join(seedPath, 'README.md'), `${name}\n`)
  runGit(sandbox, seedPath, 'add', 'README.md')
  runGit(sandbox, seedPath, 'commit', '-q', '-m', 'init')
  runGit(sandbox, seedPath, 'remote', 'add', 'origin', barePath)
  runGit(sandbox, seedPath, 'push', '-q', '-u', 'origin', 'main')
  for (const branch of branches) {
    runGit(sandbox, seedPath, 'checkout', '-q', '-b', branch)
    await writeFile(join(seedPath, `${branch.replace(/\//g, '-')}.txt`), `${branch}\n`)
    runGit(sandbox, seedPath, 'add', '.')
    runGit(sandbox, seedPath, 'commit', '-q', '-m', `add ${branch}`)
    runGit(sandbox, seedPath, 'push', '-q', 'origin', branch)
    runGit(sandbox, seedPath, 'checkout', '-q', 'main')
  }
  await mkdir(checkoutPath, { recursive: true })
  runGit(sandbox, sandbox, 'clone', '-q', barePath, checkoutPath)
  return { barePath, checkoutPath }
}

function assertSearchRefsResult(response: RpcResponse): {
  namespace?: string
  refs: string[]
  truncated: boolean
} {
  expect(response.ok).toBe(true)
  if (!response.ok) {
    throw new Error(`Expected ok response, got ${response.error.code}: ${response.error.message}`)
  }
  const result = response.result
  if (
    typeof result !== 'object' ||
    result === null ||
    !('refs' in result) ||
    !Array.isArray(result.refs) ||
    !('truncated' in result) ||
    typeof result.truncated !== 'boolean'
  ) {
    throw new Error('Unexpected repo.searchRefs response shape')
  }
  const refs: string[] = []
  for (const item of result.refs) {
    expect(typeof item).toBe('string')
    if (typeof item !== 'string') {
      throw new Error(`Expected string ref, got ${typeof item}`)
    }
    refs.push(item)
  }
  const namespace =
    'namespace' in result && typeof result.namespace === 'string' ? result.namespace : undefined
  return { namespace, refs, truncated: result.truncated }
}

describe('repo.searchRefs project-level vs worktree remote search', () => {
  let sandbox = ''
  let store: Store
  let dispatcher: RpcDispatcher
  let projectRepoId = ''
  let nestedWorktreeSelector = ''

  beforeEach(async () => {
    sandbox = await realpath(await mkdtemp(join(tmpdir(), 'orca-repo-search-refs-')))
    const projectCheckout = join(sandbox, 'project-repo')
    const folderRoot = join(sandbox, 'workspace-folder')
    const nestedCheckout = join(folderRoot, 'services', 'nested-app')

    await createRepoWithRemoteBranches(sandbox, 'project', projectCheckout, [
      'project-only/alpha',
      'shared/project-release'
    ])
    const nestedFixture = await createRepoWithRemoteBranches(sandbox, 'nested', nestedCheckout, [
      'nested-only/beta',
      'shared/nested-release'
    ])
    // Add a second distinct remote on the nested repo to verify multi-remote worktree search.
    runGit(sandbox, nestedCheckout, 'remote', 'add', 'upstream', nestedFixture.barePath)
    runGit(sandbox, nestedCheckout, 'fetch', '-q', 'upstream')

    store = createSqliteTestStore(Store, { dataFile: join(sandbox, 'profile', 'data.json') })
    const runtime = new OrcaRuntimeService(store)
    dispatcher = new RpcDispatcher({ runtime, methods: REPO_METHODS })

    const addProject = await dispatcher.dispatch({
      id: 'add-project',
      authToken: 'test',
      method: 'repo.add',
      params: { path: projectCheckout, kind: 'git' }
    })
    expect(addProject.ok).toBe(true)

    const addFolder = await dispatcher.dispatch({
      id: 'add-folder',
      authToken: 'test',
      method: 'repo.add',
      params: { path: folderRoot, kind: 'folder' }
    })
    expect(addFolder.ok).toBe(true)

    const projectRepo = store.getRepos().find((repo) => repo.path === projectCheckout)
    const folderRepo = store.getRepos().find((repo) => repo.path === folderRoot)
    if (!projectRepo || !folderRepo) {
      throw new Error('Failed to register project and folder repos')
    }
    projectRepoId = projectRepo.id
    nestedWorktreeSelector = createFolderNestedGitSelector(
      `${folderRepo.id}::${folderRepo.path}`,
      'services/nested-app'
    )
  })

  afterEach(async () => {
    await closeTestStores()
    if (sandbox) {
      const dir = sandbox
      sandbox = ''
      await rm(dir, { recursive: true, force: true, maxRetries: 3 })
    }
  })

  function dispatchSearchRefs(
    params: RpcRequest['params'],
    clientCapabilities?: readonly RuntimeCapability[]
  ): Promise<RpcResponse> {
    return dispatcher.dispatch(
      { id: 'search', authToken: 'test', method: 'repo.searchRefs', params },
      clientCapabilities ? { clientCapabilities: [...clientCapabilities] } : undefined
    )
  }

  it('routes project-level remote search to the registered repository and excludes nested worktree remotes', async () => {
    const result = assertSearchRefsResult(
      await dispatchSearchRefs(
        {
          repo: `id:${projectRepoId}`,
          query: '',
          namespace: 'remote'
        },
        [REPO_SEARCH_CANONICAL_REFS_RUNTIME_CAPABILITY]
      )
    )

    expect(result.namespace).toBe('remote')
    expect(result.truncated).toBe(false)
    expect(result.refs).not.toContain('refs/heads/main')
    expect(new Set(result.refs)).toEqual(
      new Set([
        'refs/remotes/origin/main',
        'refs/remotes/origin/project-only/alpha',
        'refs/remotes/origin/shared/project-release'
      ])
    )
  })

  it('routes worktree-scoped remote search to the nested repository even when repo is synthetic or points at another registered project', async () => {
    // Even with a registered project in `repo`, `namespace: 'remote'` + `worktree` must resolve the worktree repo.
    const overrideResult = assertSearchRefsResult(
      await dispatchSearchRefs(
        {
          repo: `id:${projectRepoId}`,
          worktree: `id:${nestedWorktreeSelector}`,
          query: 'nested-only',
          namespace: 'remote'
        },
        [REPO_SEARCH_CANONICAL_REFS_RUNTIME_CAPABILITY]
      )
    )

    expect(overrideResult.namespace).toBe('remote')
    expect(overrideResult.refs).toEqual([
      'refs/remotes/origin/nested-only/beta',
      'refs/remotes/upstream/nested-only/beta'
    ])
    expect(overrideResult.refs).not.toContain('refs/remotes/origin/project-only/alpha')

    // Client worktree-remote path passes the synthetic nested selector in both `repo` and `worktree` (no catalog row).
    const nestedOnlyResult = assertSearchRefsResult(
      await dispatchSearchRefs(
        {
          repo: nestedWorktreeSelector,
          worktree: `id:${nestedWorktreeSelector}`,
          query: 'shared',
          namespace: 'remote'
        },
        [REPO_SEARCH_CANONICAL_REFS_RUNTIME_CAPABILITY]
      )
    )

    expect(nestedOnlyResult.namespace).toBe('remote')
    expect(nestedOnlyResult.refs).toEqual([
      'refs/remotes/origin/shared/nested-release',
      'refs/remotes/upstream/shared/nested-release'
    ])
    expect(nestedOnlyResult.refs).not.toContain('refs/remotes/origin/shared/project-release')
  })

  it('keeps default (non-remote) search routed to the registered project repository even when worktree is provided', async () => {
    const result = assertSearchRefsResult(
      await dispatchSearchRefs(
        {
          repo: `id:${projectRepoId}`,
          worktree: `id:${nestedWorktreeSelector}`,
          query: ''
        },
        [REPO_SEARCH_CANONICAL_REFS_RUNTIME_CAPABILITY]
      )
    )

    expect(result.refs).toContain('refs/remotes/origin/project-only/alpha')
    expect(result.refs).not.toContain('refs/remotes/origin/nested-only/beta')
    expect(result.refs).not.toContain('refs/remotes/upstream/nested-only/beta')
  })
})
