import { mkdir, mkdtemp, rm, symlink, unlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runProcess } from '@orca/process-host'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getRefWorkingTreeChanges } from './ref-working-tree-compare'
import { getRefWorkingTreeDiff } from './ref-working-tree-diff'

let directory: string
async function gitIn(cwd: string, ...args: string[]): Promise<string> {
  const result = await runProcess({ program: 'git', args, cwd })
  if (result.code !== 0) {
    throw new Error(result.stderr)
  }
  return result.stdout.trim()
}
const git = (...args: string[]): Promise<string> => gitIn(directory, ...args)
async function initRepo(path: string): Promise<void> {
  await gitIn(path, 'init', '-q')
  await gitIn(path, 'symbolic-ref', 'HEAD', 'refs/heads/main')
  await gitIn(path, 'config', 'commit.gpgsign', 'false')
  await gitIn(path, 'config', 'core.hooksPath', '')
}
async function commitAllIn(path: string, message: string): Promise<void> {
  await gitIn(path, 'add', '-A')
  await gitIn(
    path,
    '-c',
    'user.name=T',
    '-c',
    'user.email=t@example.test',
    'commit',
    '-qm',
    message
  )
}
const commitAll = (message: string): Promise<void> => commitAllIn(directory, message)
beforeEach(async () => {
  directory = await mkdtemp(join(tmpdir(), 'orca-ref-working-tree-'))
  await initRepo(directory)
})
afterEach(async () => {
  await rm(directory, { recursive: true, force: true })
})

describe('ref and working tree changes', () => {
  it('lists what differs from the ref, skipping index removals the disk still matches', async () => {
    await writeFile(join(directory, 'committed.txt'), 'base\n')
    await writeFile(join(directory, 'staged.txt'), 'base\n')
    await writeFile(join(directory, 'unstaged.txt'), 'base\n')
    await writeFile(join(directory, 'old-name.txt'), 'rename me\nline two\nline three\n')
    await writeFile(join(directory, 'deleted.txt'), 'gone\n')
    await writeFile(join(directory, 'same.txt'), 'same\n')
    await writeFile(join(directory, 'ignored.txt'), 'ignored\n')
    await writeFile(join(directory, 'kept.txt'), 'kept\n')
    await commitAll('base')
    await git('branch', 'base')
    await writeFile(join(directory, 'committed.txt'), 'on main\n')
    await commitAll('main')

    await writeFile(join(directory, 'staged.txt'), 'staged\n')
    await git('add', 'staged.txt')
    await writeFile(join(directory, 'unstaged.txt'), 'unstaged\n')
    await git('mv', 'old-name.txt', 'new-name.txt')
    await git('rm', '-q', 'deleted.txt')
    await writeFile(join(directory, 'untracked.txt'), 'new\n')
    await git('rm', '-q', '--cached', 'same.txt')
    await writeFile(join(directory, '.gitignore'), 'ignored.txt\n')
    await git('rm', '-q', '--cached', 'ignored.txt')
    await git('rm', '-q', '--cached', 'kept.txt')
    await writeFile(join(directory, 'kept.txt'), 'kept, then changed\n')

    const result = await getRefWorkingTreeChanges(directory, 'base')

    expect(result.commitOid).toBe(await git('rev-parse', 'base'))
    expect(result.entries).toEqual([
      { path: '.gitignore', status: 'untracked' },
      { path: 'committed.txt', status: 'modified', added: 1, removed: 1 },
      { path: 'deleted.txt', status: 'deleted', added: 0, removed: 1 },
      // Out of the index with other content on disk: the disk's file differs, it is not deleted.
      { path: 'kept.txt', status: 'modified' },
      { path: 'new-name.txt', status: 'renamed', oldPath: 'old-name.txt', added: 0, removed: 0 },
      { path: 'staged.txt', status: 'modified', added: 1, removed: 1 },
      { path: 'unstaged.txt', status: 'modified', added: 1, removed: 1 },
      { path: 'untracked.txt', status: 'untracked' }
    ])
  })

  it("rejects a ref that does not name a commit with Git's message", async () => {
    await writeFile(join(directory, 'file.txt'), 'x\n')
    await commitAll('base')

    await expect(getRefWorkingTreeChanges(directory, 'missing-branch')).rejects.toThrow(/^fatal: /)
  })
})

