import { execFileSync } from 'node:child_process'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { collectMultiRepoWorkspaceStatus } from '../source-control/multi-repo-status-aggregator'
import {
  commitCompanionMember,
  getCompanionFileDiff,
  pushCompanionMember
} from './project-worktree-companion-actions'
import { gitDiffReadDedupe } from '../../../git/source-control/git-read-cache-invalidation'
import type { GitDiffResult } from '../../../../shared/git/diff/git-diff-compare-types'
import type * as TaskFolderGit from './task-folder-git'
import { companionStore, git } from './project-worktree-companion.test-fixture'

const forgeRemote = vi.hoisted(() => {
  const state: { url: string | null } = { url: null }
  return state
})

// Why: pushes go to a local bare repository, so the forge URL is reported in its place.
vi.mock('./task-folder-git', async (importOriginal) => {
  const actual = await importOriginal<typeof TaskFolderGit>()
  return {
    ...actual,
    runTaskFolderGit: (cwd: string, args: readonly string[]) =>
      forgeRemote.url !== null && args[0] === 'remote' && args[1] === 'get-url'
        ? Promise.resolve(`${forgeRemote.url}\n`)
        : actual.runTaskFolderGit(cwd, args)
  }
})

const tempDirs: string[] = []

afterEach(async () => {
  forgeRemote.url = null
  for (const dir of tempDirs.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true }).catch(() => undefined)
  }
})

function gitOutput(cwd: string, ...args: string[]): string {
  return execFileSync('git', args, { cwd, encoding: 'utf8' })
}

async function readStatusToken(root: string) {
  const { repositories } = await collectMultiRepoWorkspaceStatus({ workspaceRoot: root })
  return repositories[0]?.statusToken
}

it('refuses a stale commit before touching the index and stages only reviewed literal paths', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'orca-reviewed-')))
  tempDirs.push(root)
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'config', 'user.name', 'Test')
  git(root, 'config', 'user.email', 'test@example.invalid')
  git(root, 'commit', '--allow-empty', '-qm', 'init')
  await fs.writeFile(path.join(root, '[a].txt'), 'reviewed')
  const args = {
    store: companionStore(root),
    worktreeId: 'task-ws',
    memberRootPath: root,
    message: 'reviewed',
    expectedStatus: await readStatusToken(root)
  }
  await fs.writeFile(path.join(root, 'a.txt'), 'late')
  await expect(commitCompanionMember(args)).rejects.toThrow('Repository changed')
  expect(gitOutput(root, 'diff', '--cached', '--name-only')).toBe('')
  await commitCompanionMember({
    ...args,
    expectedStatus: await readStatusToken(root),
    selectedPaths: ['[a].txt']
  })
  expect(gitOutput(root, 'ls-tree', '--name-only', 'HEAD')).toBe('[a].txt\n')
  expect(gitOutput(root, 'status', '--porcelain')).toBe('?? a.txt\n')
})

it('keeps a read after the commit from joining one begun before it', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'orca-member-reads-')))
  tempDirs.push(root)
  git(root, 'init', '-q', '-b', 'main')
  git(root, 'config', 'user.name', 'Test')
  git(root, 'config', 'user.email', 'test@example.invalid')
  await fs.writeFile(path.join(root, 'a.txt'), 'new')
  git(root, 'add', 'a.txt')
  const expectedStatus = await readStatusToken(root)
  const diff = (modifiedContent: string): GitDiffResult => ({
    kind: 'text',
    originalContent: '',
    modifiedContent,
    originalIsBinary: false,
    modifiedIsBinary: false
  })
  const before = Promise.withResolvers<GitDiffResult>()
  const stale = gitDiffReadDedupe.run('member', () => before.promise)

  await commitCompanionMember({
    store: companionStore(root),
    worktreeId: 'task-ws',
    memberRootPath: root,
    message: 'commit',
    expectedStatus
  })

  const fresh = gitDiffReadDedupe.run('member', async () => diff('after'))
  before.resolve(diff('before'))
  await expect(stale).resolves.toMatchObject({ modifiedContent: 'before' })
  await expect(fresh).resolves.toMatchObject({ modifiedContent: 'after' })
})

