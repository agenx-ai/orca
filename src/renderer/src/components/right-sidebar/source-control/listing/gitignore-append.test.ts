import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { RuntimeGitContext } from '@/runtime/source-control/git/runtime-git-client-context'
import { appendGitignorePaths, appendRepoGitignore } from './gitignore-append'

const readDir = vi.hoisted(() => vi.fn())
const readFile = vi.hoisted(() => vi.fn())
const writeFile = vi.hoisted(() => vi.fn())

vi.mock('@/runtime/files/reads/runtime-directory-read', () => ({ readRuntimeDirectory: readDir }))
vi.mock('@/runtime/files/reads/runtime-file-read-client', () => ({
  readRuntimeFileContent: readFile
}))
vi.mock('@/runtime/files/mutations/runtime-file-mutation-client', () => ({
  writeRuntimeFile: writeFile
}))

const context: RuntimeGitContext = {
  target: { kind: 'local' },
  worktreeId: 'wt',
  worktreePath: '/repo'
}

describe('appendGitignorePaths', () => {
  it('starts a new line only when the last one has text, and escapes like VS Code', () => {
    expect(appendGitignorePaths('', ['a.log'])).toBe('a.log\n')
    expect(appendGitignorePaths('dist/\n', ['a.log', 'b[1].txt'])).toBe(
      'dist/\na.log\nb\\[1].txt\n'
    )
    expect(appendGitignorePaths('dist/', ['dir\\c.txt'])).toBe('dist/\ndir/c.txt\n')
  })
})

describe('appendRepoGitignore', () => {
  beforeEach(() => {
    readDir.mockReset()
    readFile.mockReset()
    writeFile.mockReset()
  })

  it('writes with a lossless UTF-8 precondition', async () => {
    readDir.mockResolvedValue([{ name: '.gitignore', isDirectory: false, isSymlink: false }])
    readFile.mockResolvedValue({ content: 'dist/\n', isBinary: false })
    writeFile.mockResolvedValue({ ok: true })
    await appendRepoGitignore(context, ['a.log'])
    expect(writeFile).toHaveBeenCalledWith(
      context,
      '/repo/.gitignore',
      'dist/\na.log\n',
      undefined,
      expect.objectContaining({ allowMissing: false, requireLosslessUtf8: true })
    )
  })

  it('refuses a symbolic link without writing', async () => {
    readDir.mockResolvedValue([{ name: '.gitignore', isDirectory: false, isSymlink: true }])
    await expect(appendRepoGitignore(context, ['a.log'])).rejects.toThrow(/symbolic link/)
    expect(readFile).not.toHaveBeenCalled()
    expect(writeFile).not.toHaveBeenCalled()
  })

  it('reports a file that is not UTF-8 text', async () => {
    readDir.mockResolvedValue([{ name: '.gitignore', isDirectory: false, isSymlink: false }])
    readFile.mockResolvedValue({ content: 'caf�\n', isBinary: false })
    writeFile.mockResolvedValue({ ok: false, diskConflict: 'not-utf8' })
    await expect(appendRepoGitignore(context, ['a.log'])).rejects.toThrow(/not UTF-8/)
  })
})
