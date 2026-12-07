import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { GIT_STATUS_METHODS } from '../source-control/git/git-status-methods'
import { createLocalGitProvider } from '../../../../providers/git/local-provider'
import type { GitProviderStatusOptions } from '../../../../providers/git/status-options'
import type { OrcaRuntimeService } from '../../../orca-runtime'
import {
  createFolderNestedGitSelector,
  parseFolderNestedGitSelector
} from '../../../../../shared/folder-workspaces/folder-nested-git'
import type {
  FolderNestedRepoScanOptions,
  FolderNestedRepoScanResult
} from '../../../../../shared/folder-workspaces/folder-nested-git'
import { eraseRpcMethods, isStreamingMethod } from '../../core'
import { FOLDER_REPO_METHODS } from './folder-repos-rpc-methods'
import { FolderReposScan } from '../../../../../shared/rpc-contract/folder-repos/folder-repos-params'
import {
  createLinkedWorktreeGitSelector,
  parseLinkedWorktreeGitSelector
} from '../../../../../shared/git/worktrees/git-linked-worktree-selector'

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

async function writeSettings(folder: string, content: string | Record<string, unknown>) {
  const path = join(folder, '.vscode', 'settings.json')
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, typeof content === 'string' ? content : JSON.stringify(content))
  return path
}