function diffHeaders(diff: string): string[] {
  return diff.split('\n').filter((line) => line.startsWith('diff --git '))
}

it('diffs a bracketed path literally instead of as a glob', async () => {
  const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'orca-companion-diff-')))
  tempDirs.push(root)
  const pagesDir = path.join(root, 'pages')
  await fs.mkdir(pagesDir)
  git(root, 'init', '-q', '-b', 'main')
  // `pages/[id].tsx` as a glob also matches these single-character siblings.
  const files = ['[id].tsx', 'i.tsx', 'd.tsx']
  for (const name of files) {
    await fs.writeFile(path.join(pagesDir, name), 'base\n')
  }
  git(root, 'add', '.')
  git(root, 'commit', '-qm', 'init')
  for (const name of files) {
    await fs.writeFile(path.join(pagesDir, name), 'staged\n')
  }
  git(root, 'add', '.')
  for (const name of files) {
    await fs.writeFile(path.join(pagesDir, name), 'unstaged\n')
  }

  const { diff } = await getCompanionFileDiff({
    store: companionStore(root),
    worktreeId: 'task-ws',
    memberRootPath: root,
    filePath: 'pages/[id].tsx'
  })

  const [staged = '', unstaged = ''] = diff.split('=== Unstaged (not in commit) ===')
  const expectedHeader = 'diff --git a/pages/[id].tsx b/pages/[id].tsx'
  expect(diffHeaders(staged)).toEqual([expectedHeader])
  expect(diffHeaders(unstaged)).toEqual([expectedHeader])
  expect(staged).toContain('+staged')
  expect(unstaged).toContain('+unstaged')
})

it.skipIf(process.platform === 'win32')(
  'previews an untracked symlink without reading its target',
  async () => {
    const parent = await fs.realpath(
      await fs.mkdtemp(path.join(os.tmpdir(), 'orca-companion-link-'))
    )
    tempDirs.push(parent)
    const root = path.join(parent, 'repo')
    await fs.mkdir(root)
    git(root, 'init', '-q', '-b', 'main')
    await fs.writeFile(path.join(parent, 'outside'), 'private contents')
    await fs.symlink('../outside', path.join(root, 'shortcut'))
    const { diff } = await getCompanionFileDiff({
      store: companionStore(root),
      worktreeId: 'task-ws',
      memberRootPath: root,
      filePath: 'shortcut',
      untracked: true
    })
    expect(diff).toBe('--- /dev/null\n+++ b/shortcut\n+../outside')
  }
)

// Windows treats a backslash as a separator, so a literal-backslash name cannot exist there.
it.skipIf(process.platform === 'win32')(
  'diffs a POSIX file name containing a literal backslash',
  async () => {
    const root = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'orca-companion-diff-')))
    tempDirs.push(root)
    git(root, 'init', '-q', '-b', 'main')
    const literalName = 'docs\\guide.ts'
    await fs.writeFile(path.join(root, literalName), 'one\ntwo\n')

    const { diff } = await getCompanionFileDiff({
      store: companionStore(root),
      worktreeId: 'task-ws',
      memberRootPath: root,
      filePath: literalName,
      untracked: true
    })

    expect(diff).toContain(`+++ b/${literalName}`)
    expect(diff).toContain('+one')
  }
)

