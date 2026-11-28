import { describe, expect, it } from 'vitest'
import type { Repo } from '../../../../../../../shared/repository/repo-types'
import type { FolderNestedRepo } from '../../../../../../../shared/folder-workspaces/folder-nested-git'
import { makeWorktree } from '@/store/slices/worktrees/worktree.test-fixture'
import { folderNestedRepoScope } from '../../folder/folder-nested-repo-scope'
import type { SourceControlScope } from '../../panel/worktree-scope'
import { buildScmRepoList, type ScmRepoListInput } from './scm-repo-list'

const folderRepo: Repo = {
  id: 'folder-repo',
  path: '/work/root',
  displayName: 'root',
  badgeColor: 'gray',
  addedAt: 0,
  kind: 'folder'
}
const folderWorktree = makeWorktree({ id: 'fw1', repoId: 'folder-repo', path: '/work/root' })

function nestedEntry(repo: FolderNestedRepo) {
  const scope = folderNestedRepoScope({
    folderRepo,
    folderWorktree,
    folderPath: '/work/root',
    repo,
    target: { kind: 'local' },
    executionHostId: 'local'
  })
  if (!scope) {
    throw new Error('scope')
  }
  return { repo, scope }
}

function owner(args: {
  worktreeId: string
  path: string
  hostId: 'local' | `runtime:${string}` | `ssh:${string}`
  name: string
  attachedAt: number
}): SourceControlScope {
  const repo: Repo = {
    id: 'catalog-repo',
    path: '/work/main',
    displayName: 'catalog',
    badgeColor: 'gray',
    addedAt: 0,
    kind: 'git'
  }
  return {
    worktreeId: args.worktreeId,
    repoId: repo.id,
    executionHostId: args.hostId,
    worktree: makeWorktree({
      id: args.worktreeId,
      repoId: repo.id,
      path: args.path,
      displayName: args.name,
      branch: 'refs/heads/topic',
      hostId: args.hostId,
      instanceId: `${args.name}-instance`
    }),
    attachedAt: args.attachedAt,
    repo,
    placementWorkspaceId: 'folder:f1'
  }
}

const baseInput: Omit<ScmRepoListInput, 'single' | 'nested' | 'owners'> = {
  workspaceHostId: 'local',
  hostLabel: (hostId) => `label(${hostId})`
}

function shape(input: ScmRepoListInput) {
  return buildScmRepoList(input).map((repo) => ({
    key: repo.key,
    origin: repo.origin,
    kind: repo.kind,
    name: repo.name,
    pathLabel: repo.pathLabel,
    hostLabel: repo.hostLabel,
    parentKey: repo.parentKey,
    discoveryIndex: repo.discoveryIndex,
    supportsHostedReview: repo.supportsHostedReview,
    initialBranch: repo.initialBranch,
    hasScope: repo.scope !== null
  }))
}