describe('ref and working tree diff', () => {
  it('reads the ref side at the commit and the disk side, editable only for existing text', async () => {
    await writeFile(join(directory, 'file.txt'), 'at base\n')
    await writeFile(join(directory, 'old-name.txt'), 'old body\nline two\nline three\n')
    await writeFile(join(directory, 'removed.txt'), 'removed\n')
    await commitAll('base')
    const commitOid = await git('rev-parse', 'HEAD')
    await writeFile(join(directory, 'file.txt'), 'edited on disk\n')
    await git('mv', 'old-name.txt', 'new-name.txt')
    await writeFile(join(directory, 'new-name.txt'), 'old body\nline two\nline three\nadded\n')
    await unlink(join(directory, 'removed.txt'))
    await writeFile(join(directory, 'untracked.txt'), 'new\n')

    expect(await getRefWorkingTreeDiff(directory, { commitOid, filePath: 'file.txt' })).toEqual({
      kind: 'text',
      originalContent: 'at base\n',
      modifiedContent: 'edited on disk\n',
      originalIsBinary: false,
      modifiedIsBinary: false,
      workingTreeEditable: true
    })
    expect(
      await getRefWorkingTreeDiff(directory, {
        commitOid,
        filePath: 'new-name.txt',
        oldPath: 'old-name.txt'
      })
    ).toMatchObject({
      originalContent: 'old body\nline two\nline three\n',
      modifiedContent: 'old body\nline two\nline three\nadded\n',
      workingTreeEditable: true
    })
    expect(
      await getRefWorkingTreeDiff(directory, { commitOid, filePath: 'untracked.txt' })
    ).toMatchObject({ originalContent: '', modifiedContent: 'new\n', workingTreeEditable: true })
    expect(
      await getRefWorkingTreeDiff(directory, { commitOid, filePath: 'removed.txt' })
    ).toMatchObject({
      originalContent: 'removed\n',
      modifiedContent: '',
      workingTreeEditable: false
    })
  })

  it('shows symbolic links as their targets and type changes read-only', async () => {
    await writeFile(join(directory, 'typed'), 'regular file\n')
    await symlink('a.txt', join(directory, 'link'))
    await commitAll('base')
    const commitOid = await git('rev-parse', 'HEAD')
    await unlink(join(directory, 'link'))
    await symlink('b.txt', join(directory, 'link'))
    await unlink(join(directory, 'typed'))
    await symlink('elsewhere', join(directory, 'typed'))

    expect((await getRefWorkingTreeChanges(directory, commitOid)).entries).toEqual([
      expect.objectContaining({ path: 'link', status: 'modified' }),
      expect.objectContaining({ path: 'typed', status: 'modified' })
    ])
    expect(await getRefWorkingTreeDiff(directory, { commitOid, filePath: 'link' })).toMatchObject({
      originalContent: 'a.txt',
      modifiedContent: 'b.txt',
      workingTreeEditable: false
    })
    expect(await getRefWorkingTreeDiff(directory, { commitOid, filePath: 'typed' })).toMatchObject({
      originalContent: 'regular file\n',
      modifiedContent: 'elsewhere',
      workingTreeEditable: false
    })
  })

  it('shows a submodule as its commit pointer, read-only', async () => {
    const upstream = `${directory}-sub`
    await mkdir(upstream)
    try {
      await initRepo(upstream)
      await writeFile(join(upstream, 's.txt'), '1\n')
      await commitAllIn(upstream, 'sub')
      await git('-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', upstream, 'sub')
      await commitAll('add sub')
      const commitOid = await git('rev-parse', 'HEAD')
      const before = await gitIn(join(directory, 'sub'), 'rev-parse', 'HEAD')
      await writeFile(join(directory, 'sub', 's.txt'), '2\n')
      await commitAllIn(join(directory, 'sub'), 'move')
      const after = await gitIn(join(directory, 'sub'), 'rev-parse', 'HEAD')

      expect(await getRefWorkingTreeDiff(directory, { commitOid, filePath: 'sub' })).toMatchObject({
        originalContent: `Subproject commit ${before}\n`,
        modifiedContent: `Subproject commit ${after}\n`,
        workingTreeEditable: false
      })
    } finally {
      await rm(upstream, { recursive: true, force: true })
    }
  })
})