it.each([
  { name: 'a branch no other ref shares', tag: null },
  // `rev-parse --abbrev-ref HEAD` prints `heads/release` here.
  { name: 'a branch a tag shares its name with', tag: 'release' }
])('pushes $name to the remote branch of the same name', async ({ tag }) => {
  const parent = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'orca-companion-push-')))
  tempDirs.push(parent)
  const remote = path.join(parent, 'remote.git')
  const root = path.join(parent, 'web')
  git(parent, 'init', '-q', '--bare', remote)
  git(parent, 'init', '-q', '-b', 'release', root)
  git(root, 'commit', '-q', '--allow-empty', '-m', 'init')
  git(root, 'remote', 'add', 'origin', remote)
  if (tag) {
    git(root, 'tag', tag)
  }

  const expectedStatus = await readStatusToken(root)
  git(root, 'checkout', '-qb', 'other')
  await expect(
    pushCompanionMember({
      store: companionStore(root),
      worktreeId: 'task-ws',
      memberRootPath: root,
      expectedStatus
    })
  ).rejects.toThrow('Repository changed')
  git(root, 'switch', 'release')
  const result = await pushCompanionMember({
    expectedStatus,
    store: companionStore(root),
    worktreeId: 'task-ws',
    memberRootPath: root
  })

  expect(result.branch).toBe('release')
  expect(gitOutput(remote, 'for-each-ref', '--format=%(refname)', 'refs/heads/')).toBe(
    'refs/heads/release\n'
  )
  expect(gitOutput(root, 'rev-parse', '--symbolic-full-name', 'release@{upstream}')).toBe(
    'refs/remotes/origin/release\n'
  )
})

it.each([
  {
    name: 'a GitLab group named _git',
    remoteUrl: 'https://gitlab.example.com/platform/_git/web.git',
    expected:
      'https://gitlab.example.com/platform/_git/web/-/merge_requests/new?merge_request[source_branch]=release'
  },
  {
    name: 'a Bitbucket path containing _git',
    remoteUrl: 'https://bitbucket.example.com/scm/_git/web.git',
    expected: 'https://bitbucket.example.com/scm/_git/web/pull-requests/new?source=release'
  },
  {
    name: 'an Azure DevOps SSH remote',
    remoteUrl: 'git@ssh.dev.azure.com:v3/contoso/Fabrikam/web',
    expected: 'https://dev.azure.com/contoso/Fabrikam/_git/web/pullrequestcreate?sourceRef=release'
  }
])('opens the create-PR page for $name', async ({ remoteUrl, expected }) => {
  const parent = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'orca-companion-push-')))
  tempDirs.push(parent)
  const remote = path.join(parent, 'remote.git')
  const root = path.join(parent, 'web')
  git(parent, 'init', '-q', '--bare', remote)
  git(parent, 'init', '-q', '-b', 'release', root)
  git(root, 'commit', '-q', '--allow-empty', '-m', 'init')
  git(root, 'remote', 'add', 'origin', remote)
  forgeRemote.url = remoteUrl

  const result = await pushCompanionMember({
    expectedStatus: await readStatusToken(root),
    store: companionStore(root),
    worktreeId: 'task-ws',
    memberRootPath: root
  })

  expect(result.compareUrl).toBe(expected)
})

async function amendRepo() {
  const parent = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'orca-amend-')))
  tempDirs.push(parent)
  const root = path.join(parent, 'web')
  git(parent, 'init', '-q', '-b', 'main', root)
  git(root, 'config', 'user.name', 'Test')
  git(root, 'config', 'user.email', 'test@example.invalid')
  git(root, 'commit', '--allow-empty', '-qm', 'base')
  await fs.writeFile(path.join(root, 'a.txt'), 'one\n')
  git(root, 'add', 'a.txt')
  git(root, 'commit', '-qm', 'draft')
  const amend = async (expectedStatus: string | undefined, store = companionStore(root)) =>
    commitCompanionMember({
      store,
      worktreeId: 'task-ws',
      memberRootPath: root,
      message: 'final',
      amend: true,
      stageAllIfIndexEmpty: false,
      expectedStatus
    })
  return { parent, root, amend }
}