function folderRequest(folder: string, name: string, params = {}) {
  const method = eraseRpcMethods(FOLDER_REPO_METHODS).find((candidate) => candidate.name === name)
  if (!method || isStreamingMethod(method)) {
    throw new Error(`Missing ${name}`)
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: these handlers only resolve the folder target.
  const runtime = {
    resolveRuntimeFileTarget: async () => ({
      worktree: { path: folder },
      executionHostId: 'local'
    })
  } as unknown as OrcaRuntimeService
  return method.handler({ folderWorktree: 'folder:f1', ...params }, { runtime })
}

async function scanCurrentSettings(
  folder: string,
  options: FolderNestedRepoScanOptions = { includeRootRepo: true }
): Promise<FolderNestedRepoScanResult> {
  const params = FolderReposScan.parse({ folderWorktree: 'folder:f1', options })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: folderRepos.scan returns this result shape.
  return (await folderRequest(folder, 'folderRepos.scan', params)) as FolderNestedRepoScanResult
}

async function scan(
  folder: string,
  settings: Record<string, unknown> = {},
  includeRootRepo = true
): Promise<FolderNestedRepoScanResult> {
  await writeSettings(folder, settings)
  return scanCurrentSettings(folder, { includeRootRepo })
}

function rows(result: FolderNestedRepoScanResult) {
  return result.repos.map((repo) => ({
    path: repo.relativePath,
    parent: repo.parentRelativePath ?? null,
    kind: repo.isSubmodule ? 'submodule' : repo.isWorktree ? 'worktree' : 'repository'
  }))
}

describe('folderRepos.scan with real Git', () => {
  it('inherits only reached scopes and resolves explicit candidates from where they were declared', async () => {
    const outer = await tempFolder()
    const folder = join(outer, 'workspace')
    await writeSettings(outer, { 'git.autoRepositoryDetection': false })
    await writeSettings(folder, {
      'git.repositoryScanMaxDepth': 0,
      'git.repositoryScanIgnoredFolders': ['generated', 'blocked'],
      'git.ignoredRepositories': ['a/visible', 'b/visible'],
      'git.scanRepositories': ['b/only/explicit', 'root-extra/through/deep', 'link/escape']
    })
    await writeSettings(
      join(folder, 'a'),
      `{
      // a and a/normal are not repositories
      "git.repositoryScanMaxDepth": 2,
      "git.repositoryScanIgnoredFolders": [],
      "git.ignoredRepositories": ["../b/plain"],
      "git.scanRepositories": ["extras/tmp/../through/deep", "../root-extra/through/other", "alias", "../../outside/escape",],
      "git.autorefresh": false,
      "git.autofetch": "all",
    }`
    )
    await writeSettings(join(folder, 'a', 'visible'), {
      'git.autofetch': false,
      'git.autofetchPeriod': 0
    })
    await writeSettings(join(folder, 'b'), { 'git.scanRepositories': [] })
    await writeSettings(join(folder, 'off'), { 'git.autoRepositoryDetection': false })
    await writeSettings(join(folder, 'off', 'branch'), {
      'git.autoRepositoryDetection': true,
      'git.scanRepositories': ['repo']
    })
    await writeSettings(join(folder, 'blocked', 'branch'), '{ not json')
    await writeSettings(join(folder, 'a', 'normal', 'task', 'beyond'), '{ not json')
    for (const path of [
      'a/visible',
      'a/generated',
      'a/normal/task',
      'a/normal/task/beyond',
      'a/extras/through/deep',
      'b/generated',
      'b/visible',
      'b/plain',
      'b/only/explicit',
      'blocked/branch',
      'off/branch/repo',
      'root-extra/through/canonical',
      'root-extra/through/deep',
      'root-extra/through/other'
    ]) {
      await repoWithCommit(join(folder, ...path.split('/')))
    }
    await repoWithCommit(join(outer, 'outside', 'escape'))
    await symlink(join(outer, 'outside'), join(folder, 'link'), 'junction')
    await symlink(
      join(folder, 'root-extra', 'through', 'canonical'),
      join(folder, 'a', 'alias'),
      'junction'
    )

    const result = await scanCurrentSettings(folder, { maxDepth: 2 })
    expect(result).toMatchObject({
      maxDepth: 2,
      settingsError: false,
      autorefresh: true,
      autofetch: false
    })
    expect(result.repos.map((repo) => repo.relativePath).sort()).toEqual([
      'a/extras/through/deep',
      'a/generated',
      'a/normal/task',
      'a/visible',
      'b/plain',
      'root-extra/through/deep'
    ])
    expect(result.repos.find((repo) => repo.relativePath === 'a/visible')?.refreshSettings).toEqual(
      {
        autorefresh: false,
        autofetch: false,
        autofetchPeriod: 60
      }
    )
    expect(
      result.repos.find((repo) => repo.relativePath === 'a/extras/through/deep')?.refreshSettings
    ).toEqual({
      autorefresh: false,
      autofetch: 'all',
      autofetchPeriod: 180
    })
    expect(result.repos.find((repo) => repo.relativePath === 'b/plain')?.refreshSettings).toEqual({
      autorefresh: true,
      autofetch: false,
      autofetchPeriod: 180
    })
  })

  it('follows explicit overrides on candidate ancestors below the recursive depth', async () => {
    const folder = await tempFolder()
    const deep = join(folder, 'team', 'deep')
    await repoWithCommit(join(deep, 'app'))
    await repoWithCommit(join(deep, 'side'))
    await writeSettings(join(folder, 'team', 'unreached'), '{ not json')
    await writeSettings(folder, {
      'git.repositoryScanMaxDepth': 1,
      'git.scanRepositories': ['team/deep/app']
    })
    await writeSettings(deep, { 'git.scanRepositories': ['app', './app', 'side'] })
    const included = await scanCurrentSettings(folder)
    expect(included.settingsError).toBe(false)
    expect(included.repos.map((row) => row.relativePath)).toEqual([
      'team/deep/app',
      'team/deep/side'
    ])

    await writeSettings(deep, { 'git.scanRepositories': [] })
    expect((await scanCurrentSettings(folder)).repos).toEqual([])
  })

  it('shares a fingerprint across scan depths without forgetting deeper settings edits', async () => {
    const folder = await tempFolder()
    const deep = join(folder, 'team', 'deep')
    await repoWithCommit(join(deep, 'app'))
    await writeSettings(deep, { 'git.autorefresh': false })
    const shallowScan = () => scanCurrentSettings(folder, { maxDepth: 1 })
    const deepScan = () => scanCurrentSettings(folder, { maxDepth: 3 })
    const readIdentity = () => folderRequest(folder, 'folderRepos.settings')

    const shallow = await shallowScan()
    expect(shallow.repos).toEqual([])
    const oldIdentity = { fingerprint: shallow.settingsFingerprint }
    const deepResult = await deepScan()
    expect(deepResult.settingsFingerprint).toBe(oldIdentity.fingerprint)
    expect(deepResult.repos[0]?.refreshSettings?.autorefresh).toBe(false)
    expect((await shallowScan()).settingsFingerprint).toBe(oldIdentity.fingerprint)
    await expect(readIdentity()).resolves.toMatchObject(oldIdentity)

    await writeSettings(deep, { 'git.autorefresh': true })
    await shallowScan()
    await expect(readIdentity()).resolves.not.toMatchObject(oldIdentity)
    const edited = await deepScan()
    expect(edited.repos[0]?.refreshSettings?.autorefresh).toBe(true)
    expect((await shallowScan()).settingsFingerprint).toBe(edited.settingsFingerprint)
    await expect(readIdentity()).resolves.toMatchObject({ fingerprint: edited.settingsFingerprint })
  })

  it('revalidates created, edited and deleted scope files and excludes in the scope that owns the list', async () => {
    const folder = await tempFolder()
    const packages = join(folder, 'packages')
    await repoWithCommit(join(packages, 'app'))
    const originalRootSettings = {
      'git.repositoryScanMaxDepth': 1,
      'git.scanRepositories': ['packages/app'],
      'git.ignoredRepositories': ['packages/app']
    }
    const rootSettings = await writeSettings(folder, originalRootSettings)
    const original = await scanCurrentSettings(folder)
    expect(original.repos).toEqual([])
    const readIdentity = () => folderRequest(folder, 'folderRepos.settings')
    await expect(readIdentity()).resolves.toMatchObject({
      fingerprint: original.settingsFingerprint
    })

    const scopedSettings = await writeSettings(
      packages,
      '{\n  // keep\n  "git.ignoredRepositories": [],\n}'
    )
    await expect(readIdentity()).resolves.not.toMatchObject({
      fingerprint: original.settingsFingerprint
    })
    const included = await scanCurrentSettings(folder)
    expect(included.repos.map((repo) => repo.relativePath)).toEqual(['packages/app'])
    await expect(readIdentity()).resolves.toMatchObject({
      fingerprint: included.settingsFingerprint
    })

    await expect(
      folderRequest(folder, 'folderRepos.exclude', { relativePath: 'packages/app' })
    ).resolves.toEqual({
      relativePath: 'packages/app'
    })
    expect(await readFile(rootSettings, 'utf8')).toBe(JSON.stringify(originalRootSettings))
    const content = await readFile(scopedSettings, 'utf8')
    expect(content).toContain('// keep')
    expect(content).toContain('"app"')
    await expect(readIdentity()).resolves.not.toMatchObject({
      fingerprint: included.settingsFingerprint
    })
    const excluded = await scanCurrentSettings(folder)
    expect(excluded.repos).toEqual([])
    await expect(readIdentity()).resolves.toMatchObject({
      fingerprint: excluded.settingsFingerprint
    })

    await rm(scopedSettings)
    await expect(readIdentity()).resolves.not.toMatchObject({
      fingerprint: excluded.settingsFingerprint
    })
  })

  it('uses the parent scope for detection and the discovered checkout scope for exclusions and refresh', async () => {
    const folder = await tempFolder()
    const parent = join(folder, 'enabled', 'main')
    const sibling = join(folder, 'disabled', 'main')
    for (const path of [parent, sibling]) {
      await repoWithCommit(path)
      await repoWithCommit(join(path, 'sub', 'kept'))
      await repoWithCommit(join(path, 'sub', 'overflow'))
      await writeFile(
        join(path, '.gitmodules'),
        ['kept', 'overflow']
          .map(
            (name) =>
              `[submodule "${name}"]\n\tpath = sub/${name}\n\turl = https://example.test/${name}.git\n`
          )
          .join('')
      )
      git(path, 'add', 'sub/kept', 'sub/overflow')
    }
    const side = join(folder, 'linked', 'worktrees')
    await mkdir(side, { recursive: true })
    git(parent, 'worktree', 'add', '-q', '-b', 'first', join(side, 'first'))
    git(parent, 'worktree', 'add', '-q', '-b', 'second', join(side, 'second'))
    git(parent, 'worktree', 'add', '-q', '-b', 'third', join(side, 'third'))
    git(sibling, 'worktree', 'add', '-q', '-b', 'sibling', join(side, 'sibling'))
    await writeSettings(folder, { 'git.repositoryScanMaxDepth': 2, 'git.detectSubmodules': false })
    await writeSettings(dirname(parent), {
      'git.detectSubmodules': true,
      'git.detectSubmodulesLimit': 1,
      'git.detectWorktrees': true,
      'git.detectWorktreesLimit': 1
    })
    await writeSettings(side, { 'git.ignoredRepositories': ['first'], 'git.autofetch': 'all' })
    await writeSettings(join(parent, 'sub'), { 'git.autorefresh': false })

    const result = await scanCurrentSettings(folder)
    expect(rows(result)).toEqual([
      { path: 'disabled/main', parent: null, kind: 'repository' },
      { path: 'enabled/main', parent: null, kind: 'repository' },
      { path: 'linked/worktrees/second', parent: 'enabled/main', kind: 'worktree' },
      { path: 'enabled/main/sub/kept', parent: 'enabled/main', kind: 'submodule' }
    ])
    expect(result.repos[2]?.refreshSettings).toMatchObject({ autofetch: 'all' })
    expect(result.repos[3]?.refreshSettings).toMatchObject({ autorefresh: false })
  })

  it('applies git.ignoreSubmodules when reporting the targeted nested repository status', async () => {
    const folder = await tempFolder()
    const external = await tempFolder()
    await writeSettings(folder, { 'git.ignoreSubmodules': 'dirty' })
    for (const parent of [join(folder, 'show', 'main'), join(folder, 'hide', 'main'), external]) {
      await repoWithCommit(parent)
      await repoWithCommit(join(parent, 'child'))
      await writeFile(
        join(parent, '.gitmodules'),
        '[submodule "child"]\n\tpath = child\n\turl = https://example.test/child.git\n'
      )
      git(parent, 'add', '.gitmodules', 'child')
      git(parent, 'commit', '-q', '-m', 'record submodule')
      await writeFile(join(parent, 'child', 'README.md'), 'dirty\n')
    }
    await writeSettings(join(folder, 'show'), { 'git.ignoreSubmodules': false })
    const alias = join(folder, 'alias')
    await symlink(external, alias, 'junction')
    const method = eraseRpcMethods(GIT_STATUS_METHODS).find(
      (candidate) => candidate.name === 'git.status'
    )
    if (!method || isStreamingMethod(method)) {
      throw new Error('Missing git.status')
    }
    const provider = createLocalGitProvider()
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: use the real Git provider with a fixture workspace route.
    const runtime = {
      resolveRuntimeFileTarget: async () => ({
        worktree: { path: folder },
        executionHostId: 'local'
      }),
      getRuntimeGitStatus: (selector: string, options: GitProviderStatusOptions) => {
        const path =
          parseLinkedWorktreeGitSelector(selector)?.worktreePath ??
          join(folder, parseFolderNestedGitSelector(selector)!.relativePath)
        return provider.getStatus(path, options)
      }
    } as unknown as OrcaRuntimeService
    const status = (worktree: string) =>
      method.handler({ worktree, includeLineStats: false }, { runtime })
    const show = createFolderNestedGitSelector('folder:f1', 'show/main')
    const hide = createFolderNestedGitSelector('folder:f1', 'hide/main')
    await expect(status(show)).resolves.toMatchObject({ entries: [{ path: 'child' }] })
    await expect(status(hide)).resolves.toMatchObject({ entries: [] })
    await expect(
      status(createLinkedWorktreeGitSelector(hide, join(folder, 'show', 'main')))
    ).resolves.toMatchObject({ entries: [{ path: 'child' }] })
    for (const target of [external, alias]) {
      await expect(status(createLinkedWorktreeGitSelector(show, target))).resolves.toMatchObject({
        entries: []
      })
    }
  })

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
        {
          relativePath: '.',
          displayName: 'project',
          depth: 0,
          branch: 'main',
          refreshSettings: { autorefresh: true, autofetch: false, autofetchPeriod: 180 }
        }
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
