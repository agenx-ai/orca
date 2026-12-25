import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { restoreCommitFile, unsafeRestoreContentReason } from './commit-file-restore'
import { presentFileRevision } from './use-commit-file-actions'

const mocks = vi.hoisted(() => ({
  readRevision: vi.fn(),
  refDiff: vi.fn(),
  readDir: vi.fn(),
  createPath: vi.fn(),
  writeFile: vi.fn()
}))

vi.mock('@/i18n/i18n', () => ({ translate: (_key: string, fallback: string) => fallback }))
vi.mock('@/components/editor/loading/git-revision-file-content', () => ({
  readGitRevisionFileContent: mocks.readRevision
}))
vi.mock('@/runtime/source-control/git/runtime-git-diff-client', () => ({
  getRuntimeGitRefWorkingTreeDiff: mocks.refDiff
}))
vi.mock('@/runtime/files/reads/runtime-directory-read', () => ({
  readRuntimeDirectory: mocks.readDir
}))
vi.mock('@/runtime/files/mutations/runtime-file-mutation-client', () => ({
  createRuntimePath: mocks.createPath,
  writeRuntimeFile: mocks.writeFile
}))
const context: RuntimeGitContext = {
  target: { kind: 'local' },
  worktreeId: 'wt',
  worktreePath: '/repo'
}
const OID = 'a'.repeat(40)

function missing(): Error {
  return new Error('ENOENT: no such file or directory')
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) {
    mock.mockReset()
  }
  mocks.writeFile.mockResolvedValue({ ok: true })
  mocks.readRevision.mockResolvedValue({ content: 'text\n', isBinary: false })
  mocks.readDir.mockResolvedValue([])
})

describe('unsafeRestoreContentReason', () => {
  it('refuses replaced bytes and LFS pointers', () => {
    expect(unsafeRestoreContentReason('caf�')).toMatch(/not UTF-8/)
    expect(
      unsafeRestoreContentReason('version https://git-lfs.github.com/spec/v1\noid sha256:1\n')
    ).toMatch(/Git LFS/)
    expect(unsafeRestoreContentReason('plain\n')).toBeNull()
  })
})

describe('restoreCommitFile', () => {
  it('writes the revision text into an existing directory', async () => {
    mocks.readDir.mockResolvedValue([{ name: 'f.ts', isDirectory: false, isSymlink: false }])
    await restoreCommitFile(context, OID, 'src/f.ts', true)
    expect(mocks.readDir).toHaveBeenCalledWith(context, '/repo/src', { followSymlinks: false })
    expect(mocks.createPath).not.toHaveBeenCalled()
    expect(mocks.writeFile).toHaveBeenCalledWith(context, '/repo/src/f.ts', 'text\n')
  })

  it('refuses a symbolic link in the working tree without writing', async () => {
    mocks.readDir.mockResolvedValue([{ name: 'f.ts', isDirectory: false, isSymlink: true }])
    await expect(restoreCommitFile(context, OID, 'src/f.ts', true)).rejects.toThrow(/symbolic link/)
    expect(mocks.writeFile).not.toHaveBeenCalled()
  })

  it('creates the parent directories a later commit removed', async () => {
    mocks.readDir.mockImplementation(async (_context: unknown, path: string) => {
      if (path === '/repo') {
        return []
      }
      throw missing()
    })
    await restoreCommitFile(context, OID, 'a/b/f.ts', true)
    expect(mocks.createPath.mock.calls.map((call) => call[1])).toEqual(['/repo/a', '/repo/a/b'])
    expect(mocks.writeFile).toHaveBeenCalledWith(context, '/repo/a/b/f.ts', 'text\n')
  })

  it('refuses text that cannot stand for the committed bytes', async () => {
    mocks.readRevision.mockResolvedValue({ content: 'bin�', isBinary: false })
    await expect(restoreCommitFile(context, OID, 'f.bin', true)).rejects.toThrow(/not UTF-8/)
    expect(mocks.writeFile).not.toHaveBeenCalled()
  })

  it('reads the committed side of a compare when blame cannot read the file', async () => {
    mocks.readRevision.mockResolvedValue({ content: '', isBinary: false, loadError: 'too large' })
    mocks.refDiff.mockResolvedValue({ kind: 'text', originalContent: 'big\n' })
    await restoreCommitFile(context, OID, 'f.ts', true)
    expect(mocks.refDiff).toHaveBeenCalledWith(
      context,
      { commitOid: OID, filePath: 'f.ts' },
      { wakeWslDistro: true }
    )
    expect(mocks.writeFile).toHaveBeenCalledWith(context, '/repo/f.ts', 'big\n')
  })

  it('refuses a render-limited fallback diff instead of writing an empty file', async () => {
    mocks.readRevision.mockResolvedValue({ content: '', isBinary: false, loadError: 'too large' })
    mocks.refDiff.mockResolvedValue({
      kind: 'text',
      originalContent: '',
      modifiedContent: '',
      originalIsBinary: false,
      modifiedIsBinary: false,
      largeDiffRenderLimit: {
        limited: true,
        reason: 'character-count',
        lineCounts: null,
        characterCount: 7_000_000,
        limits: { maxLinesPerSide: 120_000, maxCombinedCharacters: 6_000_000 }
      }
    })
    await expect(restoreCommitFile(context, OID, 'f.ts', true)).rejects.toThrow(/too large/)
    expect(mocks.writeFile).not.toHaveBeenCalled()
  })

  it('reports the blame failure when the host cannot compare', async () => {
    mocks.readRevision.mockResolvedValue({ content: '', isBinary: false, loadError: 'too large' })
    await expect(restoreCommitFile(context, OID, 'f.ts', false)).rejects.toThrow('too large')
    expect(mocks.refDiff).not.toHaveBeenCalled()
  })
})

describe('presentFileRevision', () => {
  it('reads a deleted file at the commit before', () => {
    const revision = { oid: OID, label: 'abc1234', parentOid: 'b'.repeat(40) }
    expect(presentFileRevision(revision, { status: 'modified' })).toBe(revision)
    expect(presentFileRevision(revision, { status: 'deleted' })).toEqual({
      oid: 'b'.repeat(40),
      label: 'abc1234^'
    })
    expect(presentFileRevision({ oid: OID, label: 'stash@{0}' }, { status: 'deleted' })).toBeNull()
  })
})
