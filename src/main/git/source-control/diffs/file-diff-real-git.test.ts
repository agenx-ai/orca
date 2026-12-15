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

  it('does not treat an unreadable HEAD with an existing branch ref as unborn', async () => {
    await writeFile(path.join(repo, 'doc.txt'), 'first\n')
    git(repo, ['add', 'doc.txt'])
    git(repo, ['commit', '-m', 'initial'])
    const headOid = git(repo, ['rev-parse', 'HEAD']).trim()
    await rm(path.join(repo, '.git', 'objects', headOid.slice(0, 2), headOid.slice(2)))

    const staged = await getDiff(repo, 'doc.txt', true)
    expect(staged).toMatchObject({ kind: 'text', modifiedContent: 'first\n' })
    expect(staged).not.toHaveProperty('originalMissing')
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

  it('marks originalConversionFailed for optional smudge and process filter failures without false positives on stderr', async () => {
    const pointer = 'version https://git-lfs.github.com/spec/v1\noid sha256:def\n'
    await writeFile(path.join(repo, 'opt.lfs'), pointer)
    git(repo, ['add', 'opt.lfs'])
    git(repo, ['commit', '-m', 'initial'])
    const headOid = git(repo, ['rev-parse', 'HEAD']).trim()

    await writeFile(path.join(repo, '.gitattributes'), '*.lfs filter=optlfs\n')
    // No filter.optlfs.required=true: without -c required=true, cat-file --filters exits 0 with raw blob.
    git(repo, ['config', 'filter.optlfs.smudge', 'nonexistent-orca-optional-smudge'])
    await writeFile(path.join(repo, 'opt.lfs'), 'working tree content\n')

    const unstagedMissing = await getDiff(repo, 'opt.lfs', false)
    expect(unstagedMissing.kind).toBe('text')
    expect(unstagedMissing.originalContent).toBe(pointer)
    if (unstagedMissing.kind === 'text') {
      expect(unstagedMissing.originalConversionFailed).toBe(true)
    }

    const refWorktree = await getRefWorkingTreeDiff(repo, {
      commitOid: headOid,
      filePath: 'opt.lfs'
    })
    expect(refWorktree.kind).toBe('text')
    expect(refWorktree.originalContent).toBe(pointer)
    if (refWorktree.kind === 'text') {
      expect(refWorktree.originalConversionFailed).toBe(true)
    }

    // Optional smudge exiting non-zero.
    git(repo, ['config', 'filter.optlfs.smudge', 'sh -c "exit 1"'])
    const unstagedExit = await getDiff(repo, 'opt.lfs', false)
    expect(unstagedExit.kind).toBe('text')
    expect(unstagedExit.originalContent).toBe(pointer)
    if (unstagedExit.kind === 'text') {
      expect(unstagedExit.originalConversionFailed).toBe(true)
    }

    // Optional process filter replying status=error (exits 0 with empty stderr unless required=true).
    const procFilterPath = path.join(repo, 'proc-error-filter.mjs')
    await writeFile(
      procFilterPath,
      [
        'import { readSync, writeSync } from "node:fs";',
        'const pkt = (s) => { const b = Buffer.from(s); return Buffer.concat([Buffer.from((b.length + 4).toString(16).padStart(4, "0")), b]); };',
        'const FLUSH = Buffer.from("0000");',
        'const readPkt = () => { const h = Buffer.alloc(4); if (readSync(0, h, 0, 4, null) < 4) return null; const n = parseInt(h.toString("ascii"), 16); if (n === 0) return ""; const b = Buffer.alloc(n - 4); let o = 0; while (o < b.length) { const g = readSync(0, b, o, b.length - o, null); if (g === 0) return null; o += g; } return b.toString("utf8"); };',
        'while (true) { const p = readPkt(); if (p === null || p === "") break; }',
        'writeSync(1, Buffer.concat([pkt("git-filter-server\\n"), pkt("version=2\\n"), FLUSH]));',
        'while (true) { const p = readPkt(); if (p === null || p === "") break; }',
        'writeSync(1, Buffer.concat([pkt("capability=smudge\\n"), FLUSH]));',
        'while (true) { const f = readPkt(); if (f === null) break; while (readPkt() !== "") {} while (readPkt() !== "") {} writeSync(1, Buffer.concat([pkt("status=error\\n"), FLUSH])); }'
      ].join('\n')
    )
    git(repo, ['config', '--unset', 'filter.optlfs.smudge'])
    git(repo, ['config', 'filter.optlfs.process', `"${process.execPath}" "${procFilterPath}"`])
    const unstagedProcErr = await getDiff(repo, 'opt.lfs', false)
    expect(unstagedProcErr.kind).toBe('text')
    expect(unstagedProcErr.originalContent).toBe(pointer)
    if (unstagedProcErr.kind === 'text') {
      expect(unstagedProcErr.originalConversionFailed).toBe(true)
    }

    // A succeeding filter writing an error-like message to stderr must not mark conversionFailed.
    git(repo, ['config', '--unset', 'filter.optlfs.process'])
    git(repo, [
      'config',
      'filter.optlfs.smudge',
      'sh -c "echo error: external filter subprocess >&2; tr a-z A-Z"'
    ])
    const unstagedOk = await getDiff(repo, 'opt.lfs', false)
    expect(unstagedOk.kind).toBe('text')
    expect(unstagedOk.originalContent).toBe(pointer.toUpperCase())
    if (unstagedOk.kind === 'text') {
      expect(unstagedOk.originalConversionFailed).toBeUndefined()
    }
  })
})