it('amends the last commit with the reviewed staged content', async () => {
  const { root, amend } = await amendRepo()
  await fs.writeFile(path.join(root, 'b.txt'), 'two\n')
  git(root, 'add', 'b.txt')

  const result = await amend(await readStatusToken(root))

  expect(gitOutput(root, 'log', '--format=%s')).toBe('final\nbase\n')
  expect(gitOutput(root, 'ls-tree', '--name-only', 'HEAD')).toBe('a.txt\nb.txt\n')
  expect(result.commitHash).toBe(gitOutput(root, 'rev-parse', '--short', 'HEAD').trim())
  // The next reviewed action continues from the amended commit without another refresh.
  expect(result.statusToken).toBe(await readStatusToken(root))
})

it('rewords the last commit with nothing staged and leaves unstaged changes alone', async () => {
  const { root, amend } = await amendRepo()
  await fs.writeFile(path.join(root, 'a.txt'), 'edited\n')
  await fs.writeFile(path.join(root, 'new.txt'), 'untracked\n')

  await amend(await readStatusToken(root))

  expect(gitOutput(root, 'log', '--format=%s')).toBe('final\nbase\n')
  expect(gitOutput(root, 'show', 'HEAD:a.txt')).toBe('one\n')
  expect(gitOutput(root, 'status', '--porcelain')).toBe(' M a.txt\n?? new.txt\n')
})

it('refuses to amend content staged after the review', async () => {
  const { root, amend } = await amendRepo()
  const head = gitOutput(root, 'rev-parse', 'HEAD')
  const reviewed = await readStatusToken(root)
  await fs.writeFile(path.join(root, 'late.txt'), 'late\n')
  git(root, 'add', 'late.txt')

  await expect(amend(reviewed)).rejects.toThrow('Repository changed')
  expect(gitOutput(root, 'rev-parse', 'HEAD')).toBe(head)
  expect(gitOutput(root, 'status', '--porcelain')).toBe('A  late.txt\n')
})

it('refuses to amend a checkout that replaced the recorded one', async () => {
  const { parent, root, amend } = await amendRepo()
  const store = companionStore(root)
  const member = store.getWorktreeMetaForHost('task-ws')?.taskFolderMembers?.[0]
  const { ino } = await fs.lstat(path.join(root, '.git'))
  Object.assign(member ?? {}, { gitMarkerInode: `1:${ino}` })
  const reviewed = await readStatusToken(root)
  // The copy has the same commit, index and files, so only its identity tells it apart.
  await fs.rename(root, path.join(parent, 'original'))
  await fs.cp(path.join(parent, 'original'), root, { recursive: true, preserveTimestamps: true })
  const head = gitOutput(root, 'rev-parse', 'HEAD')

  await expect(amend(reviewed, store)).rejects.toThrow('has been replaced')
  expect(gitOutput(root, 'rev-parse', 'HEAD')).toBe(head)
})

it('refuses to amend while a git am is paused', async () => {
  const { parent, root, amend } = await amendRepo()
  git(root, 'checkout', '-qb', 'patched')
  await fs.writeFile(path.join(root, 'a.txt'), 'patched\n')
  git(root, 'commit', '-qam', 'patch')
  const patch = path.join(parent, 'a.patch')
  await fs.writeFile(patch, gitOutput(root, 'format-patch', '-1', '--stdout'))
  git(root, 'checkout', '-q', 'main')
  await fs.writeFile(path.join(root, 'a.txt'), 'conflicting\n')
  git(root, 'commit', '-qam', 'conflicting')
  expect(() => git(root, 'am', patch)).toThrow()
  const head = gitOutput(root, 'rev-parse', 'HEAD')

  await expect(amend(await readStatusToken(root))).rejects.toThrow(
    'Finish or abort the git am in progress before committing.'
  )
  expect(gitOutput(root, 'rev-parse', 'HEAD')).toBe(head)
})
