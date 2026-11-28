import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import type { FolderNestedRepoScanResult } from '../../../../../shared/folder-workspaces/folder-nested-git'
import { eraseRpcMethods, isStreamingMethod } from '../../core'
import { FOLDER_REPO_METHODS } from './folder-repos-rpc-methods'
import { FolderReposScan } from '../../../../../shared/rpc-contract/folder-repos/folder-repos-params'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })))
})

async function tempFolder(): Promise<string> {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'orca-folder-scan-')))
  roots.push(root)
  return root
}

function git(cwd: string, ...args: string[]): void {
  execFileSync(
    'git',
    ['-c', 'user.name=Orca', '-c', 'user.email=orca@example.test', '-C', cwd, ...args],
    // The ceiling keeps Git from ever resolving a repository above the test folder.
    { stdio: 'ignore', env: { ...process.env, GIT_CEILING_DIRECTORIES: dirname(cwd) } }
  )
}

async function repoWithCommit(path: string): Promise<void> {
  await mkdir(path, { recursive: true })
  git(path, 'init', '-q', '-b', 'main')
  await writeFile(join(path, 'README.md'), 'x\n')
  git(path, 'add', 'README.md')
  git(path, 'commit', '-q', '-m', 'init')
}

async function scan(
  folder: string,
  settings: Record<string, unknown> = {},
  includeRootRepo = true
): Promise<FolderNestedRepoScanResult> {
  await mkdir(join(folder, '.vscode'), { recursive: true })
  await writeFile(join(folder, '.vscode', 'settings.json'), JSON.stringify(settings))
  const method = eraseRpcMethods(FOLDER_REPO_METHODS).find(
    (candidate) => candidate.name === 'folderRepos.scan'
  )
  if (!method || isStreamingMethod(method)) {
    throw new Error('Missing folderRepos.scan')
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the scan reads only resolveRuntimeFileTarget.
  const runtime = {
    resolveRuntimeFileTarget: async () => ({
      worktree: { path: folder },
      executionHostId: 'local'
    })
  } as unknown as OrcaRuntimeService
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: folderRepos.scan returns this result shape.
  return (await method.handler(
    FolderReposScan.parse({
      folderWorktree: 'folder:f1',
      ...(includeRootRepo ? { options: { includeRootRepo: true } } : {})
    }),
    { runtime }
  )) as FolderNestedRepoScanResult
}

function rows(result: FolderNestedRepoScanResult) {
  return result.repos.map((repo) => ({
    path: repo.relativePath,
    parent: repo.parentRelativePath ?? null,
    kind: repo.isSubmodule ? 'submodule' : repo.isWorktree ? 'worktree' : 'repository'
  }))
}

describe('folderRepos.scan with real Git', () => {
  it.each(['directory', 'file'])(
    'finds the root checkout with a .git %s at depth zero',
    async (marker) => {
      const container = await tempFolder()
      const folder = join(container, 'project')
      if (marker === 'file') {
        await mkdir(folder)
        git(folder, 'init', '-q', '-b', 'main', '--separate-git-dir', join(container, 'metadata'))
      } else {
        await repoWithCommit(folder)
      }

      expect((await scan(folder, { 'git.repositoryScanMaxDepth': 0 })).repos).toEqual([
        { relativePath: '.', displayName: 'project', depth: 0, branch: 'main' }
      ])
    }
  )

  it('lists the root first alongside nested repositories and respects root exclusions', async () => {
    const folder = await tempFolder()
    await repoWithCommit(folder)
    await repoWithCommit(join(folder, 'services', 'api'))

    const api = { path: 'services/api', parent: null, kind: 'repository' }
    expect(rows(await scan(folder))).toEqual([{ path: '.', parent: null, kind: 'repository' }, api])
    for (const ignored of ['.', folder]) {
      expect(rows(await scan(folder, { 'git.ignoredRepositories': [ignored] }))).toEqual([api])
    }
  })

  it('does not promote a plain subfolder of an enclosing Git repository', async () => {
    const outer = await tempFolder()
    await repoWithCommit(outer)
    const folder = join(outer, 'plain')
    await mkdir(folder)

    expect((await scan(folder)).repos).toEqual([])
  })

  it('identifies root submodules by gitlink and keeps their paths relative to the folder', async () => {
    const folder = await tempFolder()
    await repoWithCommit(folder)
    await repoWithCommit(join(folder, 'libs', 'child'))
    await repoWithCommit(join(folder, 'libs', 'independent'))
    await writeFile(
      join(folder, '.gitmodules'),
      ['child', 'independent', 'pending']
        .map(
          (name) =>
            `[submodule "${name}"]\n\tpath = libs/${name}\n\turl = https://example.test/${name}.git\n`
        )
        .join('')
    )
    git(folder, 'add', 'libs/child')
    git(folder, 'update-index', '--add', '--cacheinfo', `160000,${'1'.repeat(40)},libs/pending`)

    const root = { path: '.', parent: null, kind: 'repository' }
    const independent = { path: 'libs/independent', parent: null, kind: 'repository' }
    const detected = await scan(folder)
    expect(rows(detected)).toEqual([
      root,
      { path: 'libs/child', parent: '.', kind: 'submodule' },
      independent
    ])
    expect(detected.repos[0]?.uninitializedSubmodules).toEqual(['libs/pending'])
    expect(rows(await scan(folder, { 'git.detectSubmodules': false }))).toEqual([root, independent])
    // An older client never opts in: the root cannot claim descendants or hide them.
    expect(rows(await scan(folder, { 'git.detectSubmodules': false }, false))).toEqual([
      { path: 'libs/child', parent: null, kind: 'repository' },
      independent
    ])
  })
  it('finds a --separate-git-dir repository inside another repository', async () => {
    const folder = await tempFolder()
    await repoWithCommit(join(folder, 'app'))
    await mkdir(join(folder, 'app', 'tool'))
    git(join(folder, 'app', 'tool'), 'init', '-q', '--separate-git-dir', join(folder, 'tool.git'))

    expect(rows(await scan(folder))).toEqual([
      { path: 'app', parent: null, kind: 'repository' },
      { path: 'app/tool', parent: null, kind: 'repository' }
    ])
  })

  it('keeps a linked worktree as its own row when worktree detection is off', async () => {
    const folder = await tempFolder()
    await repoWithCommit(join(folder, 'app'))
    git(join(folder, 'app'), 'worktree', 'add', '-q', '-b', 'side', join(folder, 'app', 'side'))

    expect(rows(await scan(folder))).toEqual([
      { path: 'app', parent: null, kind: 'repository' },
      { path: 'app/side', parent: null, kind: 'repository' }
    ])
    expect(rows(await scan(folder, { 'git.detectWorktrees': true }))).toEqual([
      { path: 'app', parent: null, kind: 'repository' },
      { path: 'app/side', parent: 'app', kind: 'worktree' }
    ])
  })

  it('attaches an old-style submodule with its own .git folder to its parent', async () => {
    const folder = await tempFolder()
    await repoWithCommit(join(folder, 'app'))
    await repoWithCommit(join(folder, 'app', 'libs', 'legacy'))
    await writeFile(
      join(folder, 'app', '.gitmodules'),
      '[submodule "legacy"]\n\tpath = libs/legacy\n\turl = https://example.test/legacy.git\n'
    )
    git(join(folder, 'app'), 'add', 'libs/legacy')

    expect(rows(await scan(folder))).toEqual([
      { path: 'app', parent: null, kind: 'repository' },
      { path: 'app/libs/legacy', parent: 'app', kind: 'submodule' }
    ])
  })

  it('finds a repository in a folder the parent .gitignore hides, without scanning inside it', async () => {
    const folder = await tempFolder()
    await repoWithCommit(join(folder, 'app'))
    await writeFile(join(folder, 'app', '.gitignore'), 'checkouts/\n')
    await repoWithCommit(join(folder, 'app', 'checkouts'))
    await repoWithCommit(join(folder, 'app', 'checkouts', 'inner'))

    expect(rows(await scan(folder)).map((row) => row.path)).toEqual(['app', 'app/checkouts'])
  })

  it('lists a submodule checkout only through submodule detection', async () => {
    const folder = await tempFolder()
    const source = await tempFolder()
    await repoWithCommit(join(source, 'child'))
    await repoWithCommit(join(folder, 'app'))
    const app = join(folder, 'app')
    git(
      app,
      '-c',
      'protocol.file.allow=always',
      'submodule',
      'add',
      '-q',
      join(source, 'child'),
      'libs/child'
    )
    git(app, 'commit', '-q', '-m', 'add submodule')
    await writeFile(join(app, '.gitignore'), 'checkouts/\n')
    await repoWithCommit(join(app, 'checkouts'))

    expect(rows(await scan(folder))).toEqual([
      { path: 'app', parent: null, kind: 'repository' },
      { path: 'app/checkouts', parent: null, kind: 'repository' },
      { path: 'app/libs/child', parent: 'app', kind: 'submodule' }
    ])
    const plainRows = [
      { path: 'app', parent: null, kind: 'repository' },
      { path: 'app/checkouts', parent: null, kind: 'repository' }
    ]
    const undetected = await scan(folder, { 'git.detectSubmodules': false })
    expect(rows(undetected)).toEqual(plainRows)
    expect(undetected.repos[0]?.hasSubmodules).toBe(true)
    expect(rows(await scan(folder, { 'git.detectSubmodulesLimit': 0 }))).toEqual(plainRows)
  })

  it('keeps an ignored checkout a stale .gitmodules entry names but the index has no gitlink for', async () => {
    const folder = await tempFolder()
    await repoWithCommit(join(folder, 'app'))
    const app = join(folder, 'app')
    await writeFile(
      join(app, '.gitmodules'),
      '[submodule "checkouts"]\n\tpath = checkouts\n\turl = https://example.test/x.git\n'
    )
    await writeFile(join(app, '.gitignore'), 'checkouts/\n')
    git(app, 'add', '.gitmodules', '.gitignore')
    git(app, 'commit', '-q', '-m', 'stale submodule entry')
    await repoWithCommit(join(app, 'checkouts'))

    const independentRows = [
      { path: 'app', parent: null, kind: 'repository' },
      { path: 'app/checkouts', parent: null, kind: 'repository' }
    ]
    expect(rows(await scan(folder, { 'git.detectSubmodules': false }))).toEqual(independentRows)
    expect(rows(await scan(folder))).toEqual(independentRows)
  })

  it('shares the per-parent submodule limit and skips paths outside the parent', async () => {
    const folder = await tempFolder()
    const outside = await tempFolder()
    await repoWithCommit(join(folder, 'app'))
    await repoWithCommit(join(folder, 'app', 'one'))
    await repoWithCommit(join(folder, 'app', 'two'))
    await symlink(outside, join(folder, 'app', 'linked'), 'dir')
    await writeFile(
      join(folder, 'app', '.gitmodules'),
      ['one', 'linked/escape', 'two', 'three']
        .map(
          (path) => `[submodule "${path}"]\n\tpath = ${path}\n\turl = https://example.test/x.git\n`
        )
        .join('')
    )
    git(join(folder, 'app'), 'add', 'one', 'two')
    for (const path of ['linked/escape', 'three']) {
      git(
        join(folder, 'app'),
        'update-index',
        '--add',
        '--cacheinfo',
        `160000,${'1'.repeat(40)},${path}`
      )
    }

    const limited = await scan(folder, { 'git.detectSubmodulesLimit': 2 })
    expect(rows(limited)).toEqual([
      { path: 'app', parent: null, kind: 'repository' },
      { path: 'app/one', parent: 'app', kind: 'submodule' },
      { path: 'app/two', parent: 'app', kind: 'submodule' }
    ])
    expect(limited.repos[0]?.uninitializedSubmodules).toBeUndefined()
    expect(limited.truncated).toBe(true)

    const full = await scan(folder)
    expect(full.repos[0]?.uninitializedSubmodules).toEqual(['app/three'])
    expect(full.truncated).toBe(false)
  })
})
