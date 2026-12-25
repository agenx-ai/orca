import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { removeTree } from '../../../../shared/file-write/windows-transient-lock-removal'
import { getWrittenContentDiskSignature } from '../../../../shared/file-write/disk-baseline-signature'
import { writeLocalTextFileWithDiskPrecondition } from '../../../filesystem/local-file-io/local-disk-write-precondition'
import { installRealWorkerThreadChildProcesses } from '../../../worker-thread-child-process/worker-thread-child-process-real.test-fixtures'
import { gitExecFileAsync } from '../../command-runner/git-exec-file'
import { getRefWorkingTreeDiff } from '../comparisons/ref-working-tree-diff'
import { getDiff } from './file-diff'

installRealWorkerThreadChildProcesses()

const originalGbk = Buffer.from(
  '2f2f20d6d0bbaac8cbc3f1b9b2bacdb9facab9d3c3bcf2cce5d6d0cec4a1a30a',
  'hex'
)
const modifiedGbk = Buffer.from(
  '2f2f20d6d0bbaac8cbc3f1b9b2bacdb9facab9d3c3bcf2cce5d6d0cec4a1a30a2f2f20d0deb8c4cdeab3c90a',
  'hex'
)
const originalText = '// 中华人民共和国使用简体中文。\n'
const modifiedText = '// 中华人民共和国使用简体中文。\n// 修改完成\n'

describe('saving a diff decoded from a legacy encoding', () => {
  let repo: string

  const git = (args: string[]) => gitExecFileAsync(args, { cwd: repo })
  const commit = () =>
    git([
      '-c',
      'user.name=Diff Fixture',
      '-c',
      'user.email=fixture@example.invalid',
      '-c',
      'commit.gpgsign=false',
      '-c',
      'core.hooksPath=.git/hooks',
      'commit',
      '-qm',
      'original'
    ])

  beforeEach(async () => {
    repo = await mkdtemp(join(tmpdir(), 'orca-git-diff-encoding-save-'))
    await git(['init', '-q'])
    await git(['config', 'core.autocrlf', 'false'])
    await writeFile(join(repo, 'encoded.txt'), originalGbk)
    await git(['add', '--', 'encoded.txt'])
    await commit()
    await writeFile(join(repo, 'encoded.txt'), modifiedGbk)
  })

  afterEach(async () => {
    if (repo) {
      await removeTree(repo)
    }
  })

  it('uses the decoded diff baseline so unconfirmed save is not-utf8 instead of changed and converted save writes the working-side UTF-8 bytes', async () => {
    const path = join(repo, 'encoded.txt')
    const unstaged = await getDiff(repo, 'encoded.txt', false)
    expect(unstaged).toMatchObject({
      kind: 'text',
      originalContent: originalText,
      modifiedContent: modifiedText
    })
    if (unstaged.kind !== 'text' || unstaged.modifiedUtf8DiskSignature === undefined) {
      throw new Error('Expected a decoded unstaged diff baseline')
    }

    const headOid = (await git(['rev-parse', 'HEAD'])).stdout.trim()
    const refWorktree = await getRefWorkingTreeDiff(repo, {
      commitOid: headOid,
      filePath: 'encoded.txt'
    })
    expect(refWorktree).toMatchObject({
      kind: 'text',
      originalContent: originalText,
      modifiedContent: modifiedText
    })
    if (refWorktree.kind !== 'text' || refWorktree.modifiedUtf8DiskSignature === undefined) {
      throw new Error('Expected a decoded ref ↔ worktree baseline')
    }

    const unconfirmed = await writeLocalTextFileWithDiskPrecondition(
      path,
      `// 中华人民共和国使用简体中文。\n// 修改已确认\n`,
      {
        expectedSignature: unstaged.modifiedUtf8DiskSignature,
        allowMissing: false,
        requireLosslessUtf8: true
      }
    )
    expect(unconfirmed).toEqual({ ok: false, diskConflict: 'not-utf8' })
    const unconfirmedBytes = await readFile(path)
    expect(unconfirmedBytes).toHaveLength(modifiedGbk.length)
    expect(unconfirmedBytes.equals(modifiedGbk)).toBe(true)

    const unconfirmedRef = await writeLocalTextFileWithDiskPrecondition(
      path,
      `// 中华人民共和国使用简体中文。\n// 修改已确认\n`,
      {
        expectedSignature: refWorktree.modifiedUtf8DiskSignature,
        allowMissing: false,
        requireLosslessUtf8: true
      }
    )
    expect(unconfirmedRef).toEqual({ ok: false, diskConflict: 'not-utf8' })
    const unconfirmedRefBytes = await readFile(path)
    expect(unconfirmedRefBytes).toHaveLength(modifiedGbk.length)
    expect(unconfirmedRefBytes.equals(modifiedGbk)).toBe(true)

    const convertedText = '// 中华人民共和国使用简体中文。\n// 修改已确认\n'
    const converted = await writeLocalTextFileWithDiskPrecondition(path, convertedText, {
      expectedSignature: unstaged.modifiedUtf8DiskSignature,
      allowMissing: false,
      requireLosslessUtf8: false
    })
    expect(converted).toEqual({ ok: true })
    const convertedBytes = await readFile(path)
    const expectedConvertedBytes = Buffer.from(convertedText, 'utf8')
    expect(convertedBytes).toHaveLength(expectedConvertedBytes.length)
    expect(convertedBytes.equals(expectedConvertedBytes)).toBe(true)
    expect(convertedText).not.toContain('�')
    expect(getWrittenContentDiskSignature(convertedText)).not.toBe(
      unstaged.modifiedUtf8DiskSignature
    )
  })
})
