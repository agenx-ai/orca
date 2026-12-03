import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { getRefWorkingTreeDiff } from '../comparisons/ref-working-tree-diff'
import { getDiff } from './file-diff'

function git(dir: string, args: string[]): string {
  return execFileSync('git', args, { cwd: dir, stdio: 'pipe', encoding: 'utf-8' })
}

describe('getDiff index absence and checkout filters', () => {
  let repo: string

  beforeEach(() => {
    repo = mkdtempSync(path.join(tmpdir(), 'orca-file-diff-'))
    git(repo, ['init'])
    git(repo, ['config', 'user.email', 'test@example.com'])
    git(repo, ['config', 'user.name', 'Test User'])
    git(repo, ['config', 'core.autocrlf', 'false'])
  })

  afterEach(async () => {
    await rm(repo, { recursive: true, force: true })
  })

  it('keeps the unstaged left side empty when the index entry was removed, without falling back to HEAD', async () => {
    await writeFile(path.join(repo, 'doc.txt'), 'old-1\nold-2\n')
    git(repo, ['add', 'doc.txt'])
    git(repo, ['commit', '-m', 'initial'])
    git(repo, ['rm', 'doc.txt'])
    await writeFile(path.join(repo, 'doc.txt'), 'new-1\nnew-2\n')

    const unstaged = await getDiff(repo, 'doc.txt', false)
    expect(unstaged.kind).toBe('text')
    expect(unstaged.originalContent).toBe('')
    expect(unstaged.modifiedContent).toBe('new-1\nnew-2\n')

    const againstHead = await getDiff(repo, 'doc.txt', false, true)
    expect(againstHead.kind).toBe('text')
    expect(againstHead.originalContent).toBe('old-1\nold-2\n')
    expect(againstHead.modifiedContent).toBe('new-1\nnew-2\n')
  })

  it('smudges filter-only paths on the unstaged left side so reverts write working-tree text', async () => {
    git(repo, ['config', 'filter.case.clean', 'tr a-z A-Z'])
    git(repo, ['config', 'filter.case.smudge', 'tr A-Z a-z'])
    await writeFile(path.join(repo, '.gitattributes'), '*.flt filter=case\n')
    await writeFile(path.join(repo, 'a.flt'), 'hello\nworld\n')
    git(repo, ['add', '.'])
    git(repo, ['commit', '-m', 'initial'])
    expect(git(repo, ['cat-file', 'blob', ':a.flt'])).toBe('HELLO\nWORLD\n')

    await writeFile(path.join(repo, 'a.flt'), 'hello\nearth\n')

    const unstaged = await getDiff(repo, 'a.flt', false)
    expect(unstaged.kind).toBe('text')
    expect(unstaged.originalContent).toBe('hello\nworld\n')
    expect(unstaged.modifiedContent).toBe('hello\nearth\n')

    // Staged diffs compare two stored blobs without textconv, so both sides stay raw.
    git(repo, ['add', 'a.flt'])
    const staged = await getDiff(repo, 'a.flt', true)
    expect(staged.kind).toBe('text')
    expect(staged.originalContent).toBe('HELLO\nWORLD\n')
    expect(staged.modifiedContent).toBe('HELLO\nEARTH\n')
  })

  it('distinguishes a HEAD-absent new file from a tracked empty file on staged diffs', async () => {
    // Unborn HEAD: staged new file is proven missing in HEAD.
    await writeFile(path.join(repo, 'unborn.txt'), 'first\n')
    git(repo, ['add', 'unborn.txt'])
    const unbornDiff = await getDiff(repo, 'unborn.txt', true)
    expect(unbornDiff.kind).toBe('text')
    expect(unbornDiff.originalContent).toBe('')
    if (unbornDiff.kind === 'text') {
      expect(unbornDiff.originalMissing).toBe(true)
    }

    // Tracked empty file vs newly staged file on a born HEAD.
    await writeFile(path.join(repo, 'empty.sh'), '')
    git(repo, ['add', 'empty.sh'])
    git(repo, ['commit', '-m', 'initial'])

    await writeFile(path.join(repo, 'empty.sh'), 'echo hi\n')
    git(repo, ['add', 'empty.sh'])
    git(repo, ['update-index', '--chmod=+x', 'empty.sh'])

    await writeFile(path.join(repo, 'added.txt'), 'new\n')
    git(repo, ['add', 'added.txt'])

    const trackedEmpty = await getDiff(repo, 'empty.sh', true)
    expect(trackedEmpty.kind).toBe('text')
    expect(trackedEmpty.originalContent).toBe('')
    if (trackedEmpty.kind === 'text') {
      expect(trackedEmpty.originalMissing).toBeUndefined()
    }

    const newlyAdded = await getDiff(repo, 'added.txt', true)
    expect(newlyAdded.kind).toBe('text')
    expect(newlyAdded.originalContent).toBe('')
    if (newlyAdded.kind === 'text') {
      expect(newlyAdded.originalMissing).toBe(true)
    }
  })

  it('keeps showing the raw blob and marks originalConversionFailed when a required smudge filter fails', async () => {
    const pointer = 'version https://git-lfs.github.com/spec/v1\noid sha256:abc\n'
    await writeFile(path.join(repo, 'asset.lfs'), pointer)
    git(repo, ['add', 'asset.lfs'])
    git(repo, ['commit', '-m', 'initial'])
    const headOid = git(repo, ['rev-parse', 'HEAD']).trim()

    await writeFile(path.join(repo, '.gitattributes'), '*.lfs filter=missinglfs\n')
    git(repo, ['config', 'filter.missinglfs.smudge', 'nonexistent-orca-smudge-filter'])
    git(repo, ['config', 'filter.missinglfs.required', 'true'])
    await writeFile(path.join(repo, 'asset.lfs'), 'working tree content\n')

    const unstaged = await getDiff(repo, 'asset.lfs', false)
    expect(unstaged.kind).toBe('text')
    expect(unstaged.originalContent).toBe(pointer)
    expect(unstaged.modifiedContent).toBe('working tree content\n')
    if (unstaged.kind === 'text') {
      expect(unstaged.originalConversionFailed).toBe(true)
    }

    const refWorktree = await getRefWorkingTreeDiff(repo, {
      commitOid: headOid,
      filePath: 'asset.lfs'
    })
    expect(refWorktree.kind).toBe('text')
    expect(refWorktree.originalContent).toBe(pointer)
    expect(refWorktree.workingTreeEditable).toBe(true)
    if (refWorktree.kind === 'text') {
      expect(refWorktree.originalConversionFailed).toBe(true)
    }

    // Staged diffs use textconv mode (not checkout filter), so checkout failure is not set.
    const staged = await getDiff(repo, 'asset.lfs', true)
    expect(staged.kind).toBe('text')
    if (staged.kind === 'text') {
      expect(staged.originalConversionFailed).toBeUndefined()
    }
  })
})