describe('buildScmRepoList', () => {
  it('addresses a root checkout without a dot suffix in its path and deduplicates its attached owner', () => {
    const nested = [
      nestedEntry({ relativePath: '.', displayName: 'root', depth: 0, branch: 'main' }),
      nestedEntry({
        relativePath: 'lib',
        displayName: 'lib',
        depth: 1,
        branch: 'main',
        isSubmodule: true,
        parentRelativePath: '.'
      })
    ]
    const input = { ...baseInput, single: null, nested }
    const [scanned] = buildScmRepoList({ ...input, owners: [] })
    expect(scanned).toMatchObject({ worktreeId: 'nested:fw1:.', worktreePath: '/work/root' })

    const attached = owner({
      worktreeId: 'owner',
      path: '/work/root',
      hostId: 'local',
      name: 'custom',
      attachedAt: 1
    })
    const repos = buildScmRepoList({
      ...input,
      owners: [{ scope: attached, target: { kind: 'local' } }]
    })
    expect(repos.map((repo) => [repo.name, repo.worktreeId, repo.parentKey])).toEqual([
      ['root', 'owner', null],
      ['lib', 'nested:fw1:lib', 'local::owner::custom-instance']
    ])
  })

  it('lists the single-repo workspace as one scopeless repository', () => {
    const worktree = makeWorktree({
      id: 'repo1::/work/app',
      repoId: 'repo1',
      path: '/work/app',
      branch: 'refs/heads/main'
    })
    const repo: Repo = { ...folderRepo, id: 'repo1', displayName: 'app', kind: 'git' }
    expect(
      shape({
        ...baseInput,
        single: { worktree, repo, executionHostId: 'local', target: { kind: 'local' } },
        nested: [],
        owners: []
      })
    ).toEqual([
      {
        key: 'local::repo1::/work/app',
        origin: 'workspace',
        kind: 'repository',
        name: 'app',
        pathLabel: '/work/app',
        hostLabel: null,
        parentKey: null,
        discoveryIndex: 0,
        supportsHostedReview: true,
        initialBranch: 'main',
        hasScope: false
      }
    ])
  })

  it('routes stamp-only SSH worktrees to their target on the owning runtime, or directly', () => {
    const scope = owner({
      worktreeId: 'catalog-repo::/srv/app',
      path: '/srv/app',
      hostId: 'ssh:deploy%3Aapp',
      name: 'app',
      attachedAt: 1
    })
    const paired = buildScmRepoList({
      ...baseInput,
      single: null,
      nested: [],
      owners: [{ scope, target: { kind: 'environment', environmentId: 'hub' } }]
    })
    expect(paired[0]).toMatchObject({
      connectionId: 'deploy:app',
      target: { kind: 'environment', environmentId: 'hub' }
    })
    const direct = buildScmRepoList({
      ...baseInput,
      single: {
        worktree: scope.worktree,
        repo: scope.repo,
        executionHostId: scope.executionHostId,
        target: { kind: 'local' }
      },
      nested: [],
      owners: []
    })
    expect(direct[0]).toMatchObject({ connectionId: 'deploy:app', target: { kind: 'local' } })
  })

  it('merges scanned repos and owners, keeping the owner where both name one checkout', () => {
    const nested = [
      nestedEntry({ relativePath: 'aaa', displayName: 'aaa', depth: 1, branch: 'main' }),
      nestedEntry({ relativePath: 'bbb', displayName: 'bbb', depth: 1, branch: 'dev' }),
      nestedEntry({
        relativePath: 'bbb/sub1',
        displayName: 'sub1',
        depth: 2,
        branch: null,
        isSubmodule: true,
        parentRelativePath: 'bbb'
      })
    ]
    const owners = [
      // Same host and path as scanned `bbb` (trailing slash only): replaces it in place.
      owner({
        worktreeId: 'catalog-repo::/work/root/bbb',
        path: '/work/root/bbb/',
        hostId: 'local',
        name: 'bbb-wt',
        attachedAt: 2
      }),
      // Outside the folder root, on another host.
      owner({
        worktreeId: 'catalog-repo::/srv/other',
        path: '/srv/other',
        hostId: 'runtime:pve',
        name: 'remote-wt',
        attachedAt: 1
      }),
      // Same path as scanned `aaa` but another host: a different checkout.
      owner({
        worktreeId: 'catalog-repo::/work/root/aaa',
        path: '/work/root/aaa',
        hostId: 'runtime:pve',
        name: 'aaa-remote',
        attachedAt: 3
      })
    ]
    expect(
      shape({
        ...baseInput,
        single: null,
        nested,
        owners: owners.map((scope) => ({ scope, target: null }))
      })
    ).toEqual([
      {
        key: 'local::nested:fw1:aaa',
        origin: 'nested',
        kind: 'repository',
        name: 'aaa',
        pathLabel: 'aaa',
        hostLabel: null,
        parentKey: null,
        discoveryIndex: 0,
        supportsHostedReview: false,
        initialBranch: 'main',
        hasScope: true
      },
      {
        key: 'local::catalog-repo::/work/root/bbb::bbb-wt-instance',
        origin: 'owner',
        kind: 'repository',
        name: 'bbb-wt',
        pathLabel: '/work/root/bbb/',
        hostLabel: null,
        parentKey: null,
        discoveryIndex: 1,
        supportsHostedReview: true,
        initialBranch: 'topic',
        hasScope: true
      },
      {
        key: 'local::nested:fw1:bbb%2Fsub1',
        origin: 'nested',
        kind: 'submodule',
        name: 'sub1',
        pathLabel: 'bbb/sub1',
        hostLabel: null,
        parentKey: 'local::catalog-repo::/work/root/bbb::bbb-wt-instance',
        discoveryIndex: 2,
        supportsHostedReview: false,
        initialBranch: null,
        hasScope: true
      },
      {
        key: 'runtime:pve::catalog-repo::/srv/other::remote-wt-instance',
        origin: 'owner',
        kind: 'worktree',
        name: 'remote-wt',
        pathLabel: '/srv/other',
        hostLabel: 'label(runtime:pve)',
        parentKey: null,
        discoveryIndex: 3,
        supportsHostedReview: true,
        initialBranch: 'topic',
        hasScope: true
      },
      {
        key: 'runtime:pve::catalog-repo::/work/root/aaa::aaa-remote-instance',
        origin: 'owner',
        kind: 'worktree',
        name: 'aaa-remote',
        pathLabel: '/work/root/aaa',
        hostLabel: 'label(runtime:pve)',
        parentKey: null,
        discoveryIndex: 4,
        supportsHostedReview: true,
        initialBranch: 'topic',
        hasScope: true
      }
    ])
  })
})
